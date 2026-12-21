import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker,{createOrder,settle,verifiedEvent,storeFor,testMethod,subscriptionChecks,consumeRate,auditOrder,auditExpiredOrder,archiveExpiredOrder,createProof,verifyProof,proofWallet,recoverOrder,expiryCheck} from './worker.mjs';
const uid='ferrari-phone-'+'a'.repeat(64);
const other='ferrari-phone-'+'b'.repeat(64);
function memory(){
  const docs=new Map();let version=0;
  return {docs,get:async(c,id)=>structuredClone(docs.get(c+'/'+id)||null),write:(c,id,data,old)=>({key:c+'/'+id,data,old}),commit:async writes=>{
    await Promise.resolve();
    if(writes.some(w=>(docs.get(w.key)?.version??null)!==(w.old?.version??null)))return false;
    for(const w of writes)docs.set(w.key,{data:structuredClone(w.data),version:String(++version)});
    return true;
  }};
}
async function setup(){
  const s=memory();let order,link,transactions=[];
  const api=async(path,b)=>{
    if(path==='/LookUp/paymentMethods')return [{id:7,name:'ون باي - تجريبي',isOnline:true},{id:8,name:'ون باي',isOnline:true}];
    if(b){assert.equal(b.MaxUsageCount,1);assert.deepEqual(b.IncludedPaymentMethods,[7]);assert.equal(b.Currency,'LYD');assert.equal(b.IsUniqueOrderReference,true);order=b;link={id:26976,orderReference:b.OrderReference,amount:b.Amount,currency:'LYD',paymentMethods:[{id:7,name:'ون باي - تجريبي'}],maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:b.ExpiresAt,link:'https://dlink.ezonepay.ly/abc'};return link;}
    if(path.includes('/transactions'))return {items:transactions,hasNext:false,totalItems:transactions.length};
    return link;
  };
  const result=await createOrder(uid,3000,s,api,'0900000000');
  const paid={id:9443,paymentType:'Online',paymentMethodName:'ون باي - تجريبي',amount:30,currency:'LYD',paidAt:new Date().toISOString()};
  return {s,api,id:result.orderId,paid,link, setTx:v=>{transactions=v;}};
}
test('pending order cannot credit wallet',async()=>{const x=await setup();assert.deepEqual(await settle(x.id,uid,null,x.s,x.api),{status:'pending'});assert.equal(await x.s.get('sandboxWallets',uid),null);});
test('owner only; no cross-driver access',async()=>{const x=await setup();x.setTx([x.paid]);await assert.rejects(settle(x.id,other,null,x.s,x.api),/ORDER_NOT_FOUND/);});
test('amount, currency, event transaction, and order reference mismatch fail',async()=>{const x=await setup();for(const t of [{...x.paid,amount:50},{...x.paid,currency:'USD'},{...x.paid,paymentType:'cashout'},{...x.paid,paymentMethodName:'ون باي'},{...x.paid,paidAt:'2000-01-01'}]){x.setTx([t]);await assert.rejects(settle(x.id,uid,null,x.s,x.api),/TRANSACTION_MISMATCH/);}x.setTx([x.paid]);await assert.rejects(settle(x.id,null,123,x.s,x.api),/TRANSACTION_MISMATCH/);x.link.orderReference='different';await assert.rejects(settle(x.id,uid,null,x.s,x.api),/PROVIDER_ORDER_MISMATCH/);assert.equal(await x.s.get('sandboxWallets',uid),null);});
test('parallel webhook and poll credit exactly once',async()=>{const x=await setup();x.setTx([x.paid]);const r=await Promise.all([settle(x.id,uid,null,x.s,x.api),settle(x.id,null,9443,x.s,x.api)]);assert.equal(r.filter(y=>!y.duplicate).length,1);assert.equal((await x.s.get('sandboxWallets',uid)).data.balanceMinor,3000);assert.equal((await settle(x.id,uid,null,x.s,x.api)).duplicate,true);});
test('replayed transaction on second order rejected',async()=>{const x=await setup();x.setTx([x.paid]);await settle(x.id,uid,null,x.s,x.api);const y=await createOrder(uid,3000,x.s,x.api,'0900000000');await assert.rejects(settle(y.orderId,uid,null,x.s,x.api),/TRANSACTION_ALREADY_USED/);assert.equal((await x.s.get('sandboxWallets',uid)).data.balanceMinor,3000);});
test('multiple paid transactions fail closed',async()=>{const x=await setup();x.setTx([x.paid,{...x.paid,id:9444}]);await assert.rejects(settle(x.id,uid,null,x.s,x.api),/UNEXPECTED_TRANSACTIONS/);});
test('valid signature on raw payload; tampering and wrong secret rejected',async()=>{const event={event:2,transactionId:9443,transactionType:'online',orderReference:'JAYEK-SBX-'+'a'.repeat(32),updatedUtc:new Date().toISOString()};const raw=Buffer.from(JSON.stringify(event));const sig=createHmac('sha256','test-secret').update(raw).digest('base64');assert.deepEqual(await verifiedEvent(raw,sig,'test-secret'),event);await assert.rejects(verifiedEvent(raw,sig,'wrong'),/INVALID_SIGNATURE/);await assert.rejects(verifiedEvent(Buffer.concat([raw,Buffer.from(' ')]),sig,'test-secret'),/INVALID_SIGNATURE/);});
test('unsigned webhook and non-payment event rejected',async()=>{const raw=Buffer.from('{"event":5}');const sig=createHmac('sha256','test-secret').update(raw).digest('base64');await assert.rejects(verifiedEvent(raw,null,'test-secret'),/INVALID_SIGNATURE/);await assert.rejects(verifiedEvent(raw,sig,'test-secret'),/UNSUPPORTED_EVENT/);});
test('production storage forbidden and atomic conditional write payload',async()=>{assert.throws(()=>storeFor('tawsila-53870','fake'),/SANDBOX_CONFIG_INVALID/);const s=storeFor('jayek-payment-sandbox-test','fake',async(url,opt)=>{assert.match(url,/jayek-payment-sandbox-test.*documents:commit$/);let w=JSON.parse(opt.body).writes;assert.deepEqual(w[0].currentDocument,{exists:false});assert.equal(w[1].currentDocument.updateTime,'version');return {status:200};});assert.throws(()=>s.write('users',uid,{},null),/INVALID_STORAGE_PATH/);assert.equal(await s.commit([s.write('sandboxReceipts','9443',{amountMinor:3000},null),s.write('sandboxWallets',uid,{balanceMinor:3000},{version:'version'})]),true);});
test('worker default denies every payment request',async()=>{let r=await worker.fetch(new Request('https://worker.test/sandbox/create',{method:'POST'}),{});assert.equal(r.status,503);assert.equal((await r.json()).livePaymentsEnabled,false);});

test('method discovery refuses missing, offline, ambiguous or regular options',async()=>{
 for(const list of [[],[{id:7,name:'ون باي',isOnline:true}],[{id:7,name:'ون باي - تجريبي',isOnline:false}],[{id:7,name:'ون باي - تجريبي',isOnline:true},{id:8,name:'ون باي - تجريبي',isOnline:true}]]){
  await assert.rejects(testMethod(async()=>list),/TEST_METHOD_UNVERIFIED/);
 }
});
test('link with extra payment method cannot credit',async()=>{const x=await setup();x.link.paymentMethods.push({id:8,name:'ون باي'});x.setTx([x.paid]);await assert.rejects(settle(x.id,uid,null,x.s,x.api),/PROVIDER_ORDER_MISMATCH/);assert.equal(await x.s.get('sandboxWallets',uid),null);});
test('disabled webhook validates dummy event without crediting or network',async()=>{
 const raw=JSON.stringify({event:2,transactionType:'online',transactionId:123,orderReference:'TEST',updatedUtc:new Date().toISOString()});
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_WEBHOOK_SECRET:'test-secret'};
 const signature=createHmac('sha256','test-secret').update(raw).digest('base64');
 let r=await worker.fetch(new Request('https://worker.test/webhook/ezone',{method:'POST',headers:{'X-Signature':signature},body:raw}),env);
 assert.equal(r.status,200);assert.equal((await r.json()).walletCredited,false);
 r=await worker.fetch(new Request('https://worker.test/webhook/ezone',{method:'POST',body:raw}),env);assert.equal(r.status,401);
});
test('preflight denied without secret and payment endpoints remain disabled',async()=>{
 const env={SANDBOX_ENABLED:'false',PAYMENT_TEST_SECRET:'a'.repeat(64)};
 const r=await worker.fetch(new Request('https://worker.test/sandbox/preflight',{method:'POST'}),env);assert.equal(r.status,401);
 for(const path of ['create','verify','balance'])assert.equal((await worker.fetch(new Request('https://worker.test/sandbox/'+path,{method:'POST'}),env)).status,503);
});

const dummy={event:2,transactionId:12345,transactionType:'offline',orderReference:'ORDER-2025-001',amount:100.5,commission:2.5,deliveryCompany:1,updatedUtc:'2025-01-15T10:30:00Z'};
const makeSignature=raw=>createHmac('sha256','example-test-secret').update(raw).digest('base64');
test('provider offline dummy is signed diagnostic only; no outbound calls or credits',async()=>{
 const raw=JSON.stringify(dummy);
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_WEBHOOK_SECRET:'example-test-secret'};
 const originalFetch=globalThis.fetch;
 let calls=0;
 globalThis.fetch=async()=>{calls++;throw new Error('unexpected outbound call');};
 try{
  const send=(body,sig)=>worker.fetch(new Request('https://worker.test/webhook/ezone',{method:'POST',headers:{'X-Signature':sig},body}),env);
  for(let i=0;i<3;i++){
    const r=await send(raw,makeSignature(raw));assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{success:true,signatureVerified:true,diagnosticOnly:true,walletCredited:false,sandboxEnabled:false,environment:'sandbox',livePaymentsEnabled:false});
  }
  assert.equal((await send(raw+' ',makeSignature(raw))).status,401);
  assert.equal((await send(raw,createHmac('sha256','wrong').update(raw).digest('base64'))).status,401);
  for(const orderReference of ['JAYEK-SBX-'+'a'.repeat(32),'JAYEK-SBX-malformed']){
    const b=JSON.stringify({...dummy,orderReference});assert.equal((await send(b,makeSignature(b))).status,503);
  }
  for(const e of [{...dummy,event:5},{...dummy,transactionType:'cashout'},{...dummy,transactionId:0},{...dummy,updatedUtc:'invalid'}]){
    const b=JSON.stringify(e);assert.equal((await send(b,makeSignature(b))).status,400);
  }
  assert.equal(calls,0);
 }finally{globalThis.fetch=originalFetch;}
});
test('offline events remain forbidden for settlement even with valid signatures and order',async()=>{
 const raw=Buffer.from(JSON.stringify({...dummy,orderReference:'JAYEK-SBX-'+'a'.repeat(32)}));
 await assert.rejects(verifiedEvent(raw,makeSignature(raw),'example-test-secret'),/UNSUPPORTED_EVENT/);
});
test('subscription diagnostics verify each documented case without returning key or URL',async()=>{
 const url='https://jayek-payment.oohdfgf537.workers.dev/webhook/ezone';
 const secret='fake-secret-for-unit-tests';
 const row={event:2,url,isActive:true,secretKey:secret};
 const check=(status,data)=>subscriptionChecks(async()=>({status,data}),secret);
 for(const r of [row,{Event:2,Url:url,IsActive:true,SecretKey:secret}]){
   const out=await check(200,[r]);assert.equal(out.webhookSubscription,true);assert.equal(out.webhookSecretMatches,true);
   assert.equal(out.webhookSecretStatus,'matched');assert.ok(!JSON.stringify(out).includes(secret));assert.ok(!JSON.stringify(out).includes(url));
 }
 for(const [status,data,reason] of [[403,null,'http-error'],[401,null,'http-error'],[200,{},'unexpected-format'],[200,[],'paid-subscription-not-found'],[200,[row,row],'ambiguous-subscription'],[200,[{...row,isActive:false}],'subscription-not-active'],[200,[{...row,url:'https://wrong.example/'}],'callback-mismatch'],[200,[{...row,Url:'https://wrong.example/'}],'callback-mismatch']]){
   const out=await check(status,data);assert.equal(out.webhookLookupResult,reason);assert.equal(out.webhookLookupStatus,status);assert.equal(out.webhookSubscription,false);assert.equal(out.webhookSecretMatches,false);
 }
 for(const [key,reason] of [[undefined,'not-returned'],['***','not-matched-or-masked'],['wrong','not-matched-or-masked']]){
   const out=await check(200,[{...row,secretKey:key}]);assert.equal(out.webhookSubscription,true);assert.equal(out.webhookSecretMatches,false);assert.equal(out.webhookSecretStatus,reason);
 }
 const out=await subscriptionChecks(async()=>{throw new Error('fake upstream failure');},secret);
 assert.equal(out.webhookLookupResult,'unavailable');assert.equal(out.webhookLookupStatus,null);
});

test('rate counters are atomic under concurrent submissions and reset by minute/day',async()=>{
 const s=memory(),start=Date.UTC(2026,11,19);
 const r=await Promise.allSettled(Array.from({length:10},()=>consumeRate(s,uid,'create',start)));
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
 for(let m=1;m<5;m++)await consumeRate(s,uid,'create',start+m*60000);
 await assert.rejects(consumeRate(s,uid,'create',start+5*60000),/RATE_LIMITED/);
 await consumeRate(s,uid,'create',start+86400000);
 await consumeRate(s,other,'create',start);
 for(let i=0;i<6;i++)await consumeRate(s,uid,'verify',start);
 await assert.rejects(consumeRate(s,uid,'verify',start),/RATE_LIMITED/);
 assert.equal([...s.docs.keys()].every(k=>k.startsWith('sandboxRateLimits/')),true);
});
test('subscription enum serialization and empty list are diagnosed without leaking data',async()=>{
 const url='https://jayek-payment.oohdfgf537.workers.dev/webhook/ezone',secret='fake-value';
 for(const event of ['Paid','2',2]){
  const r=await subscriptionChecks(async()=>({status:200,data:[{event,url,isActive:true,secretKey:secret}]}),secret);
  assert.equal(r.webhookSubscription,true);assert.equal(r.webhookSecretMatches,true);assert.equal(r.webhookSubscriptionCount,1);
 }
 const r=await subscriptionChecks(async()=>({status:200,data:[]}),secret);
 assert.equal(r.webhookSubscriptionCount,0);assert.equal(r.webhookLookupResult,'paid-subscription-not-found');assert.equal(r.webhookSecretMatches,false);
});
test('disabled status reads pilot identity only, rejects customers, staff and wrong UID',async()=>{
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'fake',EZONE_WEBHOOK_SECRET:'fake',FIREBASE_WEB_API_KEY:'fake',SANDBOX_FIREBASE_PROJECT:'jayek-payment-sandbox-2026',SANDBOX_SERVICE_ACCOUNT_JSON:'fake',PILOT_DRIVER_UID:uid,EZONE_TEST_CUSTOMER_PHONE:'0900000000',APP_ORIGIN:'https://oohdfgf537-sys.github.io'};
 const saved=globalThis.fetch;let identity=uid,role='driver',approved=true,staff=false,disabled=false,calls=[];
 globalThis.fetch=async(url,opt)=>{
  calls.push([url,opt.method||'GET']);
  if(url.startsWith('https://identitytoolkit.googleapis.com/'))return Response.json({users:[{localId:identity,disabled}]});
  assert.match(url,/^https:\/\/firestore.googleapis.com\/v1\/projects\/tawsila-53870\/databases\/\(default\)\/documents\//);
  assert.equal(opt.method,undefined);
  assert.ok(!url.includes('walletBalance'));
  if(url.includes('/users/'))return Response.json({fields:{role:{stringValue:role},approved:{booleanValue:approved}}});
  if(url.includes('/admins/'))return Response.json({}, {status:staff?200:404});
  throw Error('Unexpected endpoint');
 };
 const req=(auth='Bearer fake.token')=>worker.fetch(new Request('https://worker.test/sandbox/status',{method:'POST',headers:{Authorization:auth,Origin:env.APP_ORIGIN}}),env);
 try{
  let r=await req();assert.equal(r.status,200);assert.deepEqual(await r.json(),{success:true,driverEligible:true,sandboxEnabled:false,walletCredited:false,environment:'sandbox',livePaymentsEnabled:false});
  approved=false;assert.equal((await req()).status,403);approved=true;role='customer';assert.equal((await req()).status,403);
  role='driver';staff=true;assert.equal((await req()).status,403);staff=false;identity=other;assert.equal((await req()).status,401);
  identity=uid;disabled=true;assert.equal((await req()).status,401);disabled=false;
  assert.equal((await req('')).status,401);
  const count=calls.length;assert.equal((await worker.fetch(new Request('https://worker.test/sandbox/create',{method:'POST',headers:{Authorization:'Bearer fake.token'},body:'{}'}),env)).status,503);assert.equal(calls.length,count);
 }finally{globalThis.fetch=saved;}
});

test('edge limits deny before upstream and activation requires binding and approved phone',async()=>{
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'fake',EZONE_WEBHOOK_SECRET:'fake',FIREBASE_WEB_API_KEY:'fake',SANDBOX_FIREBASE_PROJECT:'jayek-payment-sandbox-2026',SANDBOX_SERVICE_ACCOUNT_JSON:'fake',PILOT_DRIVER_UID:uid,EZONE_TEST_CUSTOMER_PHONE:'0900000000',APP_ORIGIN:'https://oohdfgf537-sys.github.io'};
 const req=(path='/sandbox/status')=>new Request('https://worker.test'+path,{method:'POST',headers:{Authorization:'Bearer fake-token','CF-Connecting-IP':'192.0.2.5'},body:'{}'});
 const original=globalThis.fetch;let upstream=0;
 globalThis.fetch=async()=>{upstream++;throw Error('unexpected upstream');};
 try{
  let calls=[];
  const binding={limit:async o=>{calls.push(o.key);return {success:calls.length===1};}};
  let r=await worker.fetch(req(),{...env,PAYMENT_EDGE_LIMITER:binding});
  assert.equal(r.status,429);assert.equal(upstream,0);assert.equal(calls.length,2);assert.ok(calls.every(k=>!k.includes('fake-token')&&!k.includes(uid)));
  r=await worker.fetch(req(),{...env,PAYMENT_EDGE_LIMITER:{limit:async()=>{throw Error('fake failure');}}});
  assert.equal(r.status,503);assert.equal(upstream,0);
  const enabled={...env,SANDBOX_ENABLED:'true'};
  for(const e of [enabled,{...enabled,EZONE_TEST_PHONE_APPROVED:'true'},{...enabled,PAYMENT_EDGE_LIMITER:{limit:async()=>({success:true})}}]){
   r=await worker.fetch(req('/sandbox/create'),e);assert.equal(r.status,503);assert.equal((await r.json()).error,'ACTIVATION_REQUIREMENTS_MISSING');
  }
  assert.equal(upstream,0);
 }finally{globalThis.fetch=original;}
});

test('pilot diagnostic distinguishes restricted key, rejected token, Firestore and staff without raw data',async()=>{
 const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'fake',EZONE_WEBHOOK_SECRET:'fake',FIREBASE_WEB_API_KEY:'fake',SANDBOX_FIREBASE_PROJECT:'jayek-payment-sandbox-2026',SANDBOX_SERVICE_ACCOUNT_JSON:'fake',PILOT_DRIVER_UID:uid,EZONE_TEST_CUSTOMER_PHONE:'0900000000',APP_ORIGIN:'https://oohdfgf537-sys.github.io'};
 const original=globalThis.fetch;
 let identity=()=>Response.json({users:[{localId:uid}]}),profileStatus=200,staffStatus=404;
 globalThis.fetch=async(url,opt)=>{
  if(url.startsWith('https://identitytoolkit.googleapis.com/'))return identity();
  assert.equal(opt.method,undefined);
  if(url.includes('/users/'))return Response.json({fields:{role:{stringValue:'driver'},approved:{booleanValue:true}}},{status:profileStatus});
  if(url.includes('/admins/'))return Response.json({},{status:staffStatus});
  throw Error('unexpected request');
 };
 const run=()=>worker.fetch(new Request('https://worker.test/sandbox/status',{method:'POST',headers:{Authorization:'Bearer fake.token'}}),env);
 async function expect(status,code){const r=await run(),j=await r.json();assert.equal(r.status,status);assert.equal(j.error,code);assert.equal(j.livePaymentsEnabled,false);assert.ok(!JSON.stringify(j).includes(uid));assert.ok(!JSON.stringify(j).includes('sensitive text'));}
 try{
  identity=()=>Response.json({error:{message:'sensitive text',details:[{reason:'API_KEY_HTTP_REFERRER_BLOCKED'}]}},{status:403});await expect(503,'AUTH_KEY_CONFIGURATION');
  identity=()=>Response.json({error:{message:'INVALID_ID_TOKEN'}},{status:400});await expect(401,'AUTH_TOKEN_REJECTED');
  identity=()=>Response.json({users:[{localId:other}]});await expect(401,'PILOT_UID_MISMATCH');
  identity=()=>Response.json({users:[{localId:uid}]});
  profileStatus=403;await expect(403,'DRIVER_PROFILE_READ_FAILED');profileStatus=404;await expect(403,'DRIVER_PROFILE_NOT_FOUND');profileStatus=200;
  staffStatus=403;await expect(403,'STAFF_CHECK_FAILED');staffStatus=200;await expect(403,'STAFF_ACCOUNT_PRESENT');staffStatus=404;
  assert.equal((await run()).status,200);
 }finally{globalThis.fetch=original;}
});


test('expiry comparison accepts equivalent explicit offset and exact UTC wall clock but rejects invented offset',()=>{
 const ms=Date.parse('2026-12-20T23:39:15Z');
 assert.equal(expiryCheck('2026-12-21T01:39:15+02:00',ms),'explicit-offset-match');
 assert.equal(expiryCheck('2026-12-20 23:39:15',ms),'utc-wall-clock-match');
 assert.equal(expiryCheck('2026-12-21 01:39:15',ms),'ambiguous-zone');
 assert.equal(expiryCheck('2026-12-20T21:39:15Z',ms),'mismatch');
 assert.equal(expiryCheck(null,ms),'missing');
});
test('provider creates link but detail check fails: save candidate, retry blocked server-side, recovery uses GET only',async()=>{
 const s=memory();let link,posts=0,failDetail=true;const calls=[];
 const api=async(path,b)=>{
  calls.push([path,!!b]);
  if(path==='/LookUp/paymentMethods')return [{id:103,name:'ون باي - تجريبي',isOnline:true}];
  if(b){posts++;link={id:99,orderReference:b.OrderReference,amount:b.Amount,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:[{id:103}],maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:b.ExpiresAt};return link;}
  if(path==='/payment-link/99')return failDetail?{...link,paymentMethods:null}:link;
  throw Error('unexpected route');
 };
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true),/TEST_METHOD_UNVERIFIED/);
 const id=link.orderReference,old=await s.get('sandboxOrders',id);assert.equal(old.data.status,'creating');assert.equal(old.data.providerLinkId,99);assert.equal(old.data.link,undefined);
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true),/ORDER_CONFLICT/);assert.equal(posts,1);
 const before=s.docs.size,diag=await auditOrder(id,uid,s,api,99);
 assert.equal(diag.checks.methodRestricted,false);assert.equal(diag.recoverable,false);assert.equal(diag.walletCredited,false);assert.equal(s.docs.size,before);assert.deepEqual(await s.get('sandboxOrders',id),old);
 assert.equal(JSON.stringify(diag).includes('https://dlink'),false);
 failDetail=false;
 await assert.rejects(recoverOrder(id,other,s,api,99),/ORDER_NOT_FOUND/);
 await assert.rejects(recoverOrder(id,uid,s,api,98),/PROVIDER_LINK_MISMATCH/);
 const result=await recoverOrder(id,uid,s,api,99);assert.equal(result.status,'pending');assert.equal(result.orderId,id);assert.equal(posts,1);
 assert.equal((await s.get('sandboxOrders',id)).data.status,'pending');
 assert.equal((await recoverOrder(id,uid,s,api,99)).orderId,id);
 assert.equal(await s.get('sandboxWallets',uid),null);
});
test('legacy creating without candidate: list exact order reference; expired or ambiguous/mismatched detail never opens link',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'b'.repeat(32),now=Date.now(),o={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt:now,expiresAt:now+3600000};
 await s.commit([s.write('sandboxOrders',id,o,null)]);
 let rows=[{id:89,orderReference:id}],detail={id:89,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:[{id:103,name:'ون باي - تجريبي'}],maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(o.expiresAt).toISOString()};
 const api=async(path,b)=>{assert.equal(b,undefined);if(path.includes('/list?'))return {items:rows,hasNext:false,pageNumber:1};if(path==='/LookUp/paymentMethods')return [{id:103,name:'ون باي - تجريبي',isOnline:true}];if(path==='/payment-link/89')return detail;throw Error('unexpected');};
 const before=await s.get('sandboxOrders',id);
 assert.equal((await auditOrder(id,uid,s,api,undefined,o.expiresAt+1)).recoverable,false);
 assert.deepEqual(await recoverOrder(id,uid,s,api,undefined,o.expiresAt+1),{status:'expired',orderId:id});
 for(const change of [{amount:31},{currency:'USD'},{orderReference:'other'},{paymentMethods:[{id:103},{id:104}]},{paymentMethods:[{id:103,name:'ون باي'}]},{maxUsageCount:'2'},{currentUsageCount:1},{expiresAt:'2026-01-01 00:00:00'},{isEnabled:false}]){
  const old=detail;detail={...old,...change};await assert.rejects(recoverOrder(id,uid,s,api),/RECOVERY_LINK_UNVERIFIED/);detail=old;
 }
 rows.push({id:90,orderReference:id});await assert.rejects(auditOrder(id,uid,s,api),/PROVIDER_LINK_NOT_UNIQUE/);
 assert.deepEqual(await s.get('sandboxOrders',id),before);assert.equal(await s.get('sandboxWallets',uid),null);
});

test('five-method detail: safe diagnosis of catalog and selection flags does not authorize recovery',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'d'.repeat(32),now=Date.now();
 const order={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt:now,expiresAt:now+3600000,providerLinkId:27018};
 await s.commit([s.write('sandboxOrders',id,order,null)]);
 const catalog=[103,1,2,3,4].map(id=>({id,name:id===103?'ون باي - تجريبي':'mock-'+id,isOnline:true}));
 const rows=catalog.map((r,i)=>({...r,isSelected:i===0,IsEnabled:i===0,available:i===0?'private-value':false,unexpectedSecret:'private-value'}));
 const detail={id:27018,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:rows,
  includedPaymentMethods:[103],ExcludedPaymentMethods:[1,2,3,4],maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(order.expiresAt).toISOString()};
 const calls=[];
 const api=async(path,body)=>{assert.equal(body,undefined);calls.push(path);if(path==='/LookUp/paymentMethods')return catalog;if(path==='/payment-link/27018')return detail;throw Error('unexpected route');};
 const before=structuredClone(s.docs);
 const audit=await auditOrder(id,uid,s,api,undefined,now);
 const d=audit.checks.methodDiagnostics;
 assert.equal(audit.checks.methodRestricted,false);assert.equal(audit.recoverable,false);
 assert.equal(d.result,'multiple-methods-unverified');assert.equal(d.detailMatchesMerchantCatalog,true);
 assert.equal(d.expectedIdCount,1);assert.equal(d.expectedMethodId,103);assert.equal(d.selectionFlagsAuthoritative,false);
 assert.deepEqual(d.entries[0],{id:103,expectedId:true,expectedName:true,inMerchantCatalog:true,flags:{IsEnabled:true,isSelected:true,available:'non-boolean',isOnline:true}});
 assert.equal(d.entries[1].flags.isSelected,false);assert.equal(d.declaredLists.includedPaymentMethods.onlyExpected,true);
 assert.equal(d.declaredLists.ExcludedPaymentMethods.containsExpected,false);
 for(const value of ['private-value','unexpectedSecret','https://dlink','mock-1',uid])assert.ok(!JSON.stringify(audit).includes(value));
 await assert.rejects(recoverOrder(id,uid,s,api,undefined,now),/RECOVERY_LINK_UNVERIFIED/);
 await assert.rejects(auditOrder(id,other,s,api),/ORDER_NOT_FOUND/);
 assert.deepEqual(s.docs,before);
 assert.ok(calls.every(p=>['/payment-link/27018','/LookUp/paymentMethods'].includes(p)));
 // A duplicate ID cannot be reported as a complete catalog match.
 detail.paymentMethods=[rows[0],rows[0]];
 const duplicate=await auditOrder(id,uid,s,api,undefined,now);
 assert.equal(duplicate.checks.methodDiagnostics.result,'invalid-or-duplicate-method-ids');
 assert.equal(duplicate.checks.methodDiagnostics.detailMatchesMerchantCatalog,false);
 assert.equal(duplicate.recoverable,false);
 detail.paymentMethods=Array(101).fill(rows[0]);
 const oversized=await auditOrder(id,uid,s,api,undefined,now);
 assert.equal(oversized.checks.methodDiagnostics.result,'oversized-method-list');
 assert.deepEqual(oversized.checks.methodDiagnostics.entries,[]);
 assert.equal(oversized.recoverable,false);
});

test('multiple detail methods block settlement even if transaction is valid and flags appear selected',async()=>{
 const x=await setup();x.setTx([x.paid]);
 x.link.paymentMethods=[{id:7,name:'ون باي - تجريبي',isSelected:true},{id:8,isSelected:false}];
 x.link.includedPaymentMethods=[7];
 await assert.rejects(settle(x.id,uid,null,x.s,x.api),/PROVIDER_ORDER_MISMATCH/);
 assert.equal(await x.s.get('sandboxWallets',uid),null);
 assert.equal((await x.s.get('sandboxOrders',x.id)).data.status,'pending');
});

test('observed isIncluded schema: explicit confirmation required, exact catalog and booleans, then recover existing order only',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'e'.repeat(32),now=Date.now();
 const order={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt:now,expiresAt:now+3600000,providerLinkId:27018};
 await s.commit([s.write('sandboxOrders',id,order,null)]);
 const catalog=[144,141,140,104,103].map(id=>({id,name:id===103?'ون باي - تجريبي':'mock-'+id,isOnline:true}));
 const rows=catalog.map(r=>({...r,isIncluded:r.id===103}));
 const detail={id:27018,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:rows,maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(order.expiresAt).toISOString()};
 const api=async(path,body)=>{assert.equal(body,undefined);if(path==='/LookUp/paymentMethods')return catalog;if(path==='/payment-link/27018')return detail;if(path.includes('/transactions'))return {items:[{id:9443,paymentType:'Online',paymentMethodName:'ون باي - تجريبي',amount:30,currency:'LYD',paidAt:new Date(now).toISOString()}],totalItems:1,hasNext:false};throw Error('unexpected route');};
 const before=structuredClone(s.docs);
 const audit=await auditOrder(id,uid,s,api,undefined,now);
 assert.equal(audit.checks.methodDiagnostics.includedFlagsMatch,true);
 assert.equal(audit.checks.methodDiagnostics.selectionFlagsAuthoritative,false);
 assert.equal(audit.recoverable,false);
 await assert.rejects(recoverOrder(id,uid,s,api,undefined,now),/RECOVERY_LINK_UNVERIFIED/);
 for(const invalid of [
  rows.map((r,i)=>i===0?{...r,isIncluded:true}:r),
  rows.map((r,i)=>i===0?{...r,isIncluded:'false'}:r),
  rows.map((r,i)=>i===0?{...r,isIncluded:undefined}:r),
  rows.map((r,i)=>i===0?{...r,IsIncluded:true}:r),
  rows.map((r,i)=>i===0?{...r,id:999}:r),
  rows.map((r,i)=>i===0?{...r,name:'unknown'}:r),
  rows.map((r,i)=>i===0?{...r,isOnline:false}:r),
  rows.map((r,i)=>i===4?{...r,isIncluded:false}:r),
  [rows[0],...rows.slice(0,4)],
  rows.slice(1)
 ]){
  detail.paymentMethods=invalid;
  assert.equal((await auditOrder(id,uid,s,api,undefined,now,true)).recoverable,false);
  await assert.rejects(recoverOrder(id,uid,s,api,undefined,now,true),/RECOVERY_LINK_UNVERIFIED/);
 }
 assert.deepEqual(s.docs,before);
 detail.paymentMethods=rows;
 const confirmed=await auditOrder(id,uid,s,api,undefined,now,true);
 assert.equal(confirmed.checks.methodDiagnostics.result,'included-only-expected-method');
 assert.equal(confirmed.recoverable,true);
 const recovery=await recoverOrder(id,uid,s,api,undefined,now,true);
 assert.equal(recovery.orderId,id);assert.equal(recovery.status,'pending');
 assert.equal(await s.get('sandboxWallets',uid),null);
 await assert.rejects(settle(id,uid,null,s,api),/PROVIDER_ORDER_MISMATCH/);
 const pair=await Promise.all([settle(id,uid,null,s,api,true),settle(id,null,9443,s,api,true)]);
 assert.equal(pair.filter(x=>x.duplicate===false).length,1);
 assert.equal((await s.get('sandboxWallets',uid)).data.balanceMinor,3000);
});

test('single method with explicitly excluded or non-online flag cannot settle',async()=>{
 const x=await setup();x.setTx([x.paid]);
 for(const flag of [{isIncluded:false},{isIncluded:'true'},{isOnline:false},{IsIncluded:false}]){
  x.link.paymentMethods=[{id:7,name:'ون باي - تجريبي',...flag}];
  await assert.rejects(settle(x.id,uid,null,x.s,x.api,true),/PROVIDER_ORDER_MISMATCH/);
 }
 assert.equal(await x.s.get('sandboxWallets',uid),null);
});

test('expired order transaction audit is read-only and distinguishes zero, paid, mismatch, pagination and changing snapshot',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'f'.repeat(32),now=Date.now(),createdAt=now-7200000;
 const order={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt,expiresAt:createdAt+3600000,providerLinkId:27018};
 await s.commit([s.write('sandboxOrders',id,order,null)]);
 const catalog=[144,141,140,104,103].map(id=>({id,name:id===103?'ون باي - تجريبي':'mock-'+id,isOnline:true}));
 const detail={id:27018,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:catalog.map(r=>({...r,isIncluded:r.id===103})),maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(order.expiresAt).toISOString()};
 const tx={id:9443,paymentType:'Online',paymentMethodName:'ون باي - تجريبي',amount:30,currency:'LYD',paidAt:new Date(createdAt+1000).toISOString(),customerName:'private-name',customerPhoneNumber:'private-phone'};
 const makePage=(items,total=items.length)=>({items,totalItems:total,pageNumber:1,pageSize:10,totalPages:Math.ceil(total/10),hasNext:total>10,hasPrevious:false});
 let page=makePage([]),secondDetail=null,detailReads=0,transactionReads=0,upstreamUnavailable=false;
 const api=async(path,body)=>{assert.equal(body,undefined);if(path==='/LookUp/paymentMethods')return catalog;
   if(path==='/payment-link/27018'){detailReads++;return secondDetail&&detailReads===2?secondDetail:detail;}
   if(path==='/payment-link/27018/transactions?PageNumber=1&PageSize=10'){transactionReads++;if(upstreamUnavailable)throw Error('PROVIDER_UNAVAILABLE');return page;}
   throw Error('unexpected route');};
 const before=structuredClone(s.docs);
 const run=async()=>{detailReads=0;const d=await auditExpiredOrder(id,uid,s,api,27018,now);
  assert.equal(d.newOrderAuthorized,false);assert.equal(d.manualReviewRequired,true);assert.equal(d.walletCredited,false);
  assert.equal(d.recoverable,false);assert.equal(d.sandboxEnabled,false);assert.equal(d.methodRestricted,false);
  assert.deepEqual(s.docs,before);for(const v of ['private-name','private-phone','https://dlink',uid])assert.ok(!JSON.stringify(d).includes(v));return d.transactionAudit;};
 assert.equal((await run()).result,'no-successful-transactions-observed');
 page=makePage([tx]);assert.equal((await run()).result,'matching-successful-transaction-review-required');
 page=makePage([{...tx,amount:31}]);assert.equal((await run()).result,'transaction-mismatch');
 page=makePage([tx,{...tx,id:9444}]);assert.equal((await run()).result,'multiple-successful-transactions');
 page=makePage(Array.from({length:10},(_,i)=>({...tx,id:i+1})),11);assert.equal((await run()).result,'multiple-successful-transactions');
 page={...makePage([]),hasNext:true};assert.equal((await run()).result,'pagination-unverified');
 page={items:[],totalItems:0};assert.equal((await run()).result,'pagination-unverified');
 page=makePage([]);secondDetail={...detail,currentUsageCount:1,totalAmountPaid:30};assert.equal((await run()).result,'snapshot-changed');secondDetail=null;
 detail.currentUsageCount=1;detail.totalAmountPaid=30;assert.equal((await run()).result,'payment-state-inconsistent');
 detail.currentUsageCount=0;detail.totalAmountPaid=0;
 const reads=transactionReads;
 await assert.rejects(auditExpiredOrder(id,other,s,api,27018,now),/ORDER_NOT_FOUND/);
 await assert.rejects(auditExpiredOrder(id,uid,s,api,27019,now),/PROVIDER_LINK_MISMATCH/);
 await assert.rejects(auditExpiredOrder(id,uid,s,api,27018,createdAt+1000),/ORDER_NOT_EXPIRED/);
 assert.equal(transactionReads,reads);
 upstreamUnavailable=true;await assert.rejects(auditExpiredOrder(id,uid,s,api,27018,now),/PROVIDER_UNAVAILABLE/);
 assert.deepEqual(s.docs,before);
});

test('expired archival requires exact approval, zero paid evidence and the original pilot lock; never unlocks or credits',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'9'.repeat(32),now=Date.now(),createdAt=now-7200000;
 const order={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt,expiresAt:createdAt+3600000,providerLinkId:27018};
 const lockId='pilot-'+uid,lockData={uid,orderId:id};
 await s.commit([s.write('sandboxOrders',id,order,null),s.write('sandboxOrders',lockId,lockData,null)]);
 const catalog=[{id:103,name:'ون باي - تجريبي',isOnline:true}];
 const detail={id:27018,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:catalog,maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(order.expiresAt).toISOString()};
 let paid=[],reads=0;
 const api=async(path,body)=>{assert.equal(body,undefined);reads++;if(path==='/LookUp/paymentMethods')return catalog;
 if(path==='/payment-link/27018')return detail;
 if(path.includes('/transactions?'))return {items:paid,totalItems:paid.length,pageNumber:1,pageSize:10,totalPages:Math.ceil(paid.length/10),hasNext:false,hasPrevious:false};
 throw Error('unexpected route');};
 const before=structuredClone(s.docs);
 await assert.rejects(archiveExpiredOrder(id,uid,s,api,27018,'',now),/ARCHIVE_APPROVAL_REQUIRED/);
 assert.equal(reads,0);
 await assert.rejects(archiveExpiredOrder(id,other,s,api,27018,id,now),/ORDER_NOT_FOUND/);
 paid=[{id:9443,amount:30,currency:'LYD',paymentMethodName:'ون باي - تجريبي',paymentType:'Online',paidAt:new Date(createdAt+1000).toISOString()}];
 await assert.rejects(archiveExpiredOrder(id,uid,s,api,27018,id,now),/ARCHIVE_RECONCILIATION_REQUIRED/);
 assert.deepEqual(s.docs,before);
 paid=[];
 const lockKey='sandboxOrders/'+lockId,savedLock=s.docs.get(lockKey);
 s.docs.delete(lockKey);
 await assert.rejects(archiveExpiredOrder(id,uid,s,api,27018,id,now),/PILOT_LOCK_MISMATCH/);
 s.docs.set(lockKey,savedLock);
 // Two concurrent operator submissions cannot perform two archival commits.
 const pair=await Promise.allSettled([archiveExpiredOrder(id,uid,s,api,27018,id,now),archiveExpiredOrder(id,uid,s,api,27018,id,now)]);
 assert.equal(pair.filter(x=>x.status==='fulfilled'&&x.value.duplicate===false).length,1);
 const after=await s.get('sandboxOrders',id);
 assert.equal(after.data.status,'expired-archived');assert.equal(after.data.archivedProviderLinkId,27018);
 assert.deepEqual((await s.get('sandboxOrders',lockId)).data,lockData);
 assert.equal((await archiveExpiredOrder(id,uid,s,api,27018,id,now)).duplicate,true);
 assert.deepEqual(await s.get('sandboxOrders',id),after);
 assert.equal((await recoverOrder(id,uid,s,api,27018,now)).status,'expired');
 await assert.rejects(settle(id,uid,null,s,api),/INVALID_ORDER_STATE/);
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true),/ORDER_CONFLICT/);
 assert.equal(await s.get('sandboxWallets',uid),null);assert.equal(await s.get('sandboxReceipts','9443'),null);
});

test('archived pilot rollover requires approved old order, exactly 30 LYD and a fresh zero-paid audit; concurrency creates one mock link',async()=>{
 const s=memory(),id='JAYEK-SBX-'+'8'.repeat(32),now=Date.now(),createdAt=now-7200000;
 const old={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'expired-archived',createdAt,expiresAt:createdAt+3600000,providerLinkId:27018,archivedProviderLinkId:27018,archivedAt:now};
 const lock='pilot-'+uid;
 await s.commit([s.write('sandboxOrders',id,old,null),s.write('sandboxOrders',lock,{uid,orderId:id},null)]);
 const catalog=[103,144,141,140,104].map(id=>({id,name:id===103?'ون باي - تجريبي':'mock-'+id,isOnline:true}));
 const methods=catalog.map(r=>({...r,isIncluded:r.id===103}));
 const historical={id:27018,orderReference:id,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/old',paymentMethods:methods,maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:new Date(old.expiresAt).toISOString()};
 let paid=[],newLink=null,posts=0;
 const api=async(path,body)=>{
  if(path==='/LookUp/paymentMethods'){assert.equal(body,undefined);return catalog;}
  if(path==='/payment-link/27018'){assert.equal(body,undefined);return historical;}
  if(path.includes('/27018/transactions?')){assert.equal(body,undefined);return {items:paid,totalItems:paid.length,pageNumber:1,pageSize:10,totalPages:Math.ceil(paid.length/10),hasNext:false,hasPrevious:false};}
  if(path==='/payment-link/new'){posts++;assert.equal(body.Amount,30);assert.deepEqual(body.IncludedPaymentMethods,[103]);assert.equal(body.MaxUsageCount,1);
    newLink={id:27019,orderReference:body.OrderReference,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mocknew',paymentMethods:methods,maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:body.ExpiresAt};return newLink;}
  if(path==='/payment-link/27019')return newLink;
  if(path.includes('/27019/transactions?'))return {items:[{id:9876,amount:30,currency:'LYD',paymentMethodName:'ون باي - تجريبي',paymentType:'Online',paidAt:new Date().toISOString()}],totalItems:1,hasNext:false};
  throw Error('unexpected route');
 };
 const before=structuredClone(s.docs);
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true,false,id),/ROLLOVER_APPROVAL_REQUIRED/);
 await assert.rejects(createOrder(uid,5000,s,api,'0900000000',true,true,id),/ROLLOVER_APPROVAL_REQUIRED/);
 paid=[{id:9450,amount:30,currency:'LYD',paymentMethodName:'ون باي - تجريبي',paymentType:'Online',paidAt:new Date(createdAt+1000).toISOString()}];
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true,true,id),/ROLLOVER_RECONCILIATION_REQUIRED/);
 assert.equal(posts,0);assert.deepEqual(s.docs,before);paid=[];
 const pair=await Promise.allSettled([createOrder(uid,3000,s,api,'0900000000',true,true,id),createOrder(uid,3000,s,api,'0900000000',true,true,id)]);
 assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);assert.equal(posts,1);
 const next=pair.find(x=>x.status==='fulfilled').value.orderId;
 assert.deepEqual((await s.get('sandboxOrders',id)).data,old);
 assert.deepEqual((await s.get('sandboxOrders',lock)).data,{uid,orderId:next,previousOrderId:id});
 await assert.rejects(createOrder(uid,3000,s,api,'0900000000',true,true,id),/ROLLOVER_ORDER_NOT_ARCHIVED/);
 assert.equal(posts,1);assert.equal(await s.get('sandboxWallets',uid),null);
 const credit=await Promise.all([settle(next,uid,null,s,api,true),settle(next,null,9876,s,api,true)]);
 assert.equal(credit.filter(x=>!x.duplicate).length,1);
 assert.equal((await s.get('sandboxWallets',uid)).data.balanceMinor,3000);
});

test('independent proof uses separate lock and receipt, one mock provider POST, no driver wallet or old order changes',async()=>{
 const s=memory(),old='JAYEK-SBX-'+'7'.repeat(32);
 await s.commit([s.write('sandboxOrders',old,{uid,status:'creating'},null),s.write('sandboxOrders','pilot-'+uid,{uid,orderId:old},null)]);
 const oldState=structuredClone(s.docs);
 const catalog=[103,144,141,140,104].map(id=>({id,name:id===103?'ون باي - تجريبي':'mock-'+id,isOnline:true}));
 let link=null,paid=[],posts=0;
 const api=async(path,body)=>{
  if(path==='/LookUp/paymentMethods')return catalog;
  if(path==='/payment-link/new'){posts++;assert.equal(body.Amount,30);assert.deepEqual(body.IncludedPaymentMethods,[103]);assert.match(body.OrderReference,/^JAYEK-PROOF-/);
    link={id:999,orderReference:body.OrderReference,link:'https://dlink.ezonepay.ly/mock',amount:30,currency:'LYD',paymentMethods:catalog.map(r=>({...r,isIncluded:r.id===103})),maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:body.ExpiresAt};return link;}
  if(path==='/payment-link/999')return link;
  if(path.includes('/999/transactions?'))return {items:paid,totalItems:paid.length,hasNext:false};
  throw Error('unexpected route');
 };
 const pair=await Promise.allSettled([createProof(uid,s,api,'0900000000'),createProof(uid,s,api,'0900000000')]);
 assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);assert.equal(posts,1);
 const proof=pair.find(x=>x.status==='fulfilled').value,id=proof.proofOrderId;
 assert.equal(proof.providerConfirmationRecorded,false);assert.equal(proof.walletCredited,false);
 assert.equal((await verifyProof(id,uid,s,api,'0900000000')).status,'pending');
 await assert.rejects(settle(id,uid,null,s,api,true),/INVALID_ORDER/);
 const t={id:444,amount:30,currency:'LYD',paymentMethodName:'ون باي - تجريبي',paymentType:'Online',paidAt:new Date().toISOString(),customerPhoneNumber:'0900000000'};
 paid=[{...t,amount:31}];await assert.rejects(verifyProof(id,uid,s,api,'0900000000'),/TRANSACTION_MISMATCH/);
 paid=[{...t,customerPhoneNumber:'0911111111'}];await assert.rejects(verifyProof(id,uid,s,api,'0900000000'),/TRANSACTION_MISMATCH/);
 paid=[t];const results=await Promise.all([verifyProof(id,uid,s,api,'0900000000'),verifyProof(id,uid,s,api,'0900000000')]);
 assert.equal(results.filter(x=>x.duplicate===false).length,1);
 assert.equal((await verifyProof(id,uid,s,api,'0900000000')).duplicate,true);
 assert.equal((await s.get('sandboxProofReceipts','444')).data.amountMinor,3000);
 assert.equal(await s.get('sandboxWallets',uid),null);assert.equal(await s.get('sandboxReceipts','444'),null);
 const afterProof=structuredClone(s.docs);
 const projected=await Promise.all([proofWallet(uid,s),proofWallet(uid,s)]);
 assert.ok(projected.every(x=>x.balanceMinor===3000&&x.verifiedCount===1&&x.readOnly===true&&x.walletCredited===false));
 assert.equal((await proofWallet(other,s)).balanceMinor,0);assert.deepEqual(s.docs,afterProof);
 const receiptKey='sandboxProofReceipts/444',originalReceipt=s.docs.get(receiptKey);
 s.docs.delete(receiptKey);await assert.rejects(proofWallet(uid,s),/PROOF_RECEIPT_MISMATCH/);s.docs.set(receiptKey,originalReceipt);

 for(const [k,v] of oldState)assert.deepEqual(s.docs.get(k),v);
});
