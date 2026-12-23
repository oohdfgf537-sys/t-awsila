/* Browser-only UI helpers. Never trust these calculations for financial writes. */
(function(root){
 'use strict';
 const code=value=>typeof value==='string'?value.trim().toUpperCase():'';
 function validCode(value){return /^[A-Z0-9_-]{3,32}$/.test(value);}
 function quoteDiscount(quote,requested){
  if(!requested)return null;
  const d=quote?.coupon;
  if(!d||d.code!==requested||quote.couponVersion!==1||!Number.isSafeInteger(quote.price)
    ||!Number.isSafeInteger(d.discountLYD)||d.discountLYD<1||d.discountLYD>=quote.price
    ||!Number.isSafeInteger(d.customerPayLYD)||d.customerPayLYD!==quote.price-d.discountLYD)
    throw Error('الكوبون غير متاح أو لم يؤكد الخادم الخصم. أزل الكود للمواصلة بالسعر العادي.');
  return d;
 }
 function rideDiscount(ride){
  if(ride?.couponVersion!==1||!validCode(ride.couponCode)||!Number.isSafeInteger(ride.price)
    ||!Number.isSafeInteger(ride.discountLYD)||ride.discountLYD<1||ride.discountLYD>=ride.price
    ||ride.customerPayLYD!==ride.price-ride.discountLYD)return null;
  return {code:ride.couponCode,discountLYD:ride.discountLYD,customerPayLYD:ride.customerPayLYD};
 }
 const api={code,validCode,quoteDiscount,rideDiscount};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.JayekCoupons=api;
})(typeof window==='object'?window:globalThis);
