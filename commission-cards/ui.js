/* Commission card controls: intentionally unavailable outside the local demo project. */
(() => {
  const pilot=()=>['localhost','127.0.0.1'].includes(location.hostname)&&
    location.protocol==='http:'&&firebase.app().options.projectId==='demo-jayek-commission-cards';
  const labels={issued:'غير مفعّل',active:'مفعّل تجريبياً',void:'ملغى',redeemed:'مستخدم'};
  const errors={FORBIDDEN:'غير مصرح',INVALID_CARD:'الكرت غير صالح أو غير مفعّل',CARD_EXCEEDS_DEBT:'قيمة الكرت أكبر من الدين؛ لم يستخدم الكرت',INVALID_STATE:'لا يمكن تغيير حالة الكرت',RATE_LIMIT:'محاولات كثيرة، انتظر دقيقة'};
  const money=n=>(n/100).toFixed(2)+' د.ل';
  async function api(action,data={}){
    if(!pilot()||!user?.uid)throw Error('الخدمة غير مفعّلة');
    const uid=user.uid, token=await user.getIdToken();
    if(user?.uid!==uid)throw Error('تغير الحساب');
    const r=await fetch('http://127.0.0.1:8788/'+action,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
    const json=await r.json();
    if(user?.uid!==uid)throw Error('تغير الحساب');
    if(!r.ok||!json.success||json.pilot!==true)throw Error(errors[json.error]||'تعذر تنفيذ العملية التجريبية');
    return json.result;
  }
  window.openCommissionCards=function(admin){
    if(!pilot()){alert('بطاقات تسديد العمولات قيد الاختبار، لم يتم تفعيل البيع أو التسديد الحقيقي.');return;}
    if(!user|| (admin?!isAdminUser:(!profile||profile.role!=='driver'||profile.approved!==true||isAdminUser)))return;
    const dialog=document.createElement('dialog');
    dialog.dir='rtl';dialog.style.cssText='width:min(92vw,460px);max-height:85vh;overflow:auto;border:0;border-radius:20px;padding:20px';
    dialog.innerHTML='<h2>بطاقات تسديد العمولات</h2><p>تجربة معزولة — لا بيع أو رصيد حقيقي</p><p role="status" aria-live="polite"></p><div data-controls></div><pre style="white-space:pre-wrap;overflow-wrap:anywhere"></pre><button type="button" class="btn" data-close>إغلاق</button>';
    const status=dialog.querySelector('[role=status]'), output=dialog.querySelector('pre'), controls=dialog.querySelector('[data-controls]'), uid=user.uid;
    function button(label,run){const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=label;b.onclick=async()=>{if(user?.uid!==uid)return;for(const x of controls.querySelectorAll('button'))x.disabled=true;status.textContent='جارٍ التنفيذ...';try{await run();status.textContent='تمت العملية التجريبية';}catch(e){status.textContent=e.message;}finally{for(const x of controls.querySelectorAll('button'))x.disabled=false;}};controls.append(b);}
    if(admin){
      controls.innerHTML='<label>قيمة الكرت <select><option value="3000">30</option><option value="5000">50</option><option value="10000">100</option><option value="20000">200</option></select> د.ل</label><label>العدد <input type="number" min="1" max="50" value="1"></label><label>الرقم التسلسلي <input data-serial maxlength="24" autocomplete="off"></label>';
      button('إصدار دفعة تجريبية',async()=>{const result=await api('issue',{amountMinor:Number(controls.querySelector('select').value),count:Number(controls.querySelector('input[type=number]').value)});output.textContent='الأكواد تظهر مرة واحدة فقط؛ احفظها بشكل آمن:\n'+result.cards.map(c=>c.serial+' | '+c.code).join('\n');});
      for(const [action,label] of [['activate','تفعيل تجريبي'],['void','إلغاء الكرت']])button(label,async()=>{const result=await api(action,{serial:controls.querySelector('[data-serial]').value.trim()});output.textContent=result.serial+' — '+labels[result.status];});
      button('الكروت وسجل التدقيق',async()=>{const result=await api('list');output.textContent=result.cards.map(c=>c.serial+' — '+money(c.amountMinor)+' — '+labels[c.status]).join('\n')+'\n\nآخر عمليات التدقيق:\n'+result.audit.map(a=>a.serial+' — '+a.action+' — '+a.actorUid+(a.balanceAfterMinor===undefined?'':' — '+money(a.balanceAfterMinor))).join('\n');});
    }else{
      controls.innerHTML='<label>الرمز السري <input maxlength="57" autocomplete="off" spellcheck="false" dir="ltr"></label>';
      button('تسديد العمولة تجريبياً',async()=>{const input=controls.querySelector('input');const code=input.value;input.value='';const result=await api('redeem',{code});output.textContent=(result.duplicate?'تم تسجيل هذه البطاقة مسبقاً. الرصيد وقت التسديد: ':'المديونية بعد التسديد: ')+money(result.balanceAfterMinor);});
    }
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{output.textContent='';dialog.remove();},{once:true});
    document.body.append(dialog);dialog.showModal();
  };
})();
