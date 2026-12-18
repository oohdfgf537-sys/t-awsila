const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
// Isolated offline tests of the actual UI functions; no production Firebase or account.
const chat=html.slice(html.indexOf('let supportChatCleanup=null;'),html.indexOf('function adminBack()'));
const bans=html.slice(html.indexOf('function banDurationLabel('),html.indexOf('async function openDriverBan('));
class Element{
 constructor(tag){this.tag=tag;this.style={};this.children=[];this.textContent='';this.value='';this.attributes={};}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;}
 setAttribute(key,value){this.attributes[key]=value;}
 remove(){this.removed=true;}
}
function setup(admin){
 const root=new Element('body'),errors=[],callbacks={},metadata={fromCache:false,hasPendingWrites:false};let created=0;
 const query={orderBy(){return this;},onSnapshot(_,next,error){callbacks.messages=next;callbacks.messageError=error;return ()=>{};},async add(){created++;}};
 const ref={onSnapshot(_,next,error){callbacks.parent=next;callbacks.parentError=error;return ()=>{};},collection(){return query;}};
 const context=vm.createContext({document:{body:root,createElement:t=>new Element(t)},user:{uid:'test'},isAdminUser:admin,canSupervise:()=>false,setInterval:()=>1,clearInterval:()=>{},console:{warn:(...x)=>errors.push(x)},confirm:()=>true});
 vm.runInContext(chat,context);context.openSupportChat(ref,admin,'test');
 const overlay=root.children[0], [header,history,notice,form]=overlay.children;
 const ticket=(status,meta=metadata)=>callbacks.parent({metadata:meta,exists:true,data:()=>({status,subject:'Test',message:'Hello'})});
 const messages=()=>callbacks.messages({metadata,docs:[]});
 return {header,history,notice,form,ticket,messages,callbacks,context,created:()=>created,overlay};
}
for(const admin of [true,false])test('closed support UI is read-only for '+(admin?'staff':'owner'),async()=>{
 const ui=setup(admin);
 assert.equal(ui.form.style.display,'none');
 ui.ticket('pending');ui.messages();
 assert.equal(ui.form.style.display,'flex');
 ui.ticket('resolved');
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
