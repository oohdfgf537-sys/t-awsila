import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
export const DENOMINATIONS = Object.freeze([3000,5000,10000,20000]);
const uidPattern = /^ferrari-phone-[a-f0-9]{64}$/;
const serialPattern = /^[a-f0-9]{24}$/;
const codePattern = /^([a-f0-9]{24})-([a-f0-9]{32})$/;
const hex = n => randomBytes(n).toString('hex');
const hash = code => createHash('sha256').update(code).digest('hex');
const fail = (code) => { throw Object.assign(new Error(code), {code}); };
export function settlement(balance, amount) {
  if (!Number.isSafeInteger(balance) || !DENOMINATIONS.includes(amount)) fail('INVALID_BALANCE');
  if (balance >= 0 || amount > -balance) fail('CARD_EXCEEDS_DEBT');
  return balance + amount;
}
// Firestore Admin transaction API; the only shipped entry point is emulator-only.
export function createCommissionCards(db, {clock = () => new Date()} = {}) {
  const ref = (c,id) => db.collection(c).doc(id);
  const cardRef = id => ref('commissionCards',id);
  const audit = (tx, id, actor, action, fields={}) => tx.create(ref('commissionCardAudit',id), {actorUid:actor,action,...fields,createdAt:clock()});
  async function actor(tx, token, expected) {
    const uid = token?.uid;
    if (!uidPattern.test(uid || '') || token?.firebase?.sign_in_provider !== 'custom') fail('FORBIDDEN');
    const staff = await tx.get(ref('admins',uid));
    if (expected === 'admin') {
      if (!staff.exists || staff.data().role !== 'admin') fail('FORBIDDEN');
      return uid;
    }
    if (staff.exists) fail('FORBIDDEN');
    const account = await tx.get(ref('users',uid));
    if (!account.exists || account.data().role !== 'driver' || account.data().approved !== true) fail('FORBIDDEN');
    return {uid,account};
  }
  return {
    async issue(token, amountMinor, count) {
      if (!DENOMINATIONS.includes(amountMinor) || !Number.isSafeInteger(count) || count<1 || count>50) fail('INVALID_BATCH');
      const batchId = hex(12);
      const cards = Array.from({length:count},()=>{const serial=hex(12);return {serial,code:serial+'-'+hex(16)};});
      await db.runTransaction(async tx=>{
        const uid = await actor(tx,token,'admin');
        for (const {serial,code} of cards) {
          tx.create(cardRef(serial),{batchId,amountMinor,digest:hash(code),status:'issued',issuedBy:uid,createdAt:clock()});
          audit(tx,serial+'-issued',uid,'issued',{serial,batchId,amountMinor});
        }
      });
      return {batchId,amountMinor,cards}; // plaintext returned once, never persisted
    },
    async transition(token,serial,action) {
      if (!serialPattern.test(serial||'') || !['activate','void'].includes(action)) fail('INVALID_ACTION');
      return db.runTransaction(async tx=>{
        const uid=await actor(tx,token,'admin');
        const doc=await tx.get(cardRef(serial)), card=doc.data();
        if (!doc.exists || !['issued','active'].includes(card.status) || (action==='activate'&&card.status!=='issued')) fail('INVALID_STATE');
        const status=action==='activate'?'active':'void';
        tx.update(doc.ref,{status,updatedAt:clock(),updatedBy:uid});
        audit(tx,serial+'-'+status,uid,status,{serial,amountMinor:card.amountMinor});
        return {serial,status};
      });
    },
    async redeem(token, rawCode) {
      if(typeof rawCode!=='string'||rawCode.length>80) fail('INVALID_CARD');
      const code=rawCode.trim().toLowerCase(), match=codePattern.exec(code);
      if(!match) fail('INVALID_CARD');
      const serial=match[1];
      return db.runTransaction(async tx=>{
        const {uid,account}=await actor(tx,token,'driver');
        const doc=await tx.get(cardRef(serial)), card=doc.data();
        if(!doc.exists || !/^[a-f0-9]{64}$/.test(card.digest||'') || !timingSafeEqual(Buffer.from(hash(code),'hex'),Buffer.from(card.digest,'hex'))) fail('INVALID_CARD');
        if(card.status==='redeemed' && card.redeemedBy===uid) return {serial,duplicate:true,balanceAfterMinor:card.balanceAfterMinor};
        if(card.status!=='active') fail('INVALID_CARD');
        const before=account.data().walletBalanceMinor;
        const after=settlement(before,card.amountMinor);
        tx.update(account.ref,{walletBalanceMinor:after,lastCommissionCardId:serial});
        tx.update(doc.ref,{status:'redeemed',redeemedBy:uid,redeemedAt:clock(),balanceAfterMinor:after});
        audit(tx,serial+'-redeemed',uid,'redeemed',{serial,driverId:uid,amountMinor:card.amountMinor,balanceBeforeMinor:before,balanceAfterMinor:after});
        return {serial,duplicate:false,balanceAfterMinor:after};
      });
    },
    async list(token) {
      return db.runTransaction(async tx=>{
        await actor(tx,token,'admin');
        const snapshot=await tx.get(db.collection('commissionCards').orderBy('createdAt','desc').limit(100));
        const log=await tx.get(db.collection('commissionCardAudit').orderBy('createdAt','desc').limit(100));
        return {cards:snapshot.docs.map(d=>{const {amountMinor,status,batchId,redeemedBy}=d.data();return {serial:d.id,amountMinor,status,batchId,redeemedBy:redeemedBy||null};}), audit:log.docs.map(d=>({id:d.id,...d.data()}))};
      });
    }
  };
}
