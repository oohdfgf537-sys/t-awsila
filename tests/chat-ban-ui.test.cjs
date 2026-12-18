const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
// Isolated offline tests of the actual UI functions; no production Firebase or account.
const helpers=html.slice(html.indexOf('function supportStatusLabel('),html.indexOf('function supportReplyLabel('));
const list=html.slice(html.indexOf('let supportListSubscription=null;'),html.indexOf('let supportChatCleanup=null;'));
const replyLabel=html.slice(html.indexOf('function supportReplyLabel('),html.indexOf('async function saveStaffReply('));
const chat=html.slice(html.indexOf('let supportChatCleanup=null;'),html.indexOf('function adminBack()'));
const bans=html.slice(html.indexOf('function banDurationLabel('),html.indexOf('async function openDriverBan('));
class Element{
 constructor(tag){this.tag=tag;this.style={};this.children=[];this.textContent='';this.value='';this.attributes={};}
 append(...children){this.children.push(...children);}
 appendChild(child){this.append(child);}
 replaceChildren(...children){this.children=children;}
 setAttribute(key,value){this.attributes[key]=value;}
 remove(){this.removed=true;}
}
function setup(admin){
 const root=new Element('body'),errors=[],callbacks={},metadata={fromCache:false,hasPendingWrites:false};let created=0;
 const query={orderBy(){return this;},onSnapshot(_,next,error){callbacks.messages=next;callbacks.messageError=error;return ()=>{};},async add(){created++;}};
 const ref={onSnapshot(_,next,error){callbacks.parent=next;callbacks.parentError=error;return ()=>{};},collection(){return query;}};
 const context=vm.createContext({document:{body:root,createElement:t=>new Element(t)},user:{uid:'test'},isAdminUser:admin,canSupervise:()=>false,setInterval:()=>1,clearInterval:()=>{},console:{warn:(...x)=>errors.push(x)},confirm:()=>true});
 vm.runInContext(helpers+chat,context);context.openSupportChat(ref,admin,'test');
 const overlay=root.children[0], [header,history,notice,form]=overlay.children;
 const ticket=(status,meta=metadata)=>callbacks.parent({metadata:meta,exists:true,data:()=>({status,subject:'Test',message:'Hello'})});
 const messages=()=>callbacks.messages({metadata,docs:[]});
 return {header,history,notice,form,ticket,messages,callbacks,context,created:()=>created,overlay};
}
for(const admin of [true,false])test('closed support UI is read-only for '+(admin?'staff':'owner'),async()=>{
 const ui=setup(admin);
 assert.equal(ui.form.style.display,'none');
 ui.ticket('pending');ui.messages();
 assert.match(ui.header.children[1].textContent,/جديد/);
 ui.ticket('processing');assert.match(ui.header.children[1].textContent,/قيد المراجعة/);
 assert.equal(ui.form.style.display,'flex');
 ui.ticket('resolved');assert.match(ui.header.children[1].textContent,/مكتمل/);
 assert.equal(ui.form.style.display,'none');
 assert.equal(ui.form.children[1].disabled,true);
 const end=ui.history.children.at(-1);
 assert.equal(end.children[1].textContent,'تم إغلاق المحادثة');
 assert.match(end.style.cssText,/align-self:center/);
 if(admin)assert.equal(ui.header.children[2].hidden,true);
 ui.form.children[0].value='attempted send';await ui.form.onsubmit({preventDefault(){}});
 assert.equal(ui.created(),0);
 ui.context.closeSupportChat();assert.equal(ui.overlay.removed,true);
});
test('cached state and listener failure never enable writes',()=>{
 const ui=setup(false);
 ui.ticket('pending',{fromCache:true,hasPendingWrites:false});ui.messages();
 assert.equal(ui.form.style.display,'none');
 ui.ticket('pending');assert.equal(ui.form.style.display,'flex');
 ui.callbacks.parentError(new Error('denied'));
 assert.equal(ui.form.style.display,'none');assert.equal(ui.history.children.length,0);
});
test('all four suspension durations and expiry display',()=>{
 const ctx=vm.createContext({Date});vm.runInContext(bans,ctx);
 const day=86400000,now=Date.now();
 for(const duration of [1,7,30]){
  const make=start=>({driverBanDays:duration,driverBanStartedAt:{toMillis:()=>start}});
  assert.equal(ctx.driverBanActive(make(now),now+day*duration-1),true);
  assert.equal(ctx.driverBanActive(make(now),now+day*duration),false);
 }
 assert.equal(ctx.driverBanActive({driverBanDays:-1},now+1e12),true);
 assert.equal(ctx.driverBanActive({driverBanDays:0}),false);
 assert.equal(ctx.driverBanActive({}),false);
});

test('first support reply updates parent and audit in one transaction; later replies do not overwrite history',async()=>{
 const writes=[],stamp=Symbol('server timestamp'),ref={id:'ticket',collection(){return {doc:()=>msg}}},msg={id:'message',set:async data=>writes.push(['owner',data])},audit={id:'event'};
 let status='pending';let oldReply='';
 const db={collection:()=>({doc:()=>audit}),runTransaction:async fn=>fn({get:async()=>({exists:true,data:()=>({status,reply:oldReply})}),update:(ref,data)=>writes.push(['update',ref,data]),set:(ref,data)=>writes.push(['set',ref,data])})};
 const ctx=vm.createContext({db,firebase:{firestore:{FieldValue:{serverTimestamp:()=>stamp}}}});
 vm.runInContext(helpers,ctx);
 const identity={name:'Verified',title:'Support'};
 await ctx.sendSupportChatMessage(ref,true,'staff','First reply',identity,()=>true);
 assert.equal(writes.length,2);
 assert.equal(writes[0][2].status,'processing');assert.equal(writes[0][2].reply,'First reply');
 assert.equal(writes[1][2].status,'processing');assert.equal(writes[1][2].actorUid,'staff');
 assert.equal(writes[0][2].updatedAt,writes[1][2].createdAt);
 writes.length=0;status='processing';oldReply='First reply';
 await ctx.sendSupportChatMessage(ref,true,'staff','Second reply',identity,()=>true);
 assert.equal(writes.length,1);assert.equal(writes[0][1],msg);assert.equal(writes[0][2].text,'Second reply');
 writes.length=0;status='pending';oldReply='Existing reply';
 await ctx.sendSupportChatMessage(ref,true,'staff','New reply',identity,()=>true);
 assert.equal(writes[0][1],msg);assert.equal(ctx.supportStatusLabel({status,reply:oldReply}),'قيد المراجعة');
 writes.length=0;oldReply='';
 await ctx.sendSupportChatMessage(ref,false,'owner','Follow-up',identity,()=>true);
 assert.equal(writes.length,1);assert.equal(writes[0][0],'owner');assert.equal(writes[0][1].senderRole,'owner');
 writes.length=0;status='resolved';
 await assert.rejects(ctx.sendSupportChatMessage(ref,true,'staff','Too late',identity,()=>true),/المحادثة مغلقة/);
 assert.equal(writes.length,0);
});
for(const mode of ['owner','admin','supervisor'])test('live status list reflects confirmed snapshots for '+mode,()=>{
 const box=new Element('div');let next,fail,stops=0,subscriptions=0;
 const query={where(...args){assert.equal(args[0],'ownerId');assert.equal(args[2],'test');return this;},limit(){return this;},onSnapshot(_,cb,err){subscriptions++;next=cb;fail=err;return ()=>stops++;}};
 const ctx=vm.createContext({user:{uid:'test'},isAdminUser:mode==='admin',profile:{role:mode},canSupervise:()=>mode==='supervisor',el:()=>box,document:{createElement:t=>new Element(t)},db:{collection:()=>query}});
 vm.runInContext(helpers+replyLabel+list,ctx);
 ctx.subscribeSupportList(mode);ctx.subscribeSupportList(mode);assert.equal(subscriptions,1);
 const push=(status,cache=false)=>next({metadata:{fromCache:cache,hasPendingWrites:false},docs:[{id:'t',data:()=>({subject:'A',message:'Help',status})}]});
 const label=()=>box.children[0].children[3].textContent;
 push('pending');assert.equal(label(),'الحالة: جديد');
 push('processing',true);assert.equal(label(),'الحالة: جديد');
 push('processing');assert.equal(label(),'الحالة: قيد المراجعة');
 push('resolved');assert.equal(label(),'الحالة: مكتمل');
 ctx.stopSupportList();assert.equal(stops,1);assert.equal(box.children.length,0);
 push('pending');assert.equal(box.children.length,0);
});
test('legacy first reply appears in correct chronological position',()=>{
 const ctx=vm.createContext({});vm.runInContext(helpers,ctx);
 const stamp=v=>({toMillis:()=>v});
 const rows=ctx.supportMessageTimeline({reply:'Staff reply',updatedAt:stamp(2)},[{text:'Owner follow-up',createdAt:stamp(1)},{text:'Later message',createdAt:stamp(3)}]);
 assert.equal(Array.from(rows,x=>x.text).join('|'),'Owner follow-up|Staff reply|Later message');
});
