import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
export const PROJECT='tawsila-53870';
export const DENOMINATIONS=Object.freeze([3000,5000,10000,20000]);
const uidPattern=/^ferrari-phone-[a-f0-9]{64}$/;
const serialPattern=/^[a-f0-9]{24}$/;
const codePattern=/^JAYEK-([a-f0-9]{24})-([a-f0-9]{32})$/i;
const requestPattern=/^[a-f0-9-]{36}$/i;
const receiptPattern=/^[A-Za-z0-9-]{6,64}$/;
const hex=n=>randomBytes(n).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
export function fail(code){throw Object.assign(new Error(code),{code});}
export function settlement(before,amount){
 if(!Number.isSafeInteger(before)||!DENOMINATIONS.includes(amount))fail('INVALID_BALANCE');
 if(before>=0||amount>-before)fail('CARD_EXCEEDS_DEBT');
 return before+amount;
}
export const actions=Object.freeze(['status','issue','activate','void','redeem','list']);
export function createService(db,{clock=()=>new Date()}={}){
 const ref=(c,id)=>db.collection(c).doc(id);
 const settings=ref('commissionCardSettings','live');
 const cardRef=id=>ref('commissionCardsLive',id);
 const audit=(tx,serial,action,uid,fields={})=>tx.create(ref('commissionCardAuditLive',serial+'-'+action),{serial,action,actorUid:uid,...fields,createdAt:clock()});
 const adminAction=a=>['issue','activate','void','list'].includes(a);
 async function actor(tx,token,action){
  const uid=token?.uid;
  if(typeof uid!=='string'||!uidPattern.test(uid)||token.firebase?.sign_in_provider!=='custom')fail('FORBIDDEN');
  const staff=await tx.get(ref('admins',uid)), isAdmin=staff.exists&&staff.data().role==='admin';
  if(adminAction(action)){if(!isAdmin)fail('FORBIDDEN');return {uid,role:'admin'};}
  if(action==='status'&&isAdmin)return {uid,role:'admin'};
  if(staff.exists)fail('FORBIDDEN');
  const account=await tx.get(ref('users',uid));
  if(!account.exists||account.data().role!=='driver'||account.data().approved!==true)fail('FORBIDDEN');
  return {uid,role:'driver',account};
 }
 async function context(tx,token,action){
  const a=await actor(tx,token,action), flags=(await tx.get(settings)).data()||{};
  const enabled=flags.enabled===true;
  const issueEnabled=enabled&&flags.issueEnabled===true;
  const activationEnabled=enabled&&flags.activationEnabled===true;
  const redeemEnabled=enabled&&flags.redeemEnabled===true;
  if(action==='issue'&&!issueEnabled||action==='activate'&&!activationEnabled||action==='redeem'&&!redeemEnabled)fail('DISABLED');
  return {...a,enabled,issueEnabled,activationEnabled,redeemEnabled};
 }
 // A separate committed transaction counts failed attempts too, shared across instances.
 async function throttle(token,action){
  return db.runTransaction(async tx=>{
   const {uid}=await context(tx,token,action);
   const now=clock().getTime(), window=Math.floor(now/60000), key=uid+'-'+action;
   const rate=ref('commissionCardRateLive',key), current=(await tx.get(rate)).data();
   const count=current?.window===window?current.count:0;
   const limit=action==='redeem'?5:action==='issue'?2:20;
   if(!Number.isSafeInteger(count)||count<0||count>=limit)fail('RATE_LIMIT');
   tx.set(rate,{window,count:count+1,updatedAt:clock()});
  });
 }
 const api={
  async status(token){return db.runTransaction(async tx=>{const {role,enabled,issueEnabled,activationEnabled,redeemEnabled}=await context(tx,token,'status');return {role,enabled,issueEnabled,activationEnabled,redeemEnabled};});},
  async issue(token,{amountMinor,count,requestId}){
   if(!DENOMINATIONS.includes(amountMinor)||!Number.isSafeInteger(count)||count<1||count>20||typeof requestId!=='string'||!requestPattern.test(requestId))fail('INVALID_BATCH');
   const batchId=hex(12), cards=Array.from({length:count},()=>{const serial=hex(12);return {serial,code:'JAYEK-'+serial+'-'+hex(16)};});
   return db.runTransaction(async tx=>{
    const {uid}=await context(tx,token,'issue');
    const req=ref('commissionCardRequestsLive',hash(uid+':'+requestId));
    const existing=(await tx.get(req)).data();
    if(existing){if(existing.amountMinor!==amountMinor||existing.count!==count)fail('INVALID_BATCH');return {batchId:existing.batchId,serials:existing.serials,duplicate:true,cards:[]};}
    // Global daily cap on issued face value: 1,000 LYD until operational review.
    const day=clock().toISOString().slice(0,10), cap=ref('commissionCardDailyLive',day);
    const previous=(await tx.get(cap)).data()?.issuedMinor??0;
    if(!Number.isSafeInteger(previous)||previous<0||previous+amountMinor*count>100000)fail('DAILY_LIMIT');
    tx.set(cap,{issuedMinor:previous+amountMinor*count,updatedAt:clock()});
    tx.create(req,{batchId,amountMinor,count,serials:cards.map(c=>c.serial),createdAt:clock(),actorUid:uid});
    for(const {serial,code} of cards){
     tx.create(cardRef(serial),{batchId,amountMinor,digest:hash(code.toLowerCase()),status:'issued',issuedBy:uid,createdAt:clock()});
     audit(tx,serial,'issued',uid,{batchId,amountMinor});
    }
    return {batchId,amountMinor,cards,duplicate:false};
   });
  },
  async activate(token,{serial,receipt}){
   if(typeof serial!=='string'||!serialPattern.test(serial)||typeof receipt!=='string'||!receiptPattern.test(receipt))fail('INVALID_ACTION');
   const paymentRef=receipt.toUpperCase();
   return db.runTransaction(async tx=>{
    const {uid}=await context(tx,token,'activate');
    const snap=await tx.get(cardRef(serial)), card=snap.data();
    const record=ref('commissionCardCashReceiptsLive',hash(paymentRef));
    const paid=(await tx.get(record)).data();
    if(!card)fail('INVALID_STATE');
    if(card.status==='active'&&paid?.serial===serial)return {serial,status:'active',duplicate:true};
    if(card.status!=='issued'||paid||!DENOMINATIONS.includes(card.amountMinor))fail('INVALID_STATE');
    tx.create(record,{serial,amountMinor:card.amountMinor,receipt:paymentRef,recordedBy:uid,createdAt:clock()});
    tx.update(snap.ref,{status:'active',receipt:paymentRef,activatedBy:uid,activatedAt:clock()});
    audit(tx,serial,'active',uid,{amountMinor:card.amountMinor,receipt:paymentRef});
    return {serial,status:'active',duplicate:false};
   });
  },
  async void(token,{serial}){
   if(typeof serial!=='string'||!serialPattern.test(serial))fail('INVALID_ACTION');
   return db.runTransaction(async tx=>{
    const {uid}=await context(tx,token,'void');
    const snap=await tx.get(cardRef(serial)), card=snap.data();
    // Paid cards cannot be voided without a separate reconciled refund workflow.
    if(!card||card.status!=='issued')fail('INVALID_STATE');
    tx.update(snap.ref,{status:'void',voidedBy:uid,voidedAt:clock()});audit(tx,serial,'void',uid,{amountMinor:card.amountMinor});
    return {serial,status:'void'};
   });
  },
  async redeem(token,{code}){
   if(typeof code!=='string'||code.length>80)fail('INVALID_CARD');
   const normalized=code.trim().toLowerCase(), match=codePattern.exec(normalized);
   if(!match)fail('INVALID_CARD');
   return db.runTransaction(async tx=>{
    const {uid,account}=await context(tx,token,'redeem');
    const serial=match[1], snap=await tx.get(cardRef(serial)), card=snap.data();
    if(!card||!(/^[a-f0-9]{64}$/.test(card.digest||''))||!timingSafeEqual(Buffer.from(hash(normalized),'hex'),Buffer.from(card.digest,'hex')))fail('INVALID_CARD');
    if(card.status==='redeemed'&&card.redeemedBy===uid)return {serial,duplicate:true,balanceAfterMinor:card.balanceAfterMinor};
    if(card.status!=='active'||!card.receipt)fail('INVALID_CARD');
    const before=account.data().walletBalanceMinor??0, after=settlement(before,card.amountMinor);
    tx.update(account.ref,{walletBalanceMinor:after,lastCommissionCardId:serial});
    tx.update(snap.ref,{status:'redeemed',redeemedBy:uid,redeemedAt:clock(),balanceAfterMinor:after});
    audit(tx,serial,'redeemed',uid,{driverId:uid,amountMinor:card.amountMinor,balanceBeforeMinor:before,balanceAfterMinor:after,receipt:card.receipt});
    return {serial,duplicate:false,balanceAfterMinor:after};
   });
  },
  async list(token){return db.runTransaction(async tx=>{
   await context(tx,token,'list');
   const cards=await tx.get(db.collection('commissionCardsLive').orderBy('createdAt','desc').limit(100));
   const log=await tx.get(db.collection('commissionCardAuditLive').orderBy('createdAt','desc').limit(100));
   return {cards:cards.docs.map(d=>{const {status,amountMinor,receipt,batchId,redeemedBy}=d.data();return {serial:d.id,status,amountMinor,batchId,receipt:receipt||null,redeemedBy:redeemedBy||null};}),audit:log.docs.map(d=>d.data())};
  });}
 };
 return {async run(token,action,data={}){
   if(!actions.includes(action)||!data||typeof data!=='object'||Array.isArray(data))fail('INVALID_ACTION');
   await throttle(token,action);return api[action](token,data);
 }};
}
