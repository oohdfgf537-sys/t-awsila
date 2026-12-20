import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('./wallet-ui.js',import.meta.url),'utf8');
function setup({eligible=true,enabled=false}={}){
 const nodes=new Map(),requests=[];
 const node=()=>({hidden:false,disabled:false,textContent:'',style:{},children:[],events:{},append(n){this.children.push(n);},removeAttribute(k){delete this[k];},addEventListener(k,fn){this.events[k]=fn;},showModal(){this.open=true;},close(){this.open=false;this.events.close?.();},querySelector(k){if(!nodes.has(k))nodes.set(k,node());return nodes.get(k);}});
 const root=node(),dialog=node(),entry=node(),user={uid:'pilot',getIdToken:async()=> 'fake-token'};
 let authChanged;let reads=0,writes=0;
 const auth={currentUser:user,onAuthStateChanged(f){authChanged=f;}};
 const context={document:{getElementById:()=>root,createElement:t=>t==='button'?entry:dialog,body:node()},firebase:{auth:()=>auth},
 localStorage:{getItem(){reads++;throw Error('Unexpected restore');},setItem(){writes++;throw Error('Unexpected storage');},removeItem(){writes++;throw Error('Unexpected storage');}},
 fetch:async(url,opt)=>{requests.push(url);assert.equal(opt.method,'POST');assert.ok(url.endsWith('/sandbox/status'));return Response.json({success:true,driverEligible:eligible,sandboxEnabled:enabled,environment:'sandbox',livePaymentsEnabled:false});},URL,AbortSignal};
 vm.runInNewContext(script,context);
 return {nodes,requests,entry,dialog,user,auth,authChanged:u=>{auth.currentUser=u;return authChanged(u);},storageCalls:()=>reads+writes,q:k=>nodes.get(k)};
}
test('eligible driver sees only local simulation with disabled real controls',async()=>{
 const t=setup();await t.authChanged(t.user);assert.equal(t.entry.hidden,false);assert.match(t.entry.textContent,/معطّل/);
 await t.entry.onclick();assert.equal(t.q('[data-real]').hidden,true);assert.equal(t.q('[data-sim]').hidden,false);
 assert.equal(t.q('[data-create]').disabled,true);assert.equal(t.q('[data-verify]').disabled,true);assert.equal(t.q('select').disabled,true);assert.equal(t.q('[data-link]').hidden,true);
 await t.q('[data-create]').onclick();await t.q('[data-verify]').onclick();
 assert.equal(t.storageCalls(),0);assert.equal(t.requests.length,2);assert.ok(t.requests.every(u=>u.endsWith('/sandbox/status')));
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
 assert.equal(t.requests.length,2);assert.equal(t.storageCalls(),0);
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
