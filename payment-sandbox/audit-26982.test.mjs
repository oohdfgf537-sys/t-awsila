// Read-only audit tests; all outbound requests are intercepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{comparablePhone} from './worker.mjs';
test('phone comparison accepts trunk-zero, national and international formats only',()=>{
  for(const value of ['0900000000','900000000','+218900000000'])assert.equal(comparablePhone(value),'900000000');
  for(const value of [null,900000000,'090000000','+2180900000000','0900000000 ','09123456789'])assert.equal(comparablePhone(value),null);
});
test('historical link audit is fixed, read-only, private, and cannot approve phone or credit',async()=>{
  const secret='synthetic-test-secret-'.repeat(2);
  const env={SANDBOX_ENABLED:'false',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'fake',EZONE_WEBHOOK_SECRET:'fake',FIREBASE_WEB_API_KEY:'fake',SANDBOX_FIREBASE_PROJECT:'jayek-payment-sandbox-2026',SANDBOX_SERVICE_ACCOUNT_JSON:'fake',PILOT_DRIVER_UID:'ferrari-phone-'+'a'.repeat(64),EZONE_TEST_CUSTOMER_PHONE:'0900000000',APP_ORIGIN:'https://oohdfgf537-sys.github.io',EZONE_TEST_PHONE_APPROVED:'false',PAYMENT_TEST_SECRET:secret,PAYMENT_EDGE_LIMITER:{limit:async()=>({success:true})}};
  const method={id:103,name:'ون باي - تجريبي',isOnline:true};
  const link={id:26982,amount:30,currency:'LYD',paymentMethods:[method],link:'private-checkout'};
  const paid={id:987,paymentType:'Online',amount:30,currency:'LYD',paymentMethodName:method.name,customerPhoneNumber:'900000000',customerName:'Private Customer',paidAt:new Date().toISOString()};
  let currentLink=link,items=[paid],hasNext=false,calls=[],unexpected=[],linkStatus=200,transactionsStatus=200,controlLinkStatus=200,controlItems=[paid];
  const original=globalThis.fetch;
  globalThis.fetch=async(url,opt)=>{
    calls.push(url);
    try{
      assert.equal(opt.method,'GET');
      assert.equal(new URL(url).origin,'https://test.ezonepay.ly');
      if(url.endsWith('/LookUp/paymentMethods'))return Response.json([method]);
      if(url.endsWith('/payment-link/26976'))return Response.json(controlLinkStatus===200?{...link,id:26976}:{private:'provider secret body'},{status:controlLinkStatus});
      if(url.endsWith('/payment-link/26976/transactions?PageNumber=1&PageSize=10'))return Response.json({items:controlItems,totalItems:controlItems.length,hasNext:false});
      if(url.endsWith('/payment-link/26982'))return Response.json(linkStatus===200?currentLink:{private:'provider secret body'},{status:linkStatus});
      if(url.endsWith('/payment-link/26982/transactions?PageNumber=1&PageSize=10'))return Response.json(transactionsStatus===200?{items,totalItems:items.length,hasNext}:{private:'provider secret body'},{status:transactionsStatus});
      throw Error('unexpected endpoint');
    }catch(e){unexpected.push(e);throw e;}
  };
  async function run(e=env,k=secret){
    const r=await worker.fetch(new Request('https://worker.test/sandbox/audit-26982',{method:'POST',headers:{'X-Test-Secret':k,'CF-Connecting-IP':'192.0.2.4'},body:'{"linkId":123}'}),e);
    return {http:r.status,...await r.json()};
  }
  try{
    assert.equal((await run(env,'wrong')).http,401);
    assert.equal((await run({...env,SANDBOX_ENABLED:'true'})).http,503);
    assert.equal((await run({...env,PAYMENT_EDGE_LIMITER:null})).http,503);
    assert.equal(calls.length,0);
    const r=await run();assert.equal(r.success,true);assert.equal(r.paymentVerified,true);assert.equal(r.paymentLinkId,26982);assert.equal(r.phoneMatches,true);assert.equal(r.testPhoneApprovalRecorded,false);assert.equal(r.walletCreditEligible,false);assert.equal(r.walletCredited,false);assert.equal(r.sandboxEnabled,false);assert.equal(r.livePaymentsEnabled,false);
    for(const secretValue of [secret,paid.customerPhoneNumber,paid.customerName,link.link])assert.ok(!JSON.stringify(r).includes(secretValue));
    for(const invalid of [{...paid,amount:31},{...paid,currency:'USD'},{...paid,paymentType:'offline'},{...paid,paymentMethodName:'ون باي'}]){items=[invalid];assert.equal((await run()).paymentVerified,false);}
    items=[paid,paid];assert.equal((await run()).onePaid,false);
    items=[paid];hasNext=true;assert.equal((await run()).paymentVerified,false);hasNext=false;
    items=[{...paid,customerPhoneNumber:'910000000'}];assert.equal((await run()).phoneMatches,false);
    items=[{...paid,customerPhoneNumber:null}];assert.equal((await run()).phoneAvailable,false);
    items=[paid];currentLink={...link,paymentMethods:[method,{id:1,name:'ون باي'}]};assert.equal((await run()).methodRestricted,false);
    currentLink={...link,id:123};assert.equal((await run()).paymentVerified,false);
    linkStatus=404;transactionsStatus=403;
    const denied=await run();assert.equal(denied.http,200);assert.equal(denied.success,false);
    assert.equal(denied.providerChecks.linkStatus,404);assert.equal(denied.providerChecks.transactionsStatus,403);assert.equal(denied.providerChecks.methodsStatus,200);
    assert.equal(denied.comparisonResult,'manual-detail-not-found-control-readable');
    assert.equal(denied.manual.returnedItems,null);assert.equal(denied.control.returnedItems,1);assert.equal(denied.control.transactionMatchesExpected,true);
    transactionsStatus=200;items=[];
    const empty=await run();assert.equal(empty.manual.returnedItems,0);assert.equal(empty.manual.paginationValid,true);assert.equal(empty.manual.onePaid,false);
    controlLinkStatus=404;const both=await run();assert.equal(both.comparisonResult,'both-details-not-found');assert.equal(both.success,false);
    items=[paid];const partial=await run();assert.equal(partial.manual.transactionMatchesExpected,true);assert.equal(partial.paymentVerified,false);
    assert.equal(denied.walletCredited,false);assert.ok(!JSON.stringify(denied).includes('provider secret body'));
    assert.deepEqual(unexpected,[]);
  }finally{globalThis.fetch=original;}
});
