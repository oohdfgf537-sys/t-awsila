import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCode,calculateDiscount} from './discount.mjs';
const now=1000;
const c={enabled:true,type:'percent',value:20,maxDiscountLYD:10,minFareLYD:5,maxUses:100,usedCount:0,usedDiscountLYD:0,expiresAtMs:2000};
test('percentage, floor rounding and cap; full gross fare preserved',()=>{
 assert.deepEqual(calculateDiscount(c,25,now),{fareLYD:25,discountLYD:5,customerPayLYD:20});
 assert.equal(calculateDiscount(c,29,now).discountLYD,5);
 assert.equal(calculateDiscount(c,100,now).discountLYD,10);
});
test('fixed coupon, no zero or negative cash charge',()=>{
 assert.deepEqual(calculateDiscount({...c,type:'fixed',value:10},8,now),{fareLYD:8,discountLYD:7,customerPayLYD:1});
});
test('reject inactive, expired, exhausted, duplicate, below minimum, invalid input',()=>{
 for(const v of [{enabled:false},{expiresAtMs:now},{usedCount:100},{usedCount:-1},{value:101},{maxDiscountLYD:0},{usedDiscountLYD:100},{minFareLYD:26}])
  assert.throws(()=>calculateDiscount({...c,...v},25,now));
 assert.throws(()=>calculateDiscount(c,25,now,true));
 assert.throws(()=>calculateDiscount(c,NaN,now));
 assert.throws(()=>calculateDiscount(c,25.5,now));
 assert.throws(()=>calculateDiscount(c,4,now));
});
test('code canonicalization',()=>{
 assert.equal(normalizeCode(' jayek20 '),'JAYEK20');
 for(const v of ['','../ABC','AB','A B',123])assert.throws(()=>normalizeCode(v));
});
