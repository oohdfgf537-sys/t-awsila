// Full Worker route integration test. ALL external calls are intercepted.
// Generated credentials and synthetic data never leave this process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHmac} from 'node:crypto';
import worker from './worker.mjs';

test('30 LYD pilot: disabled safety, approved gates, signed payment, atomic credit and replay',async()=>{
  const uid='ferrari-phone-'+'c'.repeat(64),project='jayek-payment-sandbox-2026';
  const key=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}}).privateKey;
  const secret='mock-webhook-secret',testSecret='mock-preflight-secret-'.repeat(2);
  const enabled={SANDBOX_ENABLED:'true',SANDBOX_NEW_PILOT_APPROVED:'true',EZONE_BASE_URL:'https://test.ezonepay.ly',EZONE_API_KEY:'mock-provider-key',EZONE_WEBHOOK_SECRET:secret,
    PAYMENT_TEST_SECRET:testSecret,FIREBASE_WEB_API_KEY:'mock-firebase-key',SANDBOX_FIREBASE_PROJECT:project,
    SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:project,client_email:'mock@'+project+'.iam.gserviceaccount.com',private_key:key}),
    PILOT_DRIVER_UID:uid,EZONE_TEST_CUSTOMER_PHONE:'0900000000',EZONE_TEST_PHONE_APPROVED:'true',APP_ORIGIN:'https://oohdfgf537-sys.github.io',
    PAYMENT_EDGE_LIMITER:{limit:async()=>({success:true})}};
  const disabled={...enabled,SANDBOX_ENABLED:'false',EZONE_TEST_PHONE_APPROVED:'false'};
  const docs=new Map(),calls=[],unexpected=[];let version=0,link=null,paid=[],newLinks=0,creditCommits=0;
  const prodRoot='/v1/projects/tawsila-53870/databases/(default)/documents/';
  const sandboxRoot='/v1/projects/'+project+'/databases/(default)/documents';
  const ref=(collection,id)=>'projects/'+project+'/databases/(default)/documents/'+collection+'/'+id;
  const original=globalThis.fetch;
  globalThis.fetch=async(url,opt={})=>{
    const u=new URL(url),method=opt.method||'GET';calls.push([u.origin,u.pathname,method]);
    try{
      if(u.origin==='https://identitytoolkit.googleapis.com'&&u.pathname==='/v1/accounts:lookup'){
        assert.equal(method,'POST');assert.equal(JSON.parse(opt.body).idToken,'synthetic.id.token');
        return Response.json({users:[{localId:uid}]});
      }
      if(u.origin==='https://oauth2.googleapis.com'&&u.pathname==='/token'){
        assert.equal(method,'POST');return Response.json({access_token:'mock-sandbox-oauth'});
      }
      if(u.origin==='https://firestore.googleapis.com'){
        if(u.pathname.startsWith(prodRoot)){
          assert.equal(method,'GET');assert.equal(opt.headers.Authorization,'Bearer synthetic.id.token');
          if(u.pathname===prodRoot+'users/'+uid)return Response.json({fields:{role:{stringValue:'driver'},approved:{booleanValue:true}}});
          if(u.pathname===prodRoot+'admins/'+uid)return Response.json({}, {status:404});
          throw Error('Unexpected production read');
        }
        assert.ok(u.pathname.startsWith(sandboxRoot));assert.equal(opt.headers.Authorization,'Bearer mock-sandbox-oauth');
        if(u.pathname===sandboxRoot+':commit'){
          assert.equal(method,'POST');
          const writes=JSON.parse(opt.body).writes;
          for(const w of writes)assert.match(w.update.name,new RegExp('^projects/'+project+'/databases/\\(default\\)/documents/sandbox(Orders|Wallets|Receipts|RateLimits)/'));
          if(writes.some(w=>{const d=docs.get(w.update.name),p=w.currentDocument;return p.exists===false?!!d:d?.updateTime!==p.updateTime;}))return Response.json({}, {status:409});
          for(const w of writes)docs.set(w.update.name,{fields:w.update.fields,updateTime:'version-'+(++version)});
          if(writes.some(w=>w.update.name.includes('/sandboxReceipts/')))creditCommits++;
          return Response.json({});
        }
        assert.equal(method,'GET');const d=docs.get(u.pathname.slice(4));
        return d?Response.json(d):Response.json({}, {status:404});
      }
      assert.equal(u.origin,'https://test.ezonepay.ly');assert.equal(opt.headers['X-API-Key'],'mock-provider-key');
      if(u.pathname==='/Webhook/subscriptions')return Response.json([{event:'Paid',isActive:true,url:'https://jayek-payment.oohdfgf537.workers.dev/webhook/ezone',secretKey:secret}]);
      if(u.pathname==='/LookUp/paymentMethods')return Response.json([{id:103,name:'ون باي - تجريبي',isOnline:true},{id:1,name:'ون باي',isOnline:true}]);
      if(u.pathname==='/payment-link/new'){
        assert.equal(method,'POST');const b=JSON.parse(opt.body);
        assert.equal(b.Amount,30);assert.equal(b.Currency,'LYD');assert.deepEqual(b.IncludedPaymentMethods,[103]);assert.equal(b.MaxUsageCount,1);assert.equal(b.Customer.PhoneNumber,'0900000000');
        newLinks++;link={id:10,orderReference:b.OrderReference,amount:30,currency:'LYD',link:'https://dlink.ezonepay.ly/mock',paymentMethods:[{id:103,name:'ون باي - تجريبي'}],maxUsageCount:'1',currentUsageCount:0,totalAmountPaid:0,isEnabled:true,expiresAt:b.ExpiresAt};return Response.json(link);
      }
      if(u.pathname==='/payment-link/10')return Response.json(link);
      if(u.pathname==='/payment-link/10/transactions')return Response.json({items:paid,totalItems:paid.length,hasNext:false,hasPrevious:false,pageNumber:1,pageSize:10,totalPages:Math.ceil(paid.length/10)});
      throw Error('Unexpected provider route');
    }catch(err){unexpected.push(err);throw err;}
  };
  async function run(path,body={},env=enabled,extra={}){
    const r=await worker.fetch(new Request('https://worker.test'+path,{method:'POST',headers:{Authorization:'Bearer synthetic.id.token','CF-Connecting-IP':'192.0.2.5',...extra},body:typeof body==='string'?body:JSON.stringify(body)}),env);
    const j=await r.json();assert.equal(j.livePaymentsEnabled,false);return {...j,http:r.status};
  }
  try{
    const pre=await run('/sandbox/preflight',{},disabled,{'X-Test-Secret':testSecret});
    assert.equal(pre.success,true);assert.equal(pre.activationConfigReady,false);assert.equal(pre.activationChecks.testPhoneApprovalRecorded,false);
    assert.equal(pre.activationChecks.edgeRateLimiterConfigured,true);assert.equal(docs.size,0);
    const ready=await run('/sandbox/preflight',{}, {...disabled,EZONE_TEST_PHONE_APPROVED:'true'},{'X-Test-Secret':testSecret});assert.equal(ready.activationConfigReady,true);assert.equal(ready.sandboxEnabled,false);
    assert.equal((await run('/sandbox/status',{},disabled)).driverEligible,true);
    assert.equal((await run('/sandbox/create',{amountMinor:3000},{...enabled,SANDBOX_NEW_PILOT_APPROVED:'false'})).error,'ORDER_RECONCILIATION_REQUIRED');
    const legacy='JAYEK-SBX-'+'a'.repeat(32);
    assert.equal((await run('/sandbox/create',{amountMinor:3000},{...enabled,SANDBOX_ROLLOVER_ORDER_ID:legacy})).error,'ROLLOVER_APPROVAL_REQUIRED');
    assert.equal((await run('/sandbox/create',{amountMinor:3000},{...enabled,SANDBOX_ROLLOVER_ORDER_ID:legacy,SANDBOX_RECOVERY_ORDER_ID:legacy,SANDBOX_EXPIRED_ORDER_CONFIRMED:legacy})).error,'ROLLOVER_APPROVAL_REQUIRED');

    for(const path of ['/sandbox/create','/sandbox/verify','/sandbox/balance'])assert.equal((await run(path,{amountMinor:3000},disabled)).http,503);
    assert.equal((await run('/sandbox/proof-create',{confirmIndependentProof:true},disabled,{'X-Test-Secret':testSecret})).error,'PROOF_APPROVAL_REQUIRED');
    assert.equal((await run('/sandbox/proof-create',{confirmIndependentProof:true},{...disabled,SANDBOX_INDEPENDENT_PROOF_APPROVED:'true',EZONE_TEST_PHONE_APPROVED:'true'},{'X-Test-Secret':'wrong'})).http,401);
    assert.equal((await run('/sandbox/proof-create',{confirmIndependentProof:true},{...enabled,SANDBOX_INDEPENDENT_PROOF_APPROVED:'true'},{'X-Test-Secret':testSecret})).http,503);
    assert.equal(newLinks,0);assert.equal(docs.size,0);
    const proofEnv={...disabled,SANDBOX_INDEPENDENT_PROOF_APPROVED:'true'};
    const proofId='JAYEK-PROOF-'+'a'.repeat(32),proofKeys=[ref('sandboxProofOrders','proof-'+uid),ref('sandboxProofOrders',proofId),ref('sandboxProofReceipts','444')];
    const mockFields=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==='number'?{integerValue:String(v)}:{stringValue:v}]));
    for(const [i,data] of [{uid,orderId:proofId},{uid,status:'verified',amountMinor:3000,currency:'LYD',paymentMethodId:103,linkId:999,transactionId:444},{orderId:proofId,amountMinor:3000,currency:'LYD'}].entries())docs.set(proofKeys[i],{fields:mockFields(data),updateTime:'proof-'+i});
    const beforeProofWallet=structuredClone(docs);
    const proofStatus=await run('/sandbox/status',{},proofEnv);assert.equal(proofStatus.proofWalletAvailable,true);
    const proofWallet=await run('/sandbox/proof-wallet',{},proofEnv);assert.equal(proofWallet.balanceMinor,3000);assert.equal(proofWallet.readOnly,true);assert.equal(proofWallet.walletCredited,false);
    assert.equal((await run('/sandbox/proof-wallet',{},disabled)).http,409);
    assert.deepEqual(docs,beforeProofWallet);assert.equal(creditCommits,0);
    for(const key of proofKeys)docs.delete(key);

    assert.equal((await run('/sandbox/create',{amountMinor:3000},{...enabled,EZONE_TEST_PHONE_APPROVED:'false'})).error,'ACTIVATION_REQUIREMENTS_MISSING');
    // Only this in-memory test fixture enables the route. No deployed flags are touched.
    assert.equal((await run('/sandbox/balance')).balanceMinor,0);
    const order=await run('/sandbox/create',{amountMinor:3000});assert.equal(order.http,200);assert.equal(order.amountMinor,3000);assert.equal(newLinks,1);
    const audit=await run('/sandbox/audit-order',{orderId:order.orderId},disabled,{'X-Test-Secret':testSecret});assert.equal(audit.diagnosticOnly,true);assert.equal(audit.checks.methodRestricted,true);assert.equal(audit.walletCredited,false);assert.equal(newLinks,1);
    const originalMethods=link.paymentMethods, beforeAudit=structuredClone(docs);
    link.paymentMethods=[{id:103,name:'ون باي - تجريبي',isSelected:true},...Array.from({length:4},(_,i)=>({id:i+1,isSelected:false}))];
    const blocked=await run('/sandbox/audit-order',{orderId:order.orderId},disabled,{'X-Test-Secret':testSecret});
    assert.equal(blocked.checks.methodDiagnostics.result,'multiple-methods-unverified');
    assert.equal(blocked.checks.methodDiagnostics.entries.length,5);assert.equal(blocked.recoverable,false);
    assert.equal(blocked.walletCredited,false);assert.equal(blocked.sandboxEnabled,false);
    assert.equal((await run('/sandbox/audit-order',{orderId:order.orderId},disabled,{'X-Test-Secret':'wrong'})).http,401);
    assert.deepEqual(docs,beforeAudit);assert.equal(newLinks,1);assert.equal(creditCommits,0);
    link.paymentMethods=originalMethods;
    // Use only a synthetic expired fixture, then restore before normal settlement.
    const orderKey=ref('sandboxOrders',order.orderId),savedOrder=structuredClone(docs.get(orderKey)),savedExpiry=link.expiresAt;
    const expiredAt=Date.now()-60000;
    const expiredDoc=structuredClone(savedOrder);
    expiredDoc.fields.createdAt.integerValue=String(expiredAt-3600000);
    expiredDoc.fields.expiresAt.integerValue=String(expiredAt);
    docs.set(orderKey,expiredDoc);link.expiresAt=new Date(expiredAt).toISOString();
    const beforeExpiredAudit=structuredClone(docs),beforeExpiredCalls=calls.length;
    const expiredAudit=await run('/sandbox/audit-expired-order',{orderId:order.orderId,linkId:10},disabled,{'X-Test-Secret':testSecret});
    assert.equal(expiredAudit.http,200);assert.equal(expiredAudit.transactionAudit.result,'no-successful-transactions-observed');
    assert.equal(expiredAudit.newOrderAuthorized,false);assert.equal(expiredAudit.walletCredited,false);
    assert.equal((await run('/sandbox/audit-expired-order',{orderId:order.orderId,linkId:10},disabled,{'X-Test-Secret':'wrong'})).http,401);
    assert.equal((await run('/sandbox/audit-expired-order',{orderId:order.orderId,linkId:10},enabled,{'X-Test-Secret':testSecret})).http,503);
    const archivePayload={orderId:order.orderId,linkId:10,confirmArchive:true};
    assert.equal((await run('/sandbox/archive-expired-order',archivePayload,disabled,{'X-Test-Secret':testSecret})).error,'ARCHIVE_APPROVAL_REQUIRED');
    assert.equal((await run('/sandbox/archive-expired-order',archivePayload,{...disabled,SANDBOX_EXPIRED_ORDER_CONFIRMED:order.orderId,SANDBOX_NEW_PILOT_APPROVED:'true'},{'X-Test-Secret':testSecret})).error,'ARCHIVE_APPROVAL_REQUIRED');
    assert.equal((await run('/sandbox/archive-expired-order',archivePayload,{...enabled,SANDBOX_EXPIRED_ORDER_CONFIRMED:order.orderId,SANDBOX_NEW_PILOT_APPROVED:'false'},{'X-Test-Secret':testSecret})).http,503);
    assert.deepEqual(docs,beforeExpiredAudit);assert.equal(newLinks,1);assert.equal(creditCommits,0);
    assert.ok(calls.slice(beforeExpiredCalls).filter(x=>x[0]==='https://test.ezonepay.ly'||x[0]==='https://firestore.googleapis.com').every(x=>x[2]==='GET'));
    docs.set(orderKey,savedOrder);link.expiresAt=savedExpiry;

    assert.equal((await run('/sandbox/create',{amountMinor:3000})).http,429);assert.equal(newLinks,1);
    assert.equal((await run('/sandbox/verify',{orderId:order.orderId})).status,'pending');
    paid=[{id:11,amount:30,currency:'LYD',paymentType:'Online',paymentMethodName:'ون باي - تجريبي',paidAt:new Date().toISOString()}];
    const event=JSON.stringify({event:2,transactionId:11,transactionType:'online',orderReference:order.orderId,updatedUtc:new Date().toISOString()});
    const signature=createHmac('sha256',secret).update(event).digest('base64');
    assert.equal((await run('/webhook/ezone',event,enabled,{'X-Signature':'invalid'})).http,401);assert.equal(creditCommits,0);
    assert.equal((await run('/webhook/ezone',event,disabled,{'X-Signature':signature})).http,503);assert.equal(creditCommits,0);
    const pair=await Promise.all([run('/sandbox/verify',{orderId:order.orderId}),run('/webhook/ezone',event,enabled,{'X-Signature':signature})]);
    assert.ok(pair.every(x=>x.http===200&&x.status==='credited'));assert.equal(pair.filter(x=>x.duplicate===false).length,1);
    assert.equal((await run('/sandbox/balance')).balanceMinor,3000);
    assert.equal((await run('/sandbox/verify',{orderId:order.orderId})).duplicate,true);
    assert.equal((await run('/webhook/ezone',event,enabled,{'X-Signature':signature})).duplicate,true);
    assert.equal((await run('/sandbox/balance')).balanceMinor,3000);
    assert.equal(creditCommits,1);
    assert.equal([...docs.keys()].filter(k=>k.includes('/sandboxReceipts/')).length,1);
    assert.equal(docs.get(ref('sandboxOrders',order.orderId)).fields.status.stringValue,'credited');
    assert.equal(docs.get(ref('sandboxWallets',uid)).fields.balanceMinor.integerValue,'3000');
    assert.ok(calls.filter(x=>x[1].startsWith(prodRoot)).every(x=>x[2]==='GET'));
    assert.deepEqual(unexpected,[]);
  }finally{globalThis.fetch=original;}
});

