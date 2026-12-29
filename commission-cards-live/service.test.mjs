import test from 'node:test';
import assert from 'node:assert/strict';
import {createService,settlement} from './service.mjs';
const uid=c=>'ferrari-phone-'+c.repeat(64);
const admin=uid('a'),driver=uid('b'),other=uid('c'),staff=uid('d'),customer=uid('e');
const token=uid=>({uid,firebase:{sign_in_provider:'custom'}});
const flags={enabled:true,issueEnabled:true,activationEnabled:true,redeemEnabled:true};
const requestId=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
function setup(initialFlags=flags,balance=-3000){
 let map=new Map([['admins/'+admin,{role:'admin'}],['admins/'+staff,{role:'supervisor'}],['users/'+driver,{role:'driver',approved:true,walletBalanceMinor:balance}],['users/'+other,{role:'driver',approved:true,walletBalanceMinor:-3000}],['users/'+customer,{role:'customer',approved:true,walletBalanceMinor:-3000}],['commissionCardSettings/live',{...initialFlags}]]);
 const ref=(c,id)=>({path:c+'/'+id,id});
 const snap=(r,m)=>({id:r.id,ref:r,exists:m.has(r.path),data:()=>structuredClone(m.get(r.path))});
 let tail=Promise.resolve(),time=Date.parse('2026-12-26T00:00:00Z');
 const db={collection:c=>({doc:id=>ref(c,id),orderBy:()=>({limit:()=>({collection:c})})}),runTransaction(fn){
  const task=tail.then(async()=>{
   const copy=structuredClone(map);let writing=false;
   const result=await fn({get:async r=>{assert(!writing,'read after write');return r.collection?{docs:[...copy.keys()].filter(k=>k.startsWith(r.collection+'/')).map(k=>snap(ref(r.collection,k.split('/')[1]),copy))}:snap(r,copy);},create:(r,x)=>{writing=true;assert(!copy.has(r.path));copy.set(r.path,structuredClone(x));},update:(r,x)=>{writing=true;assert(copy.has(r.path));copy.set(r.path,{...copy.get(r.path),...x});},set:(r,x)=>{writing=true;copy.set(r.path,structuredClone(x));}});
   map=copy;return result;
  });tail=task.catch(()=>{});return task;
 }};
 const s=createService(db,{clock:()=>new Date(time)});
 return {run:(u,op,args)=>s.run(token(u),op,args),raw:s.run,read:p=>map.get(p),set:(p,v)=>map.set(p,v),advance:()=>{time+=60000},all:()=>[...map]};
}
async function issue(t,n=1,amount=3000,count=1){return t.run(admin,'issue',{amountMinor:amount,count,requestId:requestId(n)});}
async function active(t,n=1,amount=3000){const {cards}=await issue(t,n,amount);await t.run(admin,'activate',{serial:cards[0].serial,receipt:'CASH-'+n+'-01'});return cards[0];}
test('missing flags fail closed; independent issue activation redemption toggles',async()=>{
 const t=setup({});assert.equal((await t.run(admin,'status')).enabled,false);
 await assert.rejects(issue(t),/DISABLED/);
 t.set('commissionCardSettings/live',{...flags,activationEnabled:false});const b=await issue(t);
 await assert.rejects(t.run(admin,'activate',{serial:b.cards[0].serial,receipt:'CASH-01'}),/DISABLED/);
 t.set('commissionCardSettings/live',flags);await t.run(admin,'activate',{serial:b.cards[0].serial,receipt:'CASH-01'});
 t.set('commissionCardSettings/live',{...flags,redeemEnabled:false});await assert.rejects(t.run(driver,'redeem',{code:b.cards[0].code}),/DISABLED/);
 assert.equal(t.read('users/'+driver).walletBalanceMinor,-3000);
});
test('only main admin issues; only approved custom-auth driver redeems',async()=>{
 const t=setup();for(const who of [driver,staff,customer])await assert.rejects(t.run(who,'issue',{amountMinor:3000,count:1,requestId:requestId(1)}),/FORBIDDEN/);
 const c=await active(t);for(const who of [admin,staff,customer])await assert.rejects(t.run(who,'redeem',{code:c.code}),/FORBIDDEN/);
 await assert.rejects(t.raw({uid:driver,firebase:{sign_in_provider:'password'}},'redeem',{code:c.code}),/FORBIDDEN/);
 t.set('users/'+driver,{role:'driver',approved:false,walletBalanceMinor:-3000});await assert.rejects(t.run(driver,'redeem',{code:c.code}),/FORBIDDEN/);
});
test('issue secret displayed once, duplicate request does not create cards, daily cap',async()=>{
 const t=setup();const a=await issue(t,1,5000,20);assert.equal(a.cards.length,20);assert.equal(new Set(a.cards.map(c=>c.code)).size,20);
 const b=await issue(t,1,5000,20);assert.equal(b.duplicate,true);assert.equal(b.cards.length,0);assert.equal(b.serials.length,20);
 assert.equal(t.all().filter(([p])=>p.startsWith('commissionCardsLive/')).length,20);
 for(const c of a.cards){const d=t.read('commissionCardsLive/'+c.serial);assert.equal(d.digest.length,64);assert(!JSON.stringify(d).includes(c.code));}
 t.advance();await assert.rejects(issue(t,2),/DAILY_LIMIT/);
});
test('paid cash receipt unique; only unsold card can be voided',async()=>{
 const t=setup();const {cards}=await issue(t,1,3000,3);
 await t.run(admin,'activate',{serial:cards[0].serial,receipt:'CASH-TEST-1'});
 assert.equal((await t.run(admin,'activate',{serial:cards[0].serial,receipt:'cash-test-1'})).duplicate,true);
 await assert.rejects(t.run(admin,'activate',{serial:cards[1].serial,receipt:'CASH-TEST-1'}),/INVALID_STATE/);
 await assert.rejects(t.run(admin,'void',{serial:cards[0].serial}),/INVALID_STATE/);
 await t.run(admin,'void',{serial:cards[1].serial});
 await assert.rejects(t.run(driver,'redeem',{code:cards[1].code}),/INVALID_CARD/);
});
test('concurrent redemption is atomic, own retry safe, no positive balance',async()=>{
 const t=setup();const c=await active(t);
 const results=await Promise.allSettled([t.run(driver,'redeem',{code:c.code}),t.run(other,'redeem',{code:c.code})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const winner=t.read('commissionCardsLive/'+c.serial).redeemedBy;assert.equal(t.read('users/'+winner).walletBalanceMinor,0);
 assert.equal((await t.run(winner,'redeem',{code:c.code})).duplicate,true);
 const log=t.read('commissionCardAuditLive/'+c.serial+'-redeemed');assert.equal(log.balanceBeforeMinor,-3000);assert.equal(log.balanceAfterMinor,0);assert.equal(log.amountMinor,3000);
 assert.throws(()=>settlement(-1000,3000),/CARD_EXCEEDS_DEBT/);
});
test('overpayment rejected without consuming paid card; DEMO codes invalid; rate limits count failures',async()=>{
 const t=setup(flags,-2000),c=await active(t);
 await assert.rejects(t.run(driver,'redeem',{code:c.code}),/CARD_EXCEEDS_DEBT/);
 for(let i=0;i<4;i++)await assert.rejects(t.run(driver,'redeem',{code:'DEMO-1234'}),/INVALID_CARD/);
 await assert.rejects(t.run(driver,'redeem',{code:c.code}),/RATE_LIMIT/);
 assert.equal(t.read('commissionCardsLive/'+c.serial).status,'active');assert.equal(t.read('users/'+driver).walletBalanceMinor,-2000);
 const list=await t.run(admin,'list');assert(!JSON.stringify(list).includes('digest'));assert(!JSON.stringify(list).includes(c.code));
});
