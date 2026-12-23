const {test}=require('node:test');
const assert=require('node:assert/strict');
const c=require('./client.js');
const quote={price:25,couponVersion:1,coupon:{code:'JAYEK20',discountLYD:5,customerPayLYD:20}};
test('fails closed if legacy or inconsistent server response',()=>{
 assert.throws(()=>c.quoteDiscount({price:25},'JAYEK20'));
 assert.throws(()=>c.quoteDiscount({...quote,coupon:{...quote.coupon,customerPayLYD:10}},'JAYEK20'));
 assert.throws(()=>c.quoteDiscount(quote,'WRONG'));
 assert.equal(c.quoteDiscount(quote,'JAYEK20').customerPayLYD,20);
 assert.equal(c.quoteDiscount(quote,''),null);
});
test('only recognized and internally consistent ride records display savings',()=>{
 assert.equal(c.rideDiscount({price:25,couponVersion:1,couponCode:'JAYEK20',discountLYD:5,customerPayLYD:20}).discountLYD,5);
 assert.equal(c.rideDiscount({price:25,discountLYD:10,customerPayLYD:15}),null);
});
