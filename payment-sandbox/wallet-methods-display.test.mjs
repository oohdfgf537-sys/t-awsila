import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('./wallet-methods-display.js',import.meta.url),'utf8');
function setup(response){
 const created=[],requests=[];
 function node(tag){const n={tag,hidden:true,open:false,children:[],style:{},events:{},append(c){this.children.push(c);},addEventListener(k,f){this.events[k]=f;}};Object.defineProperty(n,'textContent',{get(){return this.text||'';},set(v){this.text=v;this.children=[];}});return n;}
 const section=node('section'),grid=node('grid'),message=node('p'),dialog=node('dialog');
 const user={uid:'pilot',getIdToken:async()=>'synthetic-token'};
 let observer,approved=true;
 const auth={currentUser:user,onAuthStateChanged(fn){observer=fn;}};
 const window={};
 vm.runInNewContext(code,{window,URL,AbortSignal,firebase:{auth:()=>auth},driverWalletAllowed:()=>approved,
  document:{getElementById:key=>({jayekEzoneMethods:section,jayekEzoneMethodsGrid:grid,jayekEzoneMethodsMessage:message,driverTopupDialog:dialog})[key],createElement(tag){const n=node(tag);created.push(n);return n;}},
  fetch:async(url,opt)=>{requests.push({url,opt});return response();}});
 return {window,dialog,section,grid,message,requests,created,deny(){approved=false;},logout(){auth.currentUser=null;observer(null);}};
}
const logo='https://cdn.ezone.ly/assets/icons/payment/onepay.webp';
const catalog=()=>Response.json({success:true,displayOnly:true,environment:'sandbox',sandboxEnabled:false,livePaymentsEnabled:false,walletCredited:false,methods:[{name:'ون باي',logoUrl:logo,displayOnly:true},{name:'طريقة رسمية أخرى',logoUrl:'https://untrusted.test/x.png',displayOnly:true},{name:'Invalid',displayOnly:false}]});
test('wallet display reads only methods and renders safe noninteractive cards',async()=>{
 const t=setup(catalog);await t.window.jayekPaymentLogos.load();assert.equal(t.requests.length,0);
 t.dialog.open=true;await t.window.jayekPaymentLogos.load();assert.equal(t.section.hidden,false);assert.equal(t.grid.children.length,2);
 assert.equal(t.requests.length,1);assert.equal(t.requests[0].url,'https://jayek-payment.oohdfgf537.workers.dev/sandbox/methods');
 assert.equal(t.requests[0].opt.body,'{}');assert.equal(t.requests[0].opt.headers.Authorization,'Bearer synthetic-token');
 assert.equal(t.grid.children[0].children[0].src,logo);assert.ok(!t.grid.children[1].children.some(n=>n.tag==='img'));
 assert.ok(t.grid.children.every(c=>c.children.some(n=>n.textContent==='غير متاحة للدفع')));
 assert.ok(t.created.every(n=>!['button','input','a','form'].includes(n.tag)));
});
test('non-pilot server rejection falls back to known logo; eligibility required',async()=>{
 const t=setup(()=>Response.json({error:'UNAUTHORIZED'},{status:401}));t.dialog.open=true;await t.window.jayekPaymentLogos.load();
 assert.equal(t.grid.children.length,1);assert.equal(t.grid.children[0].children[0].src,logo);
 t.deny();await t.window.jayekPaymentLogos.load();assert.equal(t.section.hidden,true);assert.equal(t.requests.length,1);
});
test('reject enabled catalog and ignore stale response after logout',async()=>{
 const t=setup(()=>Response.json({success:true,displayOnly:true,environment:'sandbox',sandboxEnabled:true,livePaymentsEnabled:false,walletCredited:false,methods:[]}));t.dialog.open=true;await t.window.jayekPaymentLogos.load();assert.equal(t.grid.children.length,1);
 let resolve;const x=setup(()=>new Promise(r=>{resolve=r;}));x.dialog.open=true;const p=x.window.jayekPaymentLogos.load();await new Promise(setImmediate);x.logout();resolve(catalog());await p;assert.equal(x.section.hidden,true);assert.equal(x.grid.children.length,0);
});
