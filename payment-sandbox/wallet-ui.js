/* Private sandbox wallet; never writes or refreshes production wallet balances. */
(() => {
  const endpoint='https://jayek-payment.oohdfgf537.workers.dev';
  const root=document.getElementById('driverTopupForm')||document.getElementById('walletTopupMessage')?.parentElement;
  if(!root)return;
  const entry=document.createElement('button');
  entry.type='button';entry.className='btn';entry.textContent='Ezone Pay — محفظة تجريبية';entry.hidden=true;
  root.append(entry);
  const dialog=document.createElement('dialog');
  dialog.id='jayekSandboxWallet';dialog.dir='rtl';dialog.style.cssText='width:min(90vw,420px);border:0;border-radius:20px;padding:20px;max-height:85vh;overflow:auto';
  dialog.innerHTML=`<style>#jayekSandboxWallet [hidden]{display:none!important}</style><h2 style="margin:0 0 12px">شحن المحفظة عبر Ezone Pay</h2>
    <p data-status role="status"></p><p data-mode aria-live="polite"></p><button type="button" data-refresh>إعادة فحص حالة الخادم</button><p><button type="button" data-simulation hidden>فتح المحاكاة المحلية فقط (بدون دفع)</button></p>
    <section data-real hidden>
      <p>محفظة تجريبية منفصلة عن الرصيد الحقيقي، ولا يمكن سحب رصيدها.</p>
      <p data-balance aria-live="polite"></p>
      <p><strong>قيمة الاختبار: 30.00 د.ل</strong> — ون باي (تجريبي فقط)</p><p data-audit aria-live="polite"></p>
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
  let uid=null,order=null,generation=0,busy=false,enabled=false,record=null,storageBlocked=false;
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

  const storageKey=who=>'jayek-sandbox-order:'+who;
  const audit=q('[data-audit]'),close=q('[data-close]'),refresh=q('[data-refresh]'),simulation=q('[data-simulation]'),mode=q('[data-mode]');
  let disabledConfirmed=false;
  const validOrder=id=>typeof id==='string'&&/^JAYEK-SBX-[a-f0-9]{32}$/.test(id);
  function safeLink(value){
    const u=new URL(value);
    if(u.origin!=='https://dlink.ezonepay.ly'||u.username||u.password||!/^\/[A-Za-z0-9_-]+$/.test(u.pathname)||u.search||u.hash)throw Error('رابط غير صالح');
    return u.href;
  }
  function readRecord(who){
    const raw=localStorage.getItem(storageKey(who));
    if(raw===null)return null;
    const saved=JSON.parse(raw);
    if(saved?.state==='creating')return saved;
    // Legacy records have no verified 30 LYD amount. Fail closed.
    if(saved?.amountMinor!==3000||!validOrder(saved?.orderId))throw Error('سجل غير صالح');
    const state=saved.state||'pending';
    if(!['pending','credited'].includes(state))throw Error('سجل غير صالح');
    return {...saved,state,link:safeLink(saved.link)};
  }
  function writeRecord(who,value){localStorage.setItem(storageKey(who),JSON.stringify(value));}
  function setBusy(v){
    busy=v;create.disabled=v||!enabled||!!record||storageBlocked||!Number.isSafeInteger(baseline);
    verify.disabled=v||!enabled||!order;close.disabled=v;refresh.disabled=v;simulation.disabled=v||!disabledConfirmed;
    link.hidden=!enabled||v||!order||record?.state!=='pending';
  }
  let baseline=null;
  function reset(){
    generation++;uid=null;order=null;record=null;baseline=null;storageBlocked=false;enabled=false;disabledConfirmed=false;simulation.hidden=true;mode.textContent='';simAllowed=false;sim.hidden=true;real.hidden=true;clearCatalog();clearSimulation();link.hidden=true;link.removeAttribute('href');verify.hidden=true;bal.textContent='';audit.textContent='';status.textContent='';setBusy(false);if(dialog.open)dialog.close();
  }
  async function call(path,data={},expected=session()?.uid){
    const current=session();if(!current||current.uid!==expected)throw Error('تغير الحساب');
    const token=await current.getIdToken(true);
    if(session()?.uid!==expected)throw Error('تغير الحساب');
    const r=await fetch(endpoint+'/sandbox/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(28000)});
    const j=await r.json();
    if(r.status===429)throw Error('تم بلوغ حد الطلبات التجريبية. حاول لاحقاً.');
    if(session()?.uid!==expected||!r.ok||j.success!==true||j.environment!=='sandbox'||j.livePaymentsEnabled!==false)throw Error('الخدمة التجريبية غير متاحة أو الحساب غير مصرح له.');
    return j;
  }
  async function balance(who,g){
    const r=await call('balance',{},who);
    if(r.currency!=='LYD'||!Number.isSafeInteger(r.balanceMinor)||r.balanceMinor<0)throw Error('تعذر التحقق من الرصيد التجريبي.');
    if(g===generation&&active())bal.textContent='الرصيد التجريبي فقط: '+formatMinor(r.balanceMinor);
    return r.balanceMinor;
  }
  function restore(){
    try{record=readRecord(uid);}
    catch{storageBlocked=true;status.textContent='تعذر قراءة سجل الاختبار؛ لا يمكن إنشاء طلب جديد.';return;}
    if(!record)return;
    if(record.state==='creating'){status.textContent='نتيجة إنشاء طلب سابق غير معروفة. لا تُنشئ طلباً آخر؛ راجع الإدارة.';return;}
    order=record.orderId;link.href=record.link;verify.hidden=false;
    status.textContent=record.state==='credited'?'تم شحن هذه العملية سابقاً. يمكنك إعادة التحقق دون شحن إضافي.':'أكمل الدفع التجريبي ثم تحقق من نفس العملية.';
  }
  async function checkMode(who){
    const publicResponse=await fetch(endpoint+'/',{method:'GET',cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(12000)});
    const service=await publicResponse.json();
    if(!publicResponse.ok||service.service!=='JAYEK PAYMENT'||service.version!=='1.1.9-sandbox'||service.environment!=='sandbox'||service.livePaymentsEnabled!==false||typeof service.sandboxEnabled!=='boolean')throw Error('تعذر التحقق من إصدار خادم الدفع أو بيئته.');
    const r=await call('status',{},who);
    if(r.driverEligible!==true||r.walletCredited!==false||typeof r.sandboxEnabled!=='boolean')throw Error('حساب السائق غير مصرح له بالاختبار.');
    if(r.sandboxEnabled!==service.sandboxEnabled)throw Error('حالة الخادم وحالة الحساب غير متطابقتين. أعد الفحص؛ لم يتم إنشاء دفعة.');
    return r.sandboxEnabled;
  }
  async function refreshMode(){
    if(!active()||busy)return;
    const g=++generation,who=uid;
    enabled=false;disabledConfirmed=false;simulation.hidden=true;simAllowed=false;sim.hidden=true;real.hidden=true;
    clearCatalog();clearSimulation();order=null;record=null;baseline=null;storageBlocked=false;link.removeAttribute('href');verify.hidden=true;bal.textContent='';audit.textContent='';mode.textContent='';
    status.textContent='جارٍ التحقق من الخادم وحساب السائق...';setBusy(true);
    try{
      const on=await checkMode(who);
      if(g!==generation||!active())return;
      if(!on){
        disabledConfirmed=true;simulation.hidden=false;
        mode.textContent='خادم Ezone Pay • 1.1.9-sandbox • الشحن معطّل';
        status.textContent='الشحن التجريبي معطّل على الخادم. أعد الفحص بعد التفعيل؛ لن تُفتح المحاكاة تلقائياً.';
        return;
      }
      mode.textContent='متصل بخادم Ezone Pay • 1.1.9-sandbox • تجريبي فقط';
      const amount=await balance(who,g);
      if(g!==generation||!active())return;
      baseline=amount;enabled=true;real.hidden=false;
      status.textContent='تم الاتصال بالخادم التجريبي. يمكنك إنشاء عملية واحدة بقيمة 30 ديناراً.';
      restore();
      if(!globalThis.navigator?.locks){storageBlocked=true;status.textContent='المتصفح لا يدعم قفل الطلبات الآمن؛ لا يمكن إنشاء عملية جديدة.';}
    }catch(e){if(g===generation&&active()){enabled=false;real.hidden=true;mode.textContent='غير متصل — لا دفع';status.textContent=e.message||'تعذر الاتصال بالخادم. أعد الفحص.';}}
    finally{if(g===generation)setBusy(false);}
  }
  entry.onclick=async()=>{
    if(!session()||busy||dialog.open)return;
    reset();uid=session().uid;dialog.showModal();await refreshMode();
  };
  refresh.onclick=refreshMode;
  simulation.onclick=async()=>{
    if(!active()||busy||!disabledConfirmed)return;
    const g=generation,who=uid;simAllowed=false;sim.hidden=true;clearSimulation();clearCatalog();setBusy(true);
    try{
      const on=await checkMode(who);
      if(g!==generation||!active())return;
      if(on){disabledConfirmed=false;simulation.hidden=true;status.textContent='تم تفعيل الخادم. اضغط إعادة فحص حالة الخادم للاتصال بالدفع التجريبي.';return;}
      simAllowed=true;sim.hidden=false;renderSimulation();await loadCatalog(g,who);
    }catch{if(g===generation&&active()){disabledConfirmed=false;simulation.hidden=true;status.textContent='تعذر تأكيد حالة التعطيل. أعد الفحص.';}}
    finally{if(g===generation)setBusy(false);}
  };
  close.onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.addEventListener('close',()=>{generation++;enabled=false;disabledConfirmed=false;simulation.hidden=true;simAllowed=false;sim.hidden=true;real.hidden=true;clearCatalog();clearSimulation();setBusy(false);});
  create.onclick=async()=>{
    if(!active()||!enabled||busy||record||storageBlocked||!Number.isSafeInteger(baseline)||!globalThis.navigator?.locks)return;
    if(!globalThis.confirm('إنشاء عملية تجريبية واحدة بقيمة 30 ديناراً؟'))return;
    const g=generation,who=uid;setBusy(true);status.textContent='جارٍ إنشاء الرابط...';
    try{
      // Cross-tab coordination and durable intent BEFORE sending a request.
      // A lost response is not retried: the server could have created a link.
      await navigator.locks.request(storageKey(who),async()=>{
        if(g!==generation||!active())return;
        if(readRecord(who)){restore();return;}
        const check=await checkMode(who);
        if(g!==generation||!active())return;
        if(check!==true)throw Error('الشحن التجريبي معطّل.');
        const before=await balance(who,g);
        if(g!==generation||!active())return;
        const intent={state:'creating',baseline:before};
        writeRecord(who,intent);record=intent;
        const r=await call('create',{amountMinor:3000},who);
        if(r.amountMinor!==3000||r.currency!=='LYD'||!validOrder(r.orderId))throw Error('استجابة غير مطابقة للعملية.');
        const saved={state:'pending',amountMinor:3000,orderId:r.orderId,link:safeLink(r.link),baseline:before};
        writeRecord(who,saved);
        if(g===generation&&active()){restore();status.textContent='افتح الرابط التجريبي ثم اضغط التحقق.';}
      });
    }catch{
      if(g===generation&&active()){storageBlocked=true;status.textContent='تعذر تأكيد إنشاء الطلب. أعد فحص الحالة؛ إذا وُجد طلب سابق فلا تعِد إنشاءه.';}
    }finally{if(g===generation)setBusy(false);}
  };
  verify.onclick=async()=>{
    if(!active()||!enabled||busy||!order)return;
    const g=generation,who=uid,id=order,saved=record;setBusy(true);status.textContent='جارٍ التحقق من Ezone Pay...';
    try{
      const r=await call('verify',{orderId:id},who);
      if(g!==generation||!active())return;
      if(r.status==='credited'&&typeof r.duplicate==='boolean'){
        record={...saved,state:'credited'};
        try{writeRecord(who,record);}catch{storageBlocked=true;}
        link.hidden=true;
        status.textContent=r.duplicate?'المعاملة مؤكدة سابقاً؛ منع الخادم تكرار الشحن.':'أكد الخادم إضافة العملية إلى المحفظة التجريبية.';
        const after=await balance(who,g);
        if(g===generation&&active()){
          const before=saved.baseline;
          audit.textContent=Number.isSafeInteger(before)?'قبل العملية: '+formatMinor(before)+' — الآن: '+formatMinor(after)+' — الفرق: '+formatMinor(after-before):'رصيد المحفظة التجريبية بعد التحقق: '+formatMinor(after);
        }
      }else if(r.status==='pending'&&saved.state!=='credited')status.textContent='لم يتم تأكيد الدفع بعد. حاول مجدداً بعد إتمام الدفع.';
      else throw Error('تعذر تأكيد حالة العملية.');
    }catch{if(g===generation&&active())status.textContent='تعذر إكمال التحقق أو قراءة الرصيد. أعد التحقق من نفس العملية فقط.';}
    finally{if(g===generation)setBusy(false);}
  };
  let authGeneration=0;
  firebase.auth().onAuthStateChanged(async u=>{
    const g=++authGeneration;entry.hidden=true;reset();
    if(!u)return;
    try{const r=await call('status',{},u.uid);if(g===authGeneration&&session()?.uid===u.uid&&r.driverEligible===true){entry.textContent='Ezone Pay — محفظة تجريبية';entry.hidden=false;}}catch{}
  });
})();

