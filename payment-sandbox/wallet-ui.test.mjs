import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('./wallet-ui.js',import.meta.url),'utf8');
test('eligible driver sees disabled pilot UI; no balance, link, or create requests',async()=>{
 const nodes=new Map(),requests=[];
 const node=()=>({hidden:false,disabled:false,textContent:'',style:{},children:[],append(n){this.children.push(n);},removeAttribute(k){delete this[k];},addEventListener(){},showModal(){this.open=true;},close(){this.open=false;},querySelector(k){if(!nodes.has(k))nodes.set(k,node());return nodes.get(k);}});
 const root=node(),dialog=node(),entry=node(),user={uid:'pilot',getIdToken:async()=> 'fake-token'};
 let authChanged;let reads=0;
 const auth={currentUser:user,onAuthStateChanged(f){authChanged=f;}};
 const context={document:{getElementById:()=>root,createElement:t=>t==='button'?entry:dialog,body:node()},firebase:{auth:()=>auth},localStorage:{getItem(){reads++;throw Error('Unexpected restore');}},fetch:async(url,opt)=>{requests.push(url);assert.equal(opt.method,'POST');return Response.json({success:true,driverEligible:true,sandboxEnabled:false,environment:'sandbox',livePaymentsEnabled:false});},URL,AbortSignal};
 vm.runInNewContext(script,context);
 await authChanged(user);assert.equal(entry.hidden,false);assert.match(entry.textContent,/معطلة/);
 await entry.onclick();assert.equal(nodes.get('[data-create]').disabled,true);assert.equal(nodes.get('[data-verify]').disabled,true);assert.equal(nodes.get('select').disabled,true);assert.equal(nodes.get('[data-link]').hidden,true);
 await nodes.get('[data-create]').onclick();await nodes.get('[data-verify]').onclick();
 assert.equal(reads,0);assert.equal(requests.length,2);assert.ok(requests.every(u=>u.endsWith('/sandbox/status')));
 auth.currentUser=null;await authChanged(null);assert.equal(entry.hidden,true);
});
