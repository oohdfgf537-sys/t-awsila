import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker,{createOrder,settle,verifiedEvent,storeFor,testMethod} from './worker.mjs';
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
    if(b){assert.equal(b.MaxUsageCount,1);assert.deepEqual(b.IncludedPaymentMethods,[7]);assert.equal(b.Currency,'LYD');assert.equal(b.IsUniqueOrderReference,true);order=b;link={id:26976,orderReference:b.OrderReference,amount:b.Amount,currency:'LYD',paymentMethods:[{id:7,name:'ون باي - تجريبي'}],link:'https://dlink.ezonepay.ly/abc'};return link;}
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
