/* Private sandbox wallet; never writes or refreshes production wallet balances. */
(() => {
  const endpoint='https://jayek-payment.oohdfgf537.workers.dev';
  const root=document.getElementById('driverTopupForm')||document.getElementById('walletTopupMessage')?.parentElement;
  if(!root)return;
  const entry=document.createElement('button');
  entry.type='button';entry.className='btn';entry.textContent='Ezone Pay — محفظة تجريبية';entry.hidden=true;
  root.append(entry);
  const dialog=document.createElement('dialog');
  dialog.dir='rtl';dialog.style.cssText='width:min(90vw,420px);border:0;border-radius:20px;padding:20px;max-height:85vh;overflow:auto';
  dialog.innerHTML=`<h2 style="margin:0 0 12px">شحن المحفظة عبر Ezone Pay</h2>
    <p data-status role="status"></p>
    <section data-real hidden>
      <p>محفظة تجريبية منفصلة عن الرصيد الحقيقي، ولا يمكن سحب رصيدها.</p>
      <p data-balance aria-live="polite"></p>
      <label>المبلغ التجريبي <select><option value="3000">30 د.ل</option><option value="5000">50 د.ل</option><option value="10000">100 د.ل</option><option value="20000">200 د.ل</option></select></label>
      <p><button class="btn" type="button" data-create disabled>إنشاء رابط الدفع التجريبي</button></p>
      <p><a data-link target="_blank" rel="noopener noreferrer" hidden>فتح رابط الدفع التجريبي</a></p>
      <button class="btn" type="button" data-verify hidden disabled>التحقق من الدفع</button>
    </section>
    <section data-sim hidden style="border:1px solid #e5d9e1;border-radius:16px;padding:16px;margin:12px 0">
      <strong>محاكاة محلية — بدون دفع</strong>
      <p style="font-size:.9em">هذه أرقام وهمية داخل هذه النافذة فقط. لا تُرسل معاملات إلى Ezone Pay ولا تُحفظ في Firebase.</p>
      <div style="background:#fce8ef;color:#7b184c;border-radius:12px;padding:14px;margin:12px 0">
        <small>الرصيد في المحاكاة فقط</small>
        <div data-sim-balance aria-live="polite" style="font-size:1.8em;font-weight:bold">0.00 د.ل</div>
      </div>
      <h3 style="font-size:1em;margin:12px 0 4px">طرق الدفع</h3>
      <p style="font-size:.85em;margin:0 0 8px">شعارات رسمية للعرض فقط — جميع طرق الدفع معطلة.</p>
      <div data-methods style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:8px"></div>
      <p data-method-message aria-live="polite" style="font-size:.85em"></p>
      <label>قيمة المحاكاة <select data-sim-amount style="width:100%;margin:8px 0;padding:10px"><option value="3000">30 د.ل</option><option value="5000">50 د.ل</option><option value="10000">100 د.ل</option><option value="20000">200 د.ل</option></select></label>
      <div style="display:grid;gap:8px">
        <button class="btn" type="button" data-sim-start>إنشاء طلب وهمي</button>
        <button class="btn" type="button" data-sim-confirm disabled>محاكاة تأكيد الدفع</button>
        <button type="button" data-sim-replay disabled>اختبار تكرار التأكيد</button>
      </div>
      <p data-sim-status role="status"></p>
      <h3 style="font-size:1em;margin-bottom:6px">سجل المحاكاة</h3>
      <div data-sim-history style="white-space:pre-wrap;font-size:.9em"></div>
      <p><button type="button" data-sim-reset>تصفير المحاكاة</button></p>
    </section>
    <button type="button" data-close>إغلاق</button>`;
  document.body.append(dialog);
  const q=s=>dialog.querySelector(s),status=q('[data-status]'),bal=q('[data-balance]'),link=q('[data-link]'),verify=q('[data-verify]'),create=q('[data-create]');
  let uid=null,order=null,generation=0,busy=false,enabled=false;
  const session=()=>firebase.auth().currentUser;
  const active=()=>session()?.uid===uid&&dialog.open;
  // Simulation is an entirely separate in-memory model. It cannot call
  // fetch, Firebase, browser storage, or the real sandbox payment functions.
  const sim=q('[data-sim]'),real=q('[data-real]'),simAmount=q('[data-sim-amount]'),simStart=q('[data-sim-start]'),simConfirm=q('[data-sim-confirm]'),simReplay=q('[data-sim-replay]'),simStatus=q('[data-sim-status]');
  let simAllowed=false,simPending=null,simLast=null,simSequence=0,simLedger=new Map();
  const simAmounts=new Set([3000,5000,10000,20000]);
  const formatMinor=n=>(n/100).toFixed(2)+' د.ل';
  function renderSimulation(){
    const total=[...simLedger.values()].reduce((sum,entry)=>sum+entry.amount,0);
    q('[data-sim-balance]').textContent=formatMinor(total);
    q('[data-sim-history]').textContent=simLedger.size?[...simLedger.values()].map(x=>'محاكاة '+x.id+' — '+formatMinor(x.amount)+' — تم التأكيد مرة واحدة').join('\n'):'لا توجد عمليات في المحاكاة.';
    simStart.disabled=!simAllowed||!!simPending;
    simAmount.disabled=!simAllowed||!!simPending;
    simConfirm.disabled=!simAllowed||!simPending;
    simReplay.disabled=!simAllowed||!simLast||!!simPending;
  }
  function clearCatalog(){q('[data-methods]').textContent='';q('[data-method-message]').textContent='';}
  async function loadCatalog(g,expected){
    clearCatalog();q('[data-method-message]').textContent='جارٍ تحميل طرق الدفع...';
    try{
      const r=await call('methods',{},expected);
      if(g!==generation||!canSimulate())return;
      if(r.displayOnly!==true||r.sandboxEnabled!==false||r.walletCredited!==false||!Array.isArray(r.methods)||r.methods.length>100)throw Error('catalog');
      for(const item of r.methods){
        if(item?.displayOnly!==true||typeof item.name!=='string'||!item.name.trim()||item.name.length>100)continue;
        const tile=document.createElement('div');tile.style.cssText='border:1px solid #e3dce1;border-radius:12px;padding:10px;text-align:center;display:grid;gap:6px;justify-items:center;align-content:center';
        try{
          const u=new URL(item.logoUrl);
          if(u.origin==='https://cdn.ezone.ly'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/assets\/icons\/payment\/[A-Za-z0-9._-]+\.(?:webp|png|jpe?g|svg)$/i.test(u.pathname)){
            const img=document.createElement('img');img.alt='';img.referrerPolicy='no-referrer';img.loading='lazy';img.style.cssText='width:72px;height:42px;object-fit:contain';img.onerror=()=>{img.hidden=true;};img.src=u.href;tile.append(img);
          }
        }catch{}
        const name=document.createElement('span');name.textContent=item.name;name.style.fontSize='.85em';tile.append(name);
        const note=document.createElement('small');note.textContent='غير متاحة للدفع';note.style.color='#777';tile.append(note);
        q('[data-methods]').append(tile);
      }
      q('[data-method-message]').textContent=r.methods.length?'':'لا توجد طرق متاحة للعرض.';
    }catch{if(g===generation&&canSimulate())q('[data-method-message]').textContent='تعذر تحميل الشعارات الرسمية. يمكنك متابعة المحاكاة.';}
  }
  function clearSimulation(){simPending=null;simLast=null;simSequence=0;simLedger=new Map();simStatus.textContent='';renderSimulation();}
  const canSimulate=()=>simAllowed&&active()&&!enabled;
  simStart.onclick=()=>{
    if(!canSimulate()||simPending)return;
    const amount=Number(simAmount.value);
    if(!simAmounts.has(amount)){simStatus.textContent='اختر مبلغاً صحيحاً.';return;}
    simPending={id:'SIM-'+(++simSequence),amount};
    simStatus.textContent='طلب وهمي بانتظار التأكيد. لم يُضف أي رصيد.';
    renderSimulation();
  };
  function confirmSimulation(item){
    if(simLedger.has(item.id)){simStatus.textContent='تم منع التكرار. لم يتغير رصيد المحاكاة.';return;}
    simLedger.set(item.id,item);simStatus.textContent='تمت إضافة '+formatMinor(item.amount)+' إلى المحاكاة فقط.';
  }
  simConfirm.onclick=()=>{
    if(!canSimulate()||!simPending)return;
    const item=simPending;simPending=null;simLast=item;confirmSimulation(item);renderSimulation();
  };
  simReplay.onclick=()=>{
    if(!canSimulate()||!simLast||simPending)return;
    confirmSimulation(simLast);renderSimulation();
  };
  q('[data-sim-reset]').onclick=()=>{if(canSimulate())clearSimulation();};

  const storageKey=()=> 'jayek-sandbox-order:'+uid;
  function setBusy(v){busy=v;create.disabled=v||!enabled||!!order;verify.disabled=v||!enabled;q('select').disabled=v||!enabled;}
  function reset(){generation++;uid=null;order=null;enabled=false;simAllowed=false;sim.hidden=true;real.hidden=true;clearCatalog();clearSimulation();link.hidden=true;link.removeAttribute('href');verify.hidden=true;bal.textContent='';status.textContent='';setBusy(false);if(dialog.open)dialog.close();}
  async function call(path,data={},expected=session()?.uid){
    const current=session();if(!current||current.uid!==expected)throw Error('تغير الحساب');
    const token=await current.getIdToken();
    if(session()?.uid!==expected)throw Error('تغير الحساب');
    const r=await fetch(endpoint+'/sandbox/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(28000)});
    const j=await r.json();
    if(r.status===429)throw Error('تم بلوغ حد الطلبات التجريبية. حاول لاحقاً.');
    if(session()?.uid!==expected||!r.ok||j.success!==true||j.environment!=='sandbox'||j.livePaymentsEnabled!==false)throw Error('الخدمة التجريبية غير متاحة أو الحساب غير مصرح له.');
    return j;
  }
  async function balance(){const r=await call('balance',{},uid);if(active()&&Number.isSafeInteger(r.balanceMinor))bal.textContent='الرصيد التجريبي فقط: '+(r.balanceMinor/100).toFixed(2)+' د.ل';}
  function safeLink(value){
    const u=new URL(value);
    if(u.origin!=='https://dlink.ezonepay.ly'||u.username||u.password||!/^\/[A-Za-z0-9_-]+$/.test(u.pathname)||u.search||u.hash)throw Error('رابط غير صالح');
    return u;
  }
  function restore(){
    try{const saved=JSON.parse(localStorage.getItem(storageKey())||'null');const u=safeLink(saved.link);if(/^JAYEK-SBX-[a-f0-9]{32}$/.test(saved.orderId)){order=saved.orderId;link.href=u.href;link.hidden=false;verify.hidden=false;}}catch{}
  }
  entry.onclick=async()=>{
    if(!session())return;reset();uid=session().uid;dialog.showModal();setBusy(true);
    const g=generation;
    try{
      const r=await call('status',{},uid);
      if(g!==generation||!active())return;
      enabled=r.driverEligible===true&&r.sandboxEnabled===true;
      if(!enabled){
        status.textContent='الشحن التجريبي معطّل حالياً حتى اكتمال التحقق.';
        if(r.driverEligible===true&&r.sandboxEnabled===false){simAllowed=true;sim.hidden=false;renderSimulation();await loadCatalog(g,uid);}
        return;
      }
      real.hidden=false;restore();await balance();
    }catch(e){if(active())status.textContent=e.message;}
    finally{if(g===generation)setBusy(false);}
  };
  q('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{generation++;enabled=false;simAllowed=false;sim.hidden=true;real.hidden=true;clearCatalog();clearSimulation();setBusy(false);});
  create.onclick=async()=>{
    if(!active()||!enabled||busy||order)return;
    const g=generation;setBusy(true);status.textContent='جارٍ إنشاء الرابط...';
    try{
      const r=await call('create',{amountMinor:Number(q('select').value)},uid);
      if(g!==generation||!active())return;
      const u=safeLink(r.link);if(!/^JAYEK-SBX-[a-f0-9]{32}$/.test(r.orderId))throw Error('رابط غير صالح');
      order=r.orderId;link.href=u.href;link.hidden=false;verify.hidden=false;
      try{localStorage.setItem(storageKey(),JSON.stringify({orderId:order,link:u.href}));}catch{}
      status.textContent='افتح الرابط وأكمل الدفع التجريبي ثم اضغط التحقق.';
    }catch(e){if(g===generation&&active())status.textContent=e.message;}
    finally{if(g===generation)setBusy(false);}
  };
  verify.onclick=async()=>{
    if(!active()||!enabled||busy||!order)return;
    const g=generation;setBusy(true);status.textContent='جارٍ التحقق من Ezone Pay...';
    try{
      const r=await call('verify',{orderId:order},uid);
      if(g!==generation||!active())return;
      if(r.status==='credited'){
        status.textContent='تم تأكيد الدفع وإضافته إلى الرصيد التجريبي مرة واحدة.';
        try{localStorage.removeItem(storageKey());}catch{}
        order=null;link.hidden=true;link.removeAttribute('href');verify.hidden=true;await balance();
      }else status.textContent='لم يتم تأكيد الدفع بعد. حاول مجدداً بعد إتمام الدفع.';
    }catch(e){if(g===generation&&active())status.textContent=e.message;}
    finally{if(g===generation)setBusy(false);}
  };
  let authGeneration=0;
  firebase.auth().onAuthStateChanged(async u=>{
    const g=++authGeneration;entry.hidden=true;reset();
    if(!u)return;
    try{const r=await call('status',{},u.uid);if(g===authGeneration&&session()?.uid===u.uid&&r.driverEligible===true){entry.textContent=r.sandboxEnabled===true?'Ezone Pay — محفظة تجريبية':'Ezone Pay — محاكاة (الدفع معطّل)';entry.hidden=false;}}catch{}
  });
})();
