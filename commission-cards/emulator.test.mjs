import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {assertPilot,PROJECT} from './guard.mjs';
import {createCommissionCards} from './service.mjs';
test('real Firestore emulator: concurrency and exact ledger',async()=>{
 assertPilot(process.env);
 const {initializeApp,deleteApp}=await import('firebase-admin/app');
 const {getFirestore}=await import('firebase-admin/firestore');
 const app=initializeApp({projectId:PROJECT});
 const db=getFirestore(app), uid=()=> 'ferrari-phone-'+randomBytes(32).toString('hex');
 const admin=uid(),driver=uid(),other=uid(),token=uid=>({uid,firebase:{sign_in_provider:'custom'}});
 const refs=[db.doc('admins/'+admin),db.doc('users/'+driver),db.doc('users/'+other)];
 let serial;
 try{
  await Promise.all([refs[0].set({role:'admin'}),...refs.slice(1).map(r=>r.set({role:'driver',approved:true,walletBalanceMinor:-3000}))]);
  const s=createCommissionCards(db), batch=await s.issue(token(admin),3000,1), c=batch.cards[0];serial=c.serial;
  await s.transition(token(admin),serial,'activate');
  const results=await Promise.allSettled([s.redeem(token(driver),c.code),s.redeem(token(other),c.code)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const balances=await Promise.all(refs.slice(1).map(async r=>(await r.get()).data().walletBalanceMinor));
  assert.deepEqual(balances.sort((a,b)=>a-b),[-3000,0]);
  const audit=(await db.doc('commissionCardAudit/'+serial+'-redeemed').get()).data();
  assert.equal(audit.balanceBeforeMinor,-3000);assert.equal(audit.balanceAfterMinor,0);
 }finally{
  if(serial)refs.push(db.doc('commissionCards/'+serial),...['issued','active','redeemed'].map(x=>db.doc('commissionCardAudit/'+serial+'-'+x)));
  await Promise.all(refs.map(r=>r.delete()));await deleteApp(app);
 }
});
