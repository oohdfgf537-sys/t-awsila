import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('./wallet-ui.js',import.meta.url),'utf8');
function setup({eligible=true,enabled=false}={}){
 const nodes=new Map(),requests=[],created=[];
 const node=()=>({hidden:false,disabled:false,textContent:'',style:{},children:[],events:{},append(n){this.children.push(n);},removeAttribute(k){delete this[k];},addEventListener(k,fn){this.events[k]=fn;},showModal(){this.open=true;},close(){this.open=false;this.events.close?.();},querySelector(k){if(!nodes.has(k))nodes.set(k,node());return nodes.get(k);}});
 const root=node(),dialog=node(),entry=node(),user={uid:'pilot',getIdToken:async()=> 'fake-token'};
 let authChanged;let reads=0,writes=0;
 const auth={currentUser:user,onAuthStateChanged(f){authChanged=f;}};
 const context={document:{getElementById:()=>root,createElement:t=>{if(t==='button')return entry;if(t==='dialog')return dialog;const n=node();n.tag=t;created.push(n);return n;},body:node()},firebase:{auth:()=>auth},
 localStorage:{getItem(){reads++;throw Error('Unexpected restore');},setItem(){writes++;throw Error('Unexpected storage');},removeItem(){writes++;throw Error('Unexpected storage');}},
 fetch:async(url,opt)=>{requests.push(url);assert.equal(opt.method,'POST');if(url.endsWith('/sandbox/methods'))return Response.json({success:true,displayOnly:true,sandboxEnabled:false,walletCredited:false,environment:'sandbox',livePaymentsEnabled:false,methods:[{id:103,name:'ون باي - تجريبي',logoUrl:'https://cdn.ezone.ly/assets/icons/payment/onepay.webp',displayOnly:true},{id:9,name:'طريقة أخرى',logoUrl:'https://evil.test/x.png',displayOnly:true}]});assert.ok(url.endsWith('/sandbox/status'));return Response.json({success:true,driverEligible:eligible,sandboxEnabled:enabled,environment:'sandbox',livePaymentsEnabled:false});},URL,AbortSignal};
 vm.runInNewContext(script,context);
 return {nodes,requests,created,entry,dialog,user,auth,authChanged:u=>{auth.currentUser=u;return authChanged(u);},storageCalls:()=>reads+writes,q:k=>nodes.get(k)};
}
test('eligible driver sees only local simulation with disabled real controls',async()=>{
 const t=setup();await t.authChanged(t.user);assert.equal(t.entry.hidden,false);assert.match(t.entry.textContent,/معطّل/);
 await t.entry.onclick();assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.q('[data-sim]').hidden,false);
 assert.equal(t.q('[data-create]').disabled,true);assert.equal(t.q('[data-verify]').disabled,true);assert.equal(t.q('select').disabled,true);assert.equal(t.q('[data-link]').hidden,true);
 await t.q('[data-create]').onclick();await t.q('[data-verify]').onclick();
 assert.equal(t.storageCalls(),0);assert.equal(t.requests.length,3);assert.ok(t.requests.every(u=>u.endsWith('/sandbox/status')||u.endsWith('/sandbox/methods')));assert.equal(t.created.filter(n=>n.tag==='img').length,1);assert.equal(t.created.find(n=>n.tag==='img').src,'https://cdn.ezone.ly/assets/icons/payment/onepay.webp');assert.ok(t.created.filter(n=>n.tag==='small').every(n=>n.textContent==='غير متاحة للدفع'));
 await t.authChanged(null);assert.equal(t.entry.hidden,true);assert.equal(t.q('[data-sim]').hidden,true);
});
test('all four simulated amounts credit once; replay and duplicate clicks cannot increase balance',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();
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
 assert.equal(t.requests.length,3);assert.equal(t.storageCalls(),0);
 q('[data-sim-reset]').onclick();assert.equal(q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(replay.disabled,true);
});
test('closing or changing session discards simulation and cannot trigger credit',async()=>{
 const t=setup();await t.authChanged(t.user);await t.entry.onclick();
 t.q('[data-sim-amount]').value='3000';t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();
 t.dialog.close();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.q('[data-sim]').hidden,true);
 t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');
 await t.entry.onclick();t.q('[data-sim-start]').onclick();await t.authChanged(null);
 t.q('[data-sim-confirm]').onclick();assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.storageCalls(),0);
});
test('ineligible driver cannot access simulation even via click handler',async()=>{
 const t=setup({eligible:false});await t.authChanged(t.user);assert.equal(t.entry.hidden,true);
 await t.entry.onclick();assert.equal(t.q('[data-sim]').hidden,true);assert.equal(t.q('[data-real]').hidden,true);
 t.q('[data-sim-amount]').value='3000';t.q('[data-sim-start]').onclick();t.q('[data-sim-confirm]').onclick();
 assert.equal(t.q('[data-sim-balance]').textContent,'0.00 د.ل');assert.equal(t.storageCalls(),0);
});
