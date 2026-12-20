import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../payment-pilot-check.html',import.meta.url),'utf8');
const code=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
function setup(response){
 const node=()=>({dataset:{},textContent:'',disabled:true,hidden:true,children:[],append(n){this.children.push(n)},addEventListener(_,f){this.click=f;}});
 const result=node(),button=node(),catalog=node(),catalogButton=node(),catalogResult=node(),methods=node(),created=[];
 const user={uid:'pilot',getIdToken:async()=> 'test-token'},requests=[];
 let observer;
 const auth={currentUser:null,onAuthStateChanged(f){observer=f;}};
 vm.runInNewContext(code,{firebase:{auth:()=>auth},document:{getElementById:(id)=>({check:button,result,catalog,catalogButton,catalogResult,methods})[id],createElement(tag){const n=node();n.tag=tag;created.push(n);return n;}},URL,AbortSignal,fetch:async(url,opt)=>{requests.push({url,opt});return response(url);}});
 return {button,result,requests,catalog,catalogButton,catalogResult,methods,created,login(u=user){auth.currentUser=u;observer(u);},user};
}
const ok=()=>Response.json({success:true,driverEligible:true,environment:'sandbox',sandboxEnabled:false,livePaymentsEnabled:false,walletCredited:false});
test('read-only button uses current Firebase session, no token or balance display',async()=>{
 const t=setup(ok);t.login(null);assert.equal(t.button.disabled,true);await t.button.click();assert.equal(t.requests.length,0);
 t.login();await t.button.click();assert.equal(t.result.dataset.state,'success');assert.match(t.result.textContent,/لم يتغير الرصيد/);
 assert.equal(t.requests.length,1);assert.equal(t.requests[0].url,'https://jayek-payment.oohdfgf537.workers.dev/sandbox/status');
 assert.equal(t.requests[0].opt.method,'POST');assert.equal(t.requests[0].opt.body,'{}');assert.equal(t.requests[0].opt.headers.Authorization,'Bearer test-token');assert.ok(!t.result.textContent.includes('test-token'));
});
test('unauthorized or enabled status never shows positive result',async()=>{
 for(const response of [()=>Response.json({error:'UNAUTHORIZED'},{status:401}),()=>Response.json({success:true,driverEligible:true,environment:'sandbox',sandboxEnabled:true,livePaymentsEnabled:false,walletCredited:false})]){
  const t=setup(response);t.login();await t.button.click();assert.equal(t.result.dataset.state,'error');
 }
});
test('stale reply after account change is ignored',async()=>{
 let resolve;const t=setup(()=>new Promise(r=>{resolve=r;}));t.login();
 const pending=t.button.click();await new Promise(setImmediate);t.login(null);resolve(ok());await pending;assert.equal(t.button.disabled,true);assert.equal(t.result.dataset.state,'neutral');
});
test('pilot diagnostic shows only allowlisted code and refreshes login token',async()=>{
 let refresh=false;
 const t=setup(()=>Response.json({error:'AUTH_KEY_CONFIGURATION',debug:'private-google-error'},{status:503}));
 t.login({uid:'pilot',getIdToken:async force=>{refresh=force;return 'test-token';}});
 await t.button.click();assert.equal(refresh,true);assert.match(t.result.textContent,/AUTH_KEY_CONFIGURATION/);assert.ok(!t.result.textContent.includes('private-google-error'));
 const x=setup(()=>Response.json({error:'secret-token-or-raw-error'},{status:401}));x.login();await x.button.click();assert.match(x.result.textContent,/STATUS_REJECTED/);assert.ok(!x.result.textContent.includes('secret-token-or-raw-error'));
});

test('public preview reads only authorized disabled catalog and renders trusted logos',async()=>{
 const t=setup(url=>url.endsWith('/sandbox/status')?ok():Response.json({success:true,displayOnly:true,environment:'sandbox',sandboxEnabled:false,livePaymentsEnabled:false,walletCredited:false,methods:[{name:'ون باي',displayOnly:true,logoUrl:'https://cdn.ezone.ly/assets/icons/payment/onepay.webp'},{name:'طريقة أخرى',displayOnly:true,logoUrl:'https://evil.test/a.png'}]}));
 t.login();await t.catalogButton.click();assert.equal(t.requests.length,0);
 await t.button.click();assert.equal(t.catalog.hidden,false);await t.catalogButton.click();
 assert.equal(t.requests.length,2);assert.ok(t.requests[1].url.endsWith('/sandbox/methods'));assert.equal(t.created.filter(n=>n.tag==='img').length,1);
 assert.equal(t.created.find(n=>n.tag==='img').src,'https://cdn.ezone.ly/assets/icons/payment/onepay.webp');
 assert.equal(t.created.filter(n=>n.tag==='small').length,2);t.login(null);assert.equal(t.catalog.hidden,true);
});
