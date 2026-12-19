const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const html=fs.readFileSync('index.html','utf8');
const code=html.slice(html.indexOf('function parseDriverDebtMinor('),html.indexOf('async function openDriverDebtDialog('));
function setup({balance=2000,isAdminUser=true,role='driver',originalAmount=5000,eventExists=false}={}){
 const writes=[];
 const account={id:'driver',path:'users/driver'},event={id:'debt-new',path:'walletDebts/debt-new'};
 const db={collection:name=>({doc:id=>name==='users'?account:name==='walletDebts'?(id?{id,path:name+'/'+id}:event):{id,path:name+'/'+id}}),runTransaction:async callback=>callback({
  get:async ref=>ref===account?{exists:true,data:()=>({role,walletBalanceMinor:balance})}:ref.path==='walletDebts/original'?{exists:true,data:()=>({driverId:'driver',amountMinor:originalAmount})}:{exists:eventExists},
  update:(ref,data)=>writes.push({path:ref.path,data}),set:(ref,data)=>writes.push({path:ref.path,data})
 })};
 const ctx=vm.createContext({db,user:{uid:'admin'},isAdminUser,firebase:{firestore:{FieldValue:{serverTimestamp:()=>123}}}});
 vm.runInContext(code,ctx);return {ctx,writes};
}
test('parses dinar amounts exactly, Arabic numerals and fractions, rejects invalid amounts',()=>{
 const {ctx}=setup();
 for(const [input,expected] of [['10',1000],['٠٫٢٥',25],['١٢.٠٥',1205],['10000',1000000],['3.4',340]])assert.equal(ctx.parseDriverDebtMinor(input),expected);
 for(const input of ['-10','0','1e3','10.001','10000.01','Infinity','', '١٢,٣'])assert.equal(ctx.parseDriverDebtMinor(input),null);
});
test('administrative debt writes exact negative balance and authenticated audit in one transaction',async()=>{
 const {ctx,writes}=setup();
 assert.equal(await ctx.writeDriverDebt('driver',5000,'test',2000,'admin'),-3000);
 assert.equal(writes.length,2);
 assert.equal(writes[0].data.walletBalanceMinor,-3000);
 assert.equal(writes[0].data.lastWalletDebtId,'debt-new');
 assert.equal(writes[1].path,'walletDebts/debt-new');
 assert.equal(writes[1].data.actorUid,'admin');
 assert.equal(writes[1].data.balanceBeforeMinor,2000);
 assert.equal(writes[1].data.balanceAfterMinor,-3000);
});
test('cancellation restores the original amount to current balance and references original id',async()=>{
 const {ctx,writes}=setup({balance:-1000});
 assert.equal(await ctx.writeDriverDebt('driver',5000,'cancel',-1000,'admin','original'),4000);
 assert.equal(writes[0].data.lastWalletDebtReversalId,'original');
 assert.equal(writes[1].path,'walletDebtReversals/original');
 assert.equal(writes[1].data.amountMinor,5000);
});
test('client refuses stale balance, spoofed admin, empty reason, duplicate and wrong reversal',async()=>{
 for(const [opts,args] of [
  [{balance:2001},['driver',5000,'test',2000,'admin']],
  [{isAdminUser:false},['driver',5000,'test',2000,'admin']],
  [{},['driver',5000,'   ',2000,'admin']],
  [{eventExists:true},['driver',5000,'test',2000,'admin']],
  [{originalAmount:1000},['driver',5000,'test',2000,'admin','original']],
  [{role:'customer'},['driver',5000,'test',2000,'admin']],
  [{},['driver',5000,'test',2000,'wrong']]
 ]){const {ctx,writes}=setup(opts);await assert.rejects(ctx.writeDriverDebt(...args));assert.equal(writes.length,0);}
});
test('wallet listener only announces changed confirmed debt pointers after initial snapshot',()=>{
 const source=html.slice(html.indexOf('function startDriverWalletSync('),html.indexOf('function stopDriverTopupHistory('));
 let notify=0,onSnapshot;const profile={walletBalanceMinor:2000};
 const ctx=vm.createContext({user:{uid:'driver'},profile,driverWalletAllowed:()=>true,driverWalletUnsubscribe:null,driverWalletSyncUid:null,driverWalletSyncGeneration:0,driverWalletSyncMessage:'',stopDriverWalletSync(){},renderDriverWalletBalance(){},syncDriverBan(){},showFerrariNotice(){notify++;},db:{collection:()=>({doc:()=>({onSnapshot:(_,cb)=>{onSnapshot=cb;return ()=>{};}})})}});
 vm.runInContext(source,ctx);ctx.startDriverWalletSync();
 const snap=(balance,id,reverse='',metadata={})=>onSnapshot({metadata,exists:true,data:()=>({role:'driver',approved:true,walletBalanceMinor:balance,lastWalletDebtId:id,lastWalletDebtReversalId:reverse})});
 snap(2000,'old');assert.equal(notify,0);
 snap(-3000,'new','',{fromCache:true});assert.equal(profile.walletBalanceMinor,2000);
 snap(-3000,'new');assert.equal(profile.walletBalanceMinor,-3000);assert.equal(notify,1);
 snap(-3000,'new');assert.equal(notify,1);
 snap(2000,'new','new');assert.equal(notify,2);assert.equal(profile.walletBalanceMinor,2000);
});
