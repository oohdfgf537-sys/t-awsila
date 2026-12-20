import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('./wallet-ui.js',import.meta.url),'utf8');
function setup({eligible=true,enabled=false,failCreate=false,badLink=false,shared=new Map(),locks=true,publicEnabled=enabled,publicVersion='1.1.9-sandbox',live=false,failStatus=false}={}){
 const nodes=new Map(),requests=[],created=[];
 const node=()=>({hidden:false,disabled:false,textContent:'',style:{},children:[],events:{},append(n){this.children.push(n);},removeAttribute(k){delete this[k];},addEventListener(k,fn){this.events[k]=fn;},showModal(){this.open=true;},close(){this.open=false;this.events.close?.();},querySelector(k){if(!nodes.has(k))nodes.set(k,node());return nodes.get(k);}});
 const root=node(),dialog=node(),entry=node(),user={uid:'pilot',getIdToken:async()=> 'fake-token'};
 let authChanged;let reads=0,writes=0,paid=false,credited=false,creations=0,fail=false;const id='JAYEK-SBX-'+'a'.repeat(32);
 const auth={currentUser:user,onAuthStateChanged(f){authChanged=f;}};
 const context={document:{getElementById:()=>root,createElement:t=>{if(t==='button')return entry;if(t==='dialog')return dialog;const n=node();n.tag=t;created.push(n);return n;},body:node()},firebase:{auth:()=>auth},
 localStorage:{getItem(k){reads++;return shared.get(k)??null;},setItem(k,v){writes++;shared.set(k,v);}},
 navigator:locks?{locks:{request:async(k,fn)=>fn()}}:{},confirm:()=>true,
 fetch:async(url,opt)=>{
  requests.push(url);
  if(url.endsWith('.dev/')){assert.equal(opt.method,'GET');assert.equal(opt.cache,'no-store');assert.equal(opt.credentials,'omit');assert.equal(opt.headers,undefined);return Response.json({service:'JAYEK PAYMENT',version:publicVersion,environment:'sandbox',livePaymentsEnabled:live,sandboxEnabled:publicEnabled});}
  assert.equal(opt.method,'POST');assert.equal(opt.headers.Authorization,'Bearer fake-token');
  const body=JSON.parse(opt.body),route=url.split('/').pop();
  const reply=o=>Response.json({success:true,environment:'sandbox',livePaymentsEnabled:false,...o});
  if(route==='methods')return reply({displayOnly:true,sandboxEnabled:false,walletCredited:false,methods:[{id:103,name:'ون باي - تجريبي',logoUrl:'https://cdn.ezone.ly/assets/icons/payment/onepay.webp',displayOnly:true},{id:9,name:'طريقة أخرى',logoUrl:'https://evil.test/x.png',displayOnly:true}]});
  if(route==='status'){if(failStatus)throw Error('network unavailable');return reply({driverEligible:eligible,sandboxEnabled:enabled,walletCredited:false});}
  assert.equal(enabled,true);
  if(route==='balance')return reply({balanceMinor:credited?3000:0,currency:'LYD'});
  if(route==='create'){assert.equal(body.amountMinor,3000);creations++;if(failCreate)throw Error('lost response');return reply({orderId:id,amountMinor:3000,currency:'LYD',link:badLink?'https://evil.test/pay':'https://dlink.ezonepay.ly/mock'});}
  if(route==='verify'){assert.equal(body.orderId,id);if(fail)throw Error('network');if(!paid)return reply({status:'pending'});const duplicate=credited;credited=true;return reply({status:'credited',duplicate});}
  throw Error('Unexpected request');
 },URL,AbortSignal};
 vm.runInNewContext(script,context);
 return {nodes,requests,created,entry,dialog,user,auth,authChanged:u=>{auth.currentUser=u;return authChanged(u);},storageCalls:()=>reads+writes,setMode:(a,b=a)=>{enabled=a;publicEnabled=b;},pay:()=>{paid=true},failVerify:()=>{fail=true},creations:()=>creations,q:k=>nodes.get(k)};
}
test('eligible driver sees only local simulation with disabled real controls',async()=>{
 const t=setup();await t.authChanged(t.user);assert.equal(t.entry.hidden,false);assert.match(t.entry.textContent,/محفظة تجريبية/);
 await t.entry.onclick();assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-simulation]').hidden,false);await t.q('[data-simulation]').onclick();assert.equal(t.q('[data-sim]').hidden,false);
 assert.equal(t.q('[data-create]').disabled,true);assert.equal(t.q('[data-verify]').disabled,true);assert.equal(t.q('[data-link]').hidden,true);
 await t.q('[data-create]').onclick();await t.q('[data-verify]').onclick();
 assert.equal(t.storageCalls(),0);assert.equal(t.requests.length,6);assert.ok(t.requests.every(u=>u.endsWith('/sandbox/status')||u.endsWith('/sandbox/methods')||u.endsWith('.dev/')));assert.equal(t.created.filter(n=>n.tag==='img').length,1);assert.equal(t.created.find(n=>n.tag==='img').src,'https://cdn.ezone.ly/assets/icons/payment/onepay.webp');assert.ok(t.created.filter(n=>n.tag==='small').every(n=>n.textContent==='غير متاحة للدفع'));
 await t.authChanged(null);assert.equal(t.entry.hidden,true);assert.equal(t.q('[data-sim]').hidden,true);
});
test('all four simulated amounts credit once; replay and duplicate clicks cannot increase balance',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();await t.q('[data-simulation]').onclick();
 const q=t.q,amount=q('[data-sim-amount]'),start=q('[data-sim-start]'),confirm=q('[data-sim-confirm]'),replay=q('[data-sim-replay]');
 assert.equal(q('[data-sim-balance]').textContent,'0.00 د.ل');
 amount.value='123';start.onclick();assert.equal(confirm.disabled,true);assert.match(q('[data-sim-status]').textContent,/صحيحاً/);
 let sum=0,n=0;
 for(const value of [3000,5000,10000,20000]){
  amount.value=String(value);start.onclick();start.onclick();assert.equal(start.disabled,true);
  assert.equal(q('[data-sim-balance]').textContent,(sum/100).toFixed(2)+' د.ل');
  confirm.onclick();confirm.onclick();sum+=value;n++;
  assert.equal(q('[data-sim-balance]').textContent,(sum/100).toFixed(2)+' د.ل');
  assert.equal(q('[data-sim-history]').textContent.split('\n').length,n);
  replay.onclick();replay.onclick();assert.match(q('[data-sim-status]').textContent,/منع التكرار/);
  assert.equal(q('[data-sim-balance]').textContent,(sum/100).toFixed(2)+' د.ل');
 }
 assert.equal(t.requests.length,6);assert.equal(t.storageCalls(),0);
 q('[data-sim-reset]').onclick();assert.equal(q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(replay.disabled,true);
});
test('closing or changing session discards simulation and cannot trigger credit',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();await t.q('[data-simulation]').onclick();
 t.q('[data-sim-amount]').value='3000';t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();
 t.dialog.close();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.q('[data-sim]').hidden,true);
 t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');
 await t.entry.onclick();await t.q('[data-simulation]').onclick();t.q('[data-sim-start]').onclick();await t.authChanged(null);
 t.q('[data-sim-confirm]').onclick();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.storageCalls(),0);
});
test('ineligible driver cannot access simulation even via click handler',async()=>{
 const t=setup({eligible:false});await t.authChanged(t.user);assert.equal(t.entry.hidden,true);
 await t.entry.onclick();assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-real]').hidden,true);
 t.q('[data-sim-amount]').value='3000';t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();
 assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.storageCalls(),0);
});


test('actual sandbox UI contract: single 30 LYD, pending, credit, repeat verification, reopen',async()=>{
 const t=setup({enabled:true});await t.authChanged(t.user);await t.entry.onclick();
 assert.equal(t.q('[data-create]').disabled,false);
 await Promise.all([t.q('[data-create]').onclick(),t.q('[data-create]').onclick()]);
 assert.equal(t.creations(),1);assert.equal(t.q('[data-link]').href,'https://dlink.ezonepay.ly/mock');
 await t.q('[data-verify]').onclick();assert.match(t.q('[data-status]').textContent,/لم يتم تأكيد/);
 assert.match(t.q('[data-balance]').textContent,/0.00/);
 t.pay();await t.q('[data-verify]').onclick();assert.match(t.q('[data-balance]').textContent,/30.00/);
 assert.match(t.q('[data-audit]').textContent,/الفرق: 30.00/);
 await t.q('[data-verify]').onclick();assert.match(t.q('[data-status]').textContent,/منع الخادم/);
 assert.match(t.q('[data-balance]').textContent,/30.00/);assert.equal(t.q('[data-link]').hidden,true);
 t.dialog.close();await t.entry.onclick();assert.equal(t.q('[data-create]').disabled,true);
 await t.q('[data-verify]').onclick();assert.equal(t.creations(),1);assert.match(t.q('[data-balance]').textContent,/30.00/);
});
for(const options of [{failCreate:true},{badLink:true}]){
 test('ambiguous or invalid create response blocks further creation including reopen '+JSON.stringify(options),async()=>{
  const t=setup({enabled:true,...options});await t.authChanged(t.user);await t.entry.onclick();
  await t.q('[data-create]').onclick();assert.equal(t.creations(),1);assert.equal(t.q('[data-link]').hidden,true);
  await t.q('[data-create]').onclick();t.dialog.close();await t.entry.onclick();await t.q('[data-create]').onclick();
  assert.equal(t.creations(),1);assert.equal(t.q('[data-create]').disabled,true);
 });
}
test('no cross-tab lock support: no creation',async()=>{
 const t=setup({enabled:true,locks:false});await t.authChanged(t.user);await t.entry.onclick();
 await t.q('[data-create]').onclick();assert.equal(t.creations(),0);
});
test('other tab restores existing intent without requesting another payment',async()=>{
 const shared=new Map(),a=setup({enabled:true,shared}),b=setup({enabled:true,shared});
 await a.authChanged(a.user);await b.authChanged(b.user);await a.entry.onclick();await b.entry.onclick();
 await a.q('[data-create]').onclick();await b.q('[data-create]').onclick();
 assert.equal(a.creations(),1);assert.equal(b.creations(),0);assert.equal(b.q('[data-verify]').disabled,false);
});

test('disabled server never opens simulation automatically; same dialog can connect after activation',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();
 assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-real]').hidden,true);
 t.setMode(true);await t.q('[data-refresh]').onclick();
 assert.equal(t.q('[data-real]').hidden,false);assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-create]').disabled,false);assert.match(t.q('[data-mode]').textContent,/متصل بخادم/);
 assert.equal(t.creations(),0);
});
test('mismatched public and authenticated flags fail closed in both directions',async()=>{
 for(const [enabled,publicEnabled] of [[true,false],[false,true]]){
  const t=setup({enabled,publicEnabled});await t.authChanged(t.user);await t.entry.onclick();
  assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.q('[data-simulation]').hidden,true);assert.equal(t.q('[data-sim]').hidden,true);
  assert.match(t.q('[data-status]').textContent,/غير متطابقتين/);await t.q('[data-create]').onclick();assert.equal(t.creations(),0);
  t.setMode(true);await t.q('[data-refresh]').onclick();assert.equal(t.q('[data-create]').disabled,false);
 }
});
test('a stale disabled simulation button never opens after server activation',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();t.setMode(true);await t.q('[data-simulation]').onclick();
 assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.creations(),0);
 await t.q('[data-refresh]').onclick();assert.equal(t.q('[data-real]').hidden,false);
});
test('unexpected worker version or live flag never enables any mode',async()=>{
 for(const options of [{publicVersion:'1.0.0'},{live:true}]){
  const t=setup({enabled:true,...options});await t.authChanged(t.user);await t.entry.onclick();
  assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.q('[data-simulation]').hidden,true);assert.equal(t.q('[data-create]').disabled,true);
 }
});
test('disable after connection blocks creation before sending create',async()=>{
 const t=setup({enabled:true});await t.authChanged(t.user);await t.entry.onclick();t.setMode(false);
 await t.q('[data-create]').onclick();assert.equal(t.creations(),0);
 await t.q('[data-refresh]').onclick();assert.equal(t.q('[data-real]').hidden,true);
});
