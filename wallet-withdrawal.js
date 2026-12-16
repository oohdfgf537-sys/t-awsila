/* JAYEK driver wallet refunds: manual settlement, never automatic bank transfers. */
(() => {
  const amountText = n => (n / 100).toFixed(2) + ' د.ل';
  const labels = {pending:'قيد المراجعة',reserved:'تم حجز المبلغ — بانتظار التسليم',paid:'تم التسليم',rejected:'مرفوض'};
  const stamp = () => firebase.firestore.FieldValue.serverTimestamp();
  const node = (tag, value) => { const e=document.createElement(tag); e.textContent=value; return e; };
  const approved = () => !!user && profile?.role==='driver' && profile.approved===true && !isAdminUser;
  const errText = e => e.code==='permission-denied' ? 'تعذر الوصول إلى خدمة السحب. تواصل مع الإدارة.' : (e.message || 'حاول مجدداً.');
  const active = uid => db.collection('walletWithdrawalActive').doc(uid);
  const requests = () => db.collection('walletWithdrawals');
  let dialog;
  function makeDialog(){
    dialog=document.createElement('dialog');
    dialog.dir='rtl';
    dialog.style.cssText='width:min(92vw,420px);max-height:85vh;overflow:auto;border:0;border-radius:24px;padding:20px;color:#25202a;background:white;box-shadow:0 12px 60px #0004';
    dialog.innerHTML='<h2>سحب الرصيد</h2><p id="jayekWithdrawBalance"></p><p>طلب استرداد مبلغ من الرصيد المدفوع فعلياً. لا تُسترد الهدايا أو التعبئات المجانية. تخضع العملية لمراجعة الإدارة ولا يوجد تحويل تلقائي.</p><form id="jayekWithdrawForm"><label for="jayekWithdrawAmount">المبلغ بالدينار الليبي</label><input id="jayekWithdrawAmount" type="number" min="0.01" step="0.01" required style="width:100%;margin:8px 0"><button type="submit" class="btn">إرسال طلب السحب</button></form><p id="jayekWithdrawStatus" role="status" aria-live="polite"></p><h3>طلبات السحب</h3><div id="jayekWithdrawHistory"></div><button type="button" class="btn" id="jayekWithdrawClose">إغلاق</button>';
    document.body.append(dialog);
    dialog.querySelector('#jayekWithdrawClose').onclick=()=>dialog.close();
    dialog.querySelector('form').onsubmit=submitWithdrawal;
  }
  async function refresh(){
    const uid=user?.uid;
    if(!approved()||!dialog?.open)return;
    const history=dialog.querySelector('#jayekWithdrawHistory'), balance=dialog.querySelector('#jayekWithdrawBalance'), btn=dialog.querySelector('button[type=submit]'), input=dialog.querySelector('input');
    btn.disabled=true;
    balance.textContent='جارٍ التحقق من الرصيد...';
    history.textContent='';
    try{
      const [account,rows]=await Promise.all([db.collection('users').doc(uid).get({source:'server'}),requests().where('driverId','==',uid).get({source:'server'})]);
      if(user?.uid!==uid||!dialog.open)return;
      const n=account.data()?.walletBalanceMinor;
      if(!Number.isSafeInteger(n))throw Error('رصيد غير متاح.');
      balance.textContent='رصيد المحفظة: '+amountText(n);
      input.max=Math.max(0,n)/100;
      const sorted=rows.docs.map(d=>d.data()).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
      for(const row of sorted.slice(0,10))history.append(node('p',amountText(row.amountMinor)+' — '+(labels[row.status]||'غير معروف')+(row.reason?' — '+row.reason:'')));
      if(!sorted.length)history.textContent='لا توجد طلبات سابقة.';
      btn.disabled=n<=0||sorted.some(x=>['pending','reserved'].includes(x.status));
    }catch(e){balance.textContent=errText(e);}
  }
  async function submitWithdrawal(event){
    event.preventDefault();
    if(!approved())return;
    const uid=user.uid, input=dialog.querySelector('input'), btn=dialog.querySelector('button[type=submit]'), status=dialog.querySelector('#jayekWithdrawStatus');
    if(btn.disabled)return;
    const value=Number(input.value), amount=Math.round(value*100);
    if(!Number.isSafeInteger(amount)||amount<=0||Math.abs(value*100-amount)>0.000001){status.textContent='أدخل مبلغاً صحيحاً بحد أقصى منزلتين عشريتين.';return;}
    if(!confirm('إرسال طلب سحب '+amountText(amount)+' إلى الإدارة؟'))return;
    btn.disabled=true;status.textContent='جارٍ إرسال الطلب...';
    try{
      const ref=requests().doc(), lock=active(uid), account=db.collection('users').doc(uid);
      await db.runTransaction(async tx=>{
        if(user?.uid!==uid)throw Error('تغير الحساب.');
        const [a,l]=await Promise.all([tx.get(account),tx.get(lock)]);
        if(l.exists){const previous=await tx.get(requests().doc(l.data().requestId));if(!previous.exists||!['paid','rejected'].includes(previous.data().status))throw Error('لديك طلب سحب قائم بالفعل.');}
        const n=a.data()?.walletBalanceMinor;
        if(!Number.isSafeInteger(n)||n<amount)throw Error('الرصيد غير كافٍ.');
        tx.set(ref,{driverId:uid,amountMinor:amount,status:'pending',createdAt:stamp()});
        tx.set(lock,{requestId:ref.id});
      });
      input.value='';status.textContent='تم إرسال طلب السحب. لن يُخصم الرصيد إلا بعد موافقة الإدارة.';
    }catch(e){status.textContent=errText(e);}
    await refresh();
  }
  window.openJayekWithdrawal=()=>{
    if(!approved())return;
    if(!dialog)makeDialog();
    if(!dialog.open)dialog.showModal();
    dialog.querySelector('#jayekWithdrawStatus').textContent='';
    refresh();
  };
  window.loadJayekWithdrawals=async()=>{
    const box=document.getElementById('adminWalletWithdrawals');
    if(!box||!user||!isAdminUser)return;
    const uid=user.uid;
    box.textContent='جارٍ تحميل طلبات السحب...';
    try{
      const [live,done]=await Promise.all([requests().where('status','in',['pending','reserved']).get({source:'server'}),requests().where('status','in',['paid','rejected']).limit(100).get({source:'server'})]);
      if(user?.uid!==uid||!isAdminUser)return;
      box.replaceChildren();
      for(const d of [...live.docs,...done.docs]){
        const x=d.data(), card=node('article','');card.className='admin-record';
        card.append(node('p','السائق: '+x.driverId),node('p','المبلغ: '+amountText(x.amountMinor)),node('p',labels[x.status]),node('p','الطلب: '+d.id));
        if(x.reason)card.append(node('p','السبب: '+x.reason));
        if(x.paymentReference)card.append(node('p','مرجع التسليم: '+x.paymentReference));
        const add=(title,action)=>{const b=node('button',title);b.type='button';b.className='btn';b.onclick=()=>review(d.id,action,b);card.append(b);};
        if(x.status==='pending'){add('تحقق من الدفع واحجز المبلغ','reserve');add('رفض الطلب','reject');}
        if(x.status==='reserved'){
          card.append(node('p','المبلغ مخصوم بالفعل. لا تخصمه مجدداً. سلّم المبلغ مرة واحدة فقط وتحقق من مرجع الدفع.'));
          if(x.reviewedBy===uid)add('تأكيد تسليم المبلغ','pay');
        }
        box.append(card);
      }
      if(!box.children.length)box.textContent='لا توجد طلبات سحب.';
    }catch(e){box.textContent=errText(e);}
  };
  async function review(id,action,button){
    if(!user||!isAdminUser||button.disabled)return;
    const uid=user.uid;
    let note='';
    if(action==='reserve'&&!confirm('هل تحققت من إثبات الشحن المدفوع فعلياً ومن أنه ليس هدية أو رصيداً مجانياً ولم يُرد سابقاً؟ ستخصم هذه الخطوة المبلغ الآن ولا تنفذ أي تحويل.'))return;
    if(action==='reject'){note=(prompt('سبب الرفض')||'').trim();if(!note||note.length>300)return;}
    if(action==='pay'){note=(prompt('مرجع تسليم المبلغ الفعلي (بعد التحقق من الدفع مرة واحدة فقط)')||'').trim();if(!note||note.length>120)return;if(!confirm('هل تم تسليم المبلغ فعلياً؟'))return;}
    const ref=requests().doc(id);
    button.disabled=true;
    try{
      await db.runTransaction(async tx=>{
        if(user?.uid!==uid||!isAdminUser)throw Error('تغير الحساب.');
        const snap=await tx.get(ref), x=snap.data();
        if(!x||x.status!==(action==='pay'?'reserved':'pending'))throw Error('تمت معالجة الطلب بالفعل.');
        if(action==='reserve'){
          const account=db.collection('users').doc(x.driverId), a=await tx.get(account), n=a.data()?.walletBalanceMinor;
          if(!Number.isSafeInteger(n)||!Number.isSafeInteger(x.amountMinor)||x.amountMinor<=0||n<x.amountMinor)throw Error('الرصيد الحالي لا يكفي.');
          tx.update(account,{walletBalanceMinor:n-x.amountMinor,lastWalletWithdrawalId:id});
          tx.update(ref,{status:'reserved',reviewedAt:stamp(),reviewedBy:uid,balanceBeforeMinor:n,balanceAfterMinor:n-x.amountMinor});
        }else if(action==='reject')tx.update(ref,{status:'rejected',reviewedAt:stamp(),reviewedBy:uid,reason:note});
        else {if(x.reviewedBy!==uid)throw Error('التسليم من اختصاص الإدارة التي حجزت المبلغ.');tx.update(ref,{status:'paid',paidAt:stamp(),paymentReference:note});}
      });
      await window.loadJayekWithdrawals();
    }catch(e){alert(errText(e));button.disabled=false;}
  }
})();