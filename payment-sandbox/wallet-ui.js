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
  dialog.innerHTML='<h2>محفظة Ezone Pay التجريبية</h2><p>هذه تجربة فقط. لا تُضاف أي قيمة إلى رصيدك الحقيقي ولا يمكن سحب الرصيد التجريبي.</p><p data-balance aria-live="polite"></p><label>المبلغ التجريبي <select><option value="3000">30 د.ل</option><option value="5000">50 د.ل</option><option value="10000">100 د.ل</option><option value="20000">200 د.ل</option></select></label><p><button class="btn" type="button" data-create>إنشاء رابط الدفع التجريبي</button></p><p><a data-link target="_blank" rel="noopener noreferrer" hidden>فتح رابط الدفع التجريبي</a></p><button class="btn" type="button" data-verify hidden>التحقق من الدفع</button><p data-status role="status"></p><button type="button" data-close>إغلاق</button>';
  document.body.append(dialog);
  const q=s=>dialog.querySelector(s),status=q('[data-status]'),bal=q('[data-balance]'),link=q('[data-link]'),verify=q('[data-verify]'),create=q('[data-create]');
  let uid=null,order=null,generation=0,busy=false,enabled=false;
  const session=()=>firebase.auth().currentUser;
  const active=()=>session()?.uid===uid&&dialog.open;
  const storageKey=()=> 'jayek-sandbox-order:'+uid;
  function setBusy(v){busy=v;create.disabled=v||!enabled||!!order;verify.disabled=v||!enabled;q('select').disabled=v||!enabled;}
  function reset(){generation++;uid=null;order=null;enabled=false;link.hidden=true;link.removeAttribute('href');verify.hidden=true;bal.textContent='';status.textContent='';setBusy(false);if(dialog.open)dialog.close();}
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
      if(!enabled){status.textContent='الشحن التجريبي معطّل حالياً حتى اكتمال التحقق.';return;}
      restore();await balance();
    }catch(e){if(active())status.textContent=e.message;}
    finally{if(g===generation)setBusy(false);}
  };
  q('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{generation++;setBusy(false);});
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
    try{const r=await call('status',{},u.uid);if(g===authGeneration&&session()?.uid===u.uid&&r.driverEligible===true){entry.textContent=r.sandboxEnabled===true?'Ezone Pay — محفظة تجريبية':'Ezone Pay — تجربة معطلة';entry.hidden=false;}}catch{}
  });
})();
