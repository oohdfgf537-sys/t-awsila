import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPilot} from './voucher-pilot.mjs';
test('delivery only after payment, owner only, one redemption',()=>{
 const p=createPilot(),id=p.request('driver',50);
 assert.equal(p.delivery('driver',id),null);
 assert.throws(()=>p.confirmTestPayment(id,'receipt',20));
 p.confirmTestPayment(id,'receipt',50);
 assert.equal(p.delivery('other',id),null);
 const {code}=p.delivery('driver',id);
 assert.throws(()=>p.redeem('other',code));
 assert.equal(p.redeem('driver',code),5000);
 assert.throws(()=>p.redeem('driver',code));
 assert.throws(()=>p.confirmTestPayment(id,'receipt2',50));
 const next=p.request('driver',50);
 assert.throws(()=>p.confirmTestPayment(next,'receipt',50));
 assert.throws(()=>p.request('driver',999));
});
