import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{displayMethods,displayLogo} from './worker.mjs';
const logo='https://cdn.ezone.ly/assets/icons/payment/onepay.webp';
const uid='ferrari-phone-'+'a'.repeat(64);
const rows=[{id:103,name:'ون باي - تجريبي',isOnline:true,logoUrl:logo,secret:'private'},{id:1,name:'ون باي',isOnline:true,logoUrl:'https://other.test/secret.png'},{id:2,name:'offline',isOnline:false},{id:103,name:'duplicate',isOnline:true}];
test('catalog exposes only display fields and trusted official CDN image paths',()=>{
 assert.deepEqual(displayMethods(rows),[{id:103,name:'ون باي - تجريبي',logoUrl:logo,displayOnly:true},{id:1,name:'ون باي',logoUrl:null,displayOnly:true}]);
 for(const url of ['http://cdn.ezone.ly/assets/icons/payment/a.png','https://cdn.ezone.ly.evil.test/assets/icons/payment/a.png',logo+'?secret=1','https://cdn.ezone.ly/assets/icons/payment/a.html'])assert.equal(displayLogo(url),null);
});
test('catalog authenticates approved pilot, permits only disabled mode and performs read-only GET to Ezone',async()=>{
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'fake',EZONE_WEBHOOK_SECRET:'fake',FIREBASE_WEB_API_KEY:'fake',SANDBOX_FIREBASE_PROJECT:'jayek-payment-sandbox-2026',SANDBOX_SERVICE_ACCOUNT_JSON:'fake',PILOT_DRIVER_UID:uid,EZONE_TEST_CUSTOMER_PHONE:'0900000000',APP_ORIGIN:'https://oohdfgf537-sys.github.io',PAYMENT_EDGE_LIMITER:{limit:async()=>({success:true})}};
 const original=globalThis.fetch;let approved=true,providerCalls=0,unexpected=[];
 globalThis.fetch=async(url,opt)=>{
  try{
   if(url.startsWith('https://identitytoolkit.googleapis.com/'))return Response.json({users:[{localId:uid}]});
   if(url.startsWith('https://firestore.googleapis.com/')&&url.includes('/projects/tawsila-53870/')){
    assert.equal(opt.method,undefined);
    if(url.includes('/users/'))return Response.json({fields:{role:{stringValue:'driver'},approved:{booleanValue:approved}}});
    if(url.includes('/admins/'))return Response.json({}, {status:404});
   }
   assert.equal(url,'https://test.ezonepay.ly/LookUp/paymentMethods');assert.equal(opt.method,'GET');providerCalls++;return Response.json(rows);
  }catch(e){unexpected.push(e);throw e;}
 };
 const run=(e=env,token='Bearer mock-token')=>worker.fetch(new Request('https://worker.test/sandbox/methods',{method:'POST',headers:{Authorization:token,Origin:env.APP_ORIGIN,'CF-Connecting-IP':'192.0.2.4'}}),e);
 try{
  assert.equal((await run(env,'')).status,401);
  assert.equal((await run({...env,SANDBOX_ENABLED:'true'})).status,503);
  assert.equal((await run({...env,PAYMENT_EDGE_LIMITER:null})).status,503);
  approved=false;assert.equal((await run()).status,403);assert.equal(providerCalls,0);
  approved=true;const r=await run();assert.equal(r.status,200);const j=await r.json();assert.deepEqual(j.methods,displayMethods(rows));assert.equal(j.displayOnly,true);assert.equal(j.walletCredited,false);assert.equal(j.livePaymentsEnabled,false);assert.equal(providerCalls,1);assert.deepEqual(unexpected,[]);
 }finally{globalThis.fetch=original;}
});
