/* JAYEK: display-only commission cards preview. Never calls Firebase or payment services. */
(() => {
  const panel=document.getElementById('jayekCommissionPreview');
  if(!panel)return;
  const state={uid:null,cards:[]};
  const field=id=>panel.querySelector('[data-card-'+id+']');
  const currentAdmin=()=>typeof user!=='undefined'&&user?.uid&&typeof isAdminUser!=='undefined'&&isAdminUser===true?user.uid:null;
  function sync(){
    const uid=currentAdmin();
    if(uid!==state.uid){state.uid=uid;state.cards=[];field('status').textContent='';render();}
    field('body').hidden=!uid;
    field('locked').hidden=!!uid;
    return uid;
  }
  const makeCode=()=> 'DEMO-'+Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
  function render(){
    const rows=field('rows');rows.replaceChildren();
    field('issued').textContent=String(state.cards.length);
    field('voided').textContent=String(state.cards.filter(c=>c.voided).length);
    for(const card of state.cards){
      const row=document.createElement('div');row.className='jcc-card';
      const info=document.createElement('div'),name=document.createElement('strong'),code=document.createElement('code');
      name.textContent=card.amount+' د.ل — '+(card.voided?'ملغى':'كرت تجريبي');
      code.dir='ltr';code.textContent=card.code;
      info.append(name,code);
      const btn=document.createElement('button');btn.type='button';btn.className='jcc-void';btn.textContent='إلغاء';btn.disabled=card.voided;
      btn.onclick=()=>{if(!sync()||!state.cards.includes(card))return;card.voided=true;render();field('status').textContent='تم إلغاء الكرت التجريبي.';};
      row.append(info,btn);rows.append(row);
    }
    field('empty').hidden=state.cards.length>0;
  }
  field('issue').addEventListener('click',()=>{
    if(!sync())return;
    const amount=Number(field('amount').value),count=Number(field('count').value);
    if(![30,50,100,200].includes(amount)||!Number.isInteger(count)||count<1||count>50||state.cards.length+count>250){field('status').textContent='اختر فئة صحيحة وعدداً من 1 إلى 50 (250 كرتاً كحد أقصى لكل جلسة).';return;}
    if(!globalThis.crypto?.getRandomValues){field('status').textContent='تعذر إصدار الأكواد الآمنة في هذا المتصفح.';return;}
    const used=new Set(state.cards.map(c=>c.code));
    const batch=Array.from({length:count},()=>{let code;do{code=makeCode();}while(used.has(code));used.add(code);return {amount,code,voided:false};});
    state.cards.unshift(...batch);render();field('status').textContent='تم إصدار '+count+' كرت تجريبي. غير صالح للبيع أو التسديد.';
  });
  // No persistence: preview cards are discarded on reload and account changes.
  const open=()=>sync();
  panel.addEventListener('pointerdown',open,true);
  panel.addEventListener('focusin',open,true);
  sync();
  // Existing app loads admin status asynchronously. Observe the wallet panel visibility.
  const task=panel.closest('[data-admin-task]');
  if(task)new MutationObserver(open).observe(task,{attributes:true,attributeFilter:['hidden','style','class']});
  setInterval(open,1000);
})();
