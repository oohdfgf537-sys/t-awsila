// Isolated in-memory pilot. Never connect to production balances.
import {randomBytes,createHash} from 'node:crypto';
const digest = code => createHash('sha256').update(code).digest('hex');
export function createPilot(){
 const orders=new Map(), vouchers=new Map(), receipts=new Set(), credits=new Map();
 const denominations=new Set([10,20,30,50,100]);
 return {
  request(uid,amount){
   if(!uid||!denominations.has(amount)) throw Error('Invalid request');
   const id=randomBytes(16).toString('hex');
   orders.set(id,{uid,amount,status:'pending'});
   return id;
  },
  // Trusted test payment simulator only; not a public endpoint.
  confirmTestPayment(id,receipt,amount){
   const order=orders.get(id);
   if(!order||order.status!=='pending'||!receipt||receipts.has(receipt)||amount!==order.amount) throw Error('Invalid confirmation');
   const code=randomBytes(16).toString('hex');
   vouchers.set(digest(code),{uid:order.uid,amount,used:false});
   receipts.add(receipt);
   Object.assign(order,{status:'issued',code});
  },
  delivery(uid,id){
   const order=orders.get(id);
   if(!order||order.uid!==uid||order.status!=='issued') return null;
   return {code:order.code,amount:order.amount};
  },
  redeem(uid,code){
   const voucher=vouchers.get(digest(code));
   if(!voucher||voucher.uid!==uid||voucher.used) throw Error('Invalid voucher');
   voucher.used=true;
   credits.set(uid,(credits.get(uid)||0)+voucher.amount*100);
   return credits.get(uid);
  }
 };
}
