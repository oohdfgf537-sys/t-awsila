/* Display-only integration for the public driver wallet. No payment or balance API. */
(() => {
  const section=document.getElementById('jayekEzoneMethods'),grid=document.getElementById('jayekEzoneMethodsGrid'),message=document.getElementById('jayekEzoneMethodsMessage'),dialog=document.getElementById('driverTopupDialog');
  if(!section||!grid||!message||!dialog)return;
  const url='https://jayek-payment.oohdfgf537.workers.dev/sandbox/methods';
  // Observed provider logo from the earlier sandbox transaction response.
  const onePayLogo='https://cdn.ezone.ly/assets/icons/payment/onepay.webp';
  let generation=0;
  const auth=firebase.auth();
  const eligible=()=>typeof driverWalletAllowed==='function'&&driverWalletAllowed()===true;
  function safeLogo(value){
    if(typeof value!=='string'||value.length>512)return null;
    try{const u=new URL(value);return u.origin==='https://cdn.ezone.ly'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/assets\/icons\/payment\/[A-Za-z0-9._-]+\.(?:webp|png|jpe?g|svg)$/i.test(u.pathname)?u.href:null;}catch{return null;}
  }
  function render(rows){
    grid.textContent='';
    for(const row of rows){
      if(row?.displayOnly!==true||typeof row.name!=='string'||!row.name.trim()||row.name.length>100)continue;
      const d=document.createElement('div');d.style.cssText='display:grid;gap:5px;justify-items:center;align-content:center;text-align:center;border:1px solid #e8dde4;border-radius:13px;padding:10px;background:white;min-width:0';
      const src=safeLogo(row.logoUrl);
      if(src){const img=document.createElement('img');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.style.cssText='width:76px;height:44px;object-fit:contain';img.onerror=()=>{img.hidden=true;};img.src=src;d.append(img);}
      const name=document.createElement('strong');name.textContent=row.name;name.style.cssText='font-size:13px;overflow-wrap:anywhere';d.append(name);
      const state=document.createElement('small');state.textContent='غير متاحة للدفع';state.style.cssText='color:#777;font-size:11px';d.append(state);grid.append(d);
    }
  }
  const fallback=()=>render([{name:'ون باي',logoUrl:onePayLogo,displayOnly:true}]);
  function clear(){generation++;section.hidden=true;grid.textContent='';message.textContent='';}
  async function load(){
    clear();
    const u=auth.currentUser;
    if(!u||!dialog.open||!eligible())return;
    const attempt=generation,uid=u.uid;
    const current=()=>attempt===generation&&dialog.open&&eligible()&&auth.currentUser?.uid===uid;
    section.hidden=false;fallback();message.textContent='جارٍ التحقق من بقية طرق الدفع...';
    try{
      const token=await u.getIdToken(true);if(!current())return;
      const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
      const j=await response.json();if(!current())return;
      if(!response.ok||j.success!==true||j.displayOnly!==true||j.environment!=='sandbox'||j.sandboxEnabled!==false||j.livePaymentsEnabled!==false||j.walletCredited!==false||!Array.isArray(j.methods)||j.methods.length>100)throw Error('unavailable');
      const rows=j.methods.filter(x=>x?.displayOnly===true&&typeof x.name==='string'&&x.name.trim()&&x.name.length<=100);
      if(!rows.length){message.textContent='لا توجد طرق إضافية للعرض حالياً.';return;}
      render(rows);message.textContent='جميع الطرق للعرض فقط. الدفع الإلكتروني معطّل.';
    }catch{if(current())message.textContent='بقية طرق الدفع ستظهر عند توفر قائمة Ezone Pay.';}
  }
  dialog.addEventListener('close',clear);
  auth.onAuthStateChanged(()=>clear(),()=>clear());
  window.jayekPaymentLogos=Object.freeze({load});
})();
