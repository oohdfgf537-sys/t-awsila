import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommissionCards,settlement} from './service.mjs';
import {assertPilot,PROJECT} from './guard.mjs';
const admin='ferrari-phone-'+'a'.repeat(64), driver='ferrari-phone-'+'b'.repeat(64), other='ferrari-phone-'+'c'.repeat(64);
const token=uid=>({uid,firebase:{sign_in_provider:'custom'}});
function setup(balance=-3000){
  const docs=new Map([['admins/'+admin,{role:'admin'}],['users/'+driver,{role:'driver',approved:true,walletBalanceMinor:balance}],['users/'+other,{role:'driver',approved:true,walletBalanceMinor:-3000}]]);
  const ref=(c,id)=>({path:c+'/'+id,id});
  const snap=(r,m)=>({id:r.id,ref:r,exists:m.has(r.path),data:()=>structuredClone(m.get(r.path))});
  let tail=Promise.resolve();
  const db={collection:c=>({doc:id=>ref(c,id),orderBy:()=>({limit:()=>({collection:c})})}),runTransaction(fn){
    const task=tail.then(async()=>{
      const copy=structuredClone(docs);
      const result=await fn({get:async r=>r.collection?{docs:[...copy.keys()].filter(k=>k.startsWith(r.collection+'/')).map(k=>snap(ref(r.collection,k.split('/')[1]),copy))}:snap(r,copy),create:(r,x)=>{assert(!copy.has(r.path));copy.set(r.path,structuredClone(x));},update:(r,x)=>{assert(copy.has(r.path));copy.set(r.path,{...copy.get(r.path),...x});}});
      docs.clear();for(const [k,v] of copy)docs.set(k,v);return result;
    });tail=task.catch(()=>{});return task;
  }};
  const service=createCommissionCards(db);
  const issue=async(amount=3000)=>{const result=await service.issue(token(admin),amount,1);return result.cards[0];};
  return {service,docs,issue};
}
test('guard fails closed unless exact demo project and both local emulators are explicitly enabled',()=>{
  const env={COMMISSION_CARDS_PILOT:'true',GCLOUD_PROJECT:PROJECT,FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099'};
  assert.doesNotThrow(()=>assertPilot(env));for(const k of Object.keys(env))assert.throws(()=>assertPilot({...env,[k]:'production'}));
});
test('issuance generates unique codes, stores digests only, and remains inactive',async()=>{
 const {service,docs}=setup();const batch=await service.issue(token(admin),3000,50);
 assert.equal(new Set(batch.cards.map(c=>c.code)).size,50);
 for(const c of batch.cards){const stored=docs.get('commissionCards/'+c.serial);assert.equal(stored.status,'issued');assert.equal(stored.digest.length,64);assert(!JSON.stringify(stored).includes(c.code));}
 await assert.rejects(service.redeem(token(driver),batch.cards[0].code),/INVALID_CARD/);
 assert.equal(docs.get('users/'+driver).walletBalanceMinor,-3000);
});
test('only main admin can issue, activate, void or list; driver must be approved and custom-authenticated',async()=>{
 const {service,docs,issue}=setup();const c=await issue();
 for(const fn of [()=>service.issue(token(driver),3000,1),()=>service.transition(token(driver),c.serial,'activate'),()=>service.list(token(driver)),()=>service.redeem(token(admin),c.code),()=>service.redeem({uid:driver},c.code)])await assert.rejects(fn(),/FORBIDDEN/);
 await service.transition(token(admin),c.serial,'activate');docs.get('users/'+driver).approved=false;
 await assert.rejects(service.redeem(token(driver),c.code),/FORBIDDEN/);
});
test('atomic redemption settles debt and writes audit once, retry is idempotent and another driver cannot reuse',async()=>{
 const {service,docs,issue}=setup();const c=await issue();
 await service.transition(token(admin),c.serial,'activate');
 const [a,b]=await Promise.all([service.redeem(token(driver),c.code),service.redeem(token(driver),c.code)]);
 assert.equal(a.balanceAfterMinor,0);assert.equal(b.duplicate,true);
 assert.equal(docs.get('users/'+driver).walletBalanceMinor,0);
 const log=docs.get('commissionCardAudit/'+c.serial+'-redeemed');assert.equal(log.balanceBeforeMinor,-3000);assert.equal(log.balanceAfterMinor,0);assert.equal(log.actorUid,driver);
 await assert.rejects(service.redeem(token(other),c.code),/INVALID_CARD/);
 assert.equal(docs.get('users/'+other).walletBalanceMinor,-3000);
 await assert.rejects(service.transition(token(admin),c.serial,'void'),/INVALID_STATE/);
});
test('overpayment never credits a withdrawable balance, card remains active; partial settlement allowed',async()=>{
 const {service,docs,issue}=setup(-5000);const c=await issue(10000),partial=await issue();
 await service.transition(token(admin),c.serial,'activate');await assert.rejects(service.redeem(token(driver),c.code),/CARD_EXCEEDS_DEBT/);
 assert.equal(docs.get('commissionCards/'+c.serial).status,'active');assert.equal(docs.get('users/'+driver).walletBalanceMinor,-5000);
 await service.transition(token(admin),partial.serial,'activate');assert.equal((await service.redeem(token(driver),partial.code)).balanceAfterMinor,-2000);
 assert.throws(()=>settlement(0,3000),/CARD_EXCEEDS_DEBT/);
});
test('void, malformed, incorrect-secret and invalid issue rejected without changing debt',async()=>{
 const {service,docs,issue}=setup();const c=await issue();await service.transition(token(admin),c.serial,'void');
 await assert.rejects(service.transition(token(admin),c.serial,'activate'),/INVALID_STATE/);
 for(const code of [c.code,c.serial+'-'+'0'.repeat(32),'bad'])await assert.rejects(service.redeem(token(driver),code),/INVALID_CARD/);
 for(const [amount,count] of [[1,1],[3000,0],[3000,51],[3000,1.5]])await assert.rejects(service.issue(token(admin),amount,count),/INVALID_BATCH/);
 assert.equal(docs.get('users/'+driver).walletBalanceMinor,-3000);
 const result=await service.list(token(admin));assert(!JSON.stringify(result).includes('digest'));assert(!JSON.stringify(result).includes(c.code));assert.equal(result.audit.length,2);
});
