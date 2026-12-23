// Full admin only. Draft campaigns remain inactive until the trusted server enables rollout.
(function(){
 const e=id=>document.getElementById(id);
 let context=null, busy=false, ready=false, generation=0;
 function status(value){e('couponAdminStatus').textContent=value;}
 const num=id=>Number(e(id).value);
 function updateList(rows){
  const list=e('couponAdminList');list.replaceChildren();
  if(!rows.length)list.textContent='لا توجد كوبونات بعد.';
  for(const {id,data:c} of rows){
   const card=document.createElement('article');card.className='admin-record';
   const text=document.createElement('p');text.textContent=id+' — '+(c.type==='percent'?c.value+'%':c.value+' د.ل')+' | الحد الأقصى للخصم '+c.maxDiscountLYD+' د.ل';
   const usage=document.createElement('p');usage.textContent='الاستخدام: '+c.usedCount+' / '+c.maxUses+' | قيمة الخصومات: '+c.usedDiscountLYD+' د.ل | انتهاء: '+(c.expiresAt?.toDate?.().toLocaleDateString('ar-LY',{timeZone:'Africa/Tripoli'})||'—');
   const button=document.createElement('button');button.type='button';button.className='btn';
   button.textContent=c.enabled?'إيقاف الكوبون':'تفعيل الكوبون';button.disabled=!c.enabled&&(!ready||c.expiresAt?.toMillis?.()<=Date.now()||c.usedCount>=c.maxUses);
   button.onclick=async()=>{
    if(!context?.isAdmin())return;
    if(!c.enabled&&!confirm('تفعيل '+id+'؟ الحد الأقصى لتكلفة الحملة '+(c.maxUses*c.maxDiscountLYD)+' د.ل.'))return;
    button.disabled=true;
    try{await context.db.collection('rideCoupons').doc(id).update({enabled:!c.enabled,updatedBy:context.uid(),updatedAt:context.timestamp()});await load(context);}
    catch{status('تعذر تغيير حالة الكوبون. تحقق من الصلاحيات والاتصال.');button.disabled=false;}
   };
   card.append(text,usage,button);list.append(card);
  }
 }
 async function load(ctx){
  context=ctx;if(!ctx?.isAdmin())return;
  const token=++generation;ready=false;status('جارٍ قراءة الكوبونات...');
  e('couponAdminList').replaceChildren();
  try{
   const [flag,snap]=await Promise.all([ctx.db.collection('couponConfig').doc('rollout').get({source:'server'}),ctx.db.collection('rideCoupons').get({source:'server'})]);
   if(token!==generation||!ctx.isAdmin())return;
   ready=flag.data()?.enabled===true&&flag.data()?.version===1;
   status(ready?'الخادم جاهز. يمكنك تفعيل حملة بعد مراجعة تكلفتها.':'وضع الإعداد — إنشاء مسودات فقط؛ التفعيل المالي متوقف حتى اكتمال ربط الخادم.');
   updateList(snap.docs.map(d=>({id:d.id,data:d.data()})));
  }catch{if(token===generation)status('تعذر قراءة الكوبونات. قد تكون قواعد الحماية الجديدة غير منشورة بعد.');}
 }
 async function create(event){
  event.preventDefault();
  const ctx=context;if(busy||!ctx?.isAdmin())return;
  const code=window.JayekCoupons.code(e('couponAdminCode').value);
  const value=num('couponAdminValue'),maxDiscountLYD=num('couponAdminCap'),minFareLYD=num('couponAdminMinimum'),maxUses=num('couponAdminUses');
  const type=e('couponAdminType').value,expires=new Date(e('couponAdminExpires').value+'T23:59:59+02:00');
  const between=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
  if(!window.JayekCoupons.validCode(code)||!['percent','fixed'].includes(type)||!between(value,1,100)||!between(maxDiscountLYD,1,100)||!between(minFareLYD,5,10000)||!between(maxUses,1,10000)||!Number.isFinite(+expires)||+expires<=Date.now()){
   status('تحقق من الكود والقيم وتاريخ الانتهاء.');return;
  }
  busy=true;e('couponAdminCreate').disabled=true;
  try{
   const ref=ctx.db.collection('rideCoupons').doc(code),uid=ctx.uid();
   await ctx.db.runTransaction(async tx=>{
    const old=await tx.get(ref);if(old.exists)throw Error('الكود موجود مسبقاً.');
    if(!ctx.isAdmin()||ctx.uid()!==uid)throw Error('تغير الحساب.');
    tx.set(ref,{type,value,maxDiscountLYD,minFareLYD,maxUses,usedCount:0,usedDiscountLYD:0,expiresAt:firebase.firestore.Timestamp.fromDate(expires),enabled:false,createdBy:uid,updatedBy:uid,createdAt:ctx.timestamp(),updatedAt:ctx.timestamp()});
   });
   e('couponAdminCode').value='';await load(ctx);
  }catch(err){status('تعذر حفظ المسودة: '+(err.message||'خطأ غير متوقع'));}
  finally{busy=false;e('couponAdminCreate').disabled=false;}
 }
 window.JayekCouponAdmin={load,create};
})();
