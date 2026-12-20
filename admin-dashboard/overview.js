/* JAYEK administration presentation only. No database/payment calls. */
(() => {
 const root=document.getElementById('adminPanel');if(!root)return;
 const get=id=>document.getElementById(id);
 const format=n=>new Intl.NumberFormat('ar-LY',{maximumFractionDigits:0}).format(n);
 const money=n=>new Intl.NumberFormat('ar-LY',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n/100)+' د.ل';
 function set(id,value){const node=get(id);if(node)node.textContent=value;}
 function canUse(){return typeof user!=='undefined'&&!!user?.uid&&typeof isAdminUser!=='undefined'&&isAdminUser===true;}
 function clear(){
  for(const id of ['overviewDrivers','overviewRides','overviewActive','overviewCompleted','overviewPending','overviewCredit','overviewDebt','overviewAccounts','overviewCancelled'])set(id,'—');
  for(const k of ['pending','accepted','completed','cancelled','other']){set('overviewRideCount-'+k,'—');const bar=get('overviewRideBar-'+k);if(bar)bar.style.width='0%';}
  set('overviewScope','النتائج ستظهر عند اكتمال قراءة الخادم.');
  set('overviewReadAt','');set('overviewBalanceScope','');
 }
 function render(data){
  if(!canUse())return;
  const {users,rides,topups,apps}=data;
  if(![users,rides,topups,apps].every(Array.isArray))return;
  const counts={pending:0,accepted:0,completed:0,cancelled:0,other:0};
  for(const r of rides){const k=Object.hasOwn(counts,r.status)?r.status:'other';counts[k]++;}
  const drivers=users.filter(u=>u.role==='driver'&&u.approved===true);
  const customers=users.filter(u=>u.role==='customer');
  let credit=0,debt=0,unknown=0;
  const driverAccounts=users.filter(u=>u.role==='driver');
  for(const u of driverAccounts){
   const n=u.walletBalanceMinor;
   if(!Number.isSafeInteger(n)){unknown++;continue;}
   if(n>=0)credit+=n;else debt+=-n;
  }
  const validSums=Number.isSafeInteger(credit)&&Number.isSafeInteger(debt);
  set('overviewDrivers',format(drivers.length));
  set('overviewAccounts',format(customers.length));
  set('overviewRides',format(rides.length));
  set('overviewActive',format(counts.accepted));
  set('overviewCompleted',format(counts.completed));
  set('overviewCancelled',format(counts.cancelled));
  set('overviewPending',format(topups.filter(t=>(t.status||'pending')==='pending').length));
  set('overviewCredit',validSums?money(credit):'غير متاح');
  set('overviewDebt',validSums?money(debt):'غير متاح');
  set('overviewBalanceScope','أرصدة السائقين ضمن '+format(driverAccounts.length)+' حساب سائق مقروء'+(unknown?'؛ '+format(unknown)+' رصيد غير مسجل أو غير صالح مستبعد.':'.')+' ليست إيرادات نقدية.');
  for(const [k,n] of Object.entries(counts)){
   set('overviewRideCount-'+k,format(n));
   const bar=get('overviewRideBar-'+k);if(bar)bar.style.width=(rides.length?n/rides.length*100:0)+'%';
  }
  set('overviewScope','قراءة من الخادم: '+format(users.length)+' حساب، '+format(rides.length)+' رحلة، '+format(topups.length)+' طلب شحن، '+format(apps.length)+' طلب تسجيل. الحد 100 سجل لكل مجموعة؛ ليست إجماليات النظام عند بلوغ الحد.');
  set('overviewReadAt','آخر تحديث: '+new Date().toLocaleString('ar-LY',{timeZone:'Africa/Tripoli'}));
 }
 function error(){clear();set('overviewScope','تعذر تأكيد البيانات من الخادم. أعد التحديث؛ لا تُعرض أرقام قديمة.');}
 function select(key){
  for(const b of root.querySelectorAll('[data-admin-nav]')){
   const active=b.dataset.adminNav===(key||'home');
   if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  root.scrollTop=0;
 }
 window.jayekAdminOverview=Object.freeze({clear,render,error,select});
})();
