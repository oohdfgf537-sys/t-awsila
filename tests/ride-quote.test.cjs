const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
function harness(path, options={}){
 const source=fs.readFileSync(path,'utf8');
 const start=source.indexOf('async function requestRide(){'),end=source.indexOf('/* رحلات المستخدم */',start);
 assert.ok(start>=0&&end>start);
 const create=new Function('user','profile','isAdminUser','el','start','end','selectedCar','window','fetch','confirm','alert','message','db','requirePassengerName','showLogin','showDriverSearch','startDriverSearchTimer','hideDriverSearch',
   'let currentRideListener=null,passengerSearchingRideRef=null;'+source.slice(start,end)+'\nreturn {requestRide,setUser:u=>{user=u}};');
 const calls=[],alerts=[],reads=[],confirmations=[],messages=[],nodes={requestButton:{disabled:false},app:{classList:{remove(){}}},pickupSearch:{value:'Pickup'},destinationSearch:{value:'Destination'},rideSearchStatus:{}};
 const user={uid:'mock-user',getIdToken:async()=>'mock-token'};
 const db={collection:name=>{assert.equal(name,'rides');return {doc:id=>{reads.push(id);return {id,onSnapshot(){return ()=>{}}}}}}}; // No client write method exists.
 let app;
 app=create(user,{role:options.role||'customer'},!!options.admin,id=>nodes[id],{lat:32,lng:13},{lat:33,lng:14},'standard',{},async(url,init)=>{
   const endpoint=url.split('/').at(-1);
   calls.push({endpoint,body:JSON.parse(init.body),authorization:init.headers.Authorization});
   if(endpoint==='quote'){
     if(options.switchAccount)app.setUser({...user,uid:'other'});
     return {ok:!options.quoteFailure,json:async()=>options.quoteFailure?{error:'Unavailable'}:options.quote||{quoteId:'trusted-quote',price:17,distance:8}};
   }
   return {ok:!options.createFailure,json:async()=>options.createFailure?{error:'ExpiredQuote'}:options.result||{rideId:'trusted-ride'}};
 },prompt=>{confirmations.push(prompt);return options.confirm!==false},msg=>alerts.push(msg),(_,msg)=>messages.push(msg),db,()=>true,()=>{},()=>{},()=>{},()=>{});
 return {...app,calls,alerts,reads,confirmations,messages,nodes};
}
for(const path of ['index.html','driver/index.html']){
 test(path+': uses server quote and only quote ID to create ride',async()=>{
   const h=harness(path);await h.requestRide();
   assert.deepEqual(h.calls,[{endpoint:'quote',body:{pickup:[32,13],destination:[33,14],carType:'standard'},authorization:'Bearer mock-token'},{endpoint:'create-ride',body:{quoteId:'trusted-quote',pickupName:'Pickup',destinationName:'Destination'},authorization:'Bearer mock-token'}]);
   assert.match(h.confirmations[0],/17/);assert.deepEqual(h.reads,['trusted-ride']);assert.equal(h.nodes.requestButton.disabled,false);
 });
 test(path+': cancelling confirmation never creates ride',async()=>{
   const h=harness(path,{confirm:false});await h.requestRide();assert.equal(h.calls.length,1);assert.equal(h.reads.length,0);
 });
 test(path+': invalid quote rejects before confirmation and creation',async()=>{
   for(const quote of [{quoteId:'x',price:0,distance:8},{quoteId:'',price:17,distance:8},{quoteId:'x',price:17,distance:-1}]){
      const h=harness(path,{quote});await h.requestRide();assert.equal(h.calls.length,1);assert.equal(h.confirmations.length,0);assert.equal(h.reads.length,0);
   }
 });
 test(path+': server failure has no direct Firestore fallback',async()=>{
   const h=harness(path,{createFailure:true});await h.requestRide();assert.equal(h.calls.length,2);assert.equal(h.reads.length,0);assert.match(h.messages.at(-1),/ExpiredQuote/);
   const q=harness(path,{quoteFailure:true});await q.requestRide();assert.equal(q.calls.length,1);assert.equal(q.reads.length,0);
 });
 test(path+': account change prevents ride creation',async()=>{
   const h=harness(path,{switchAccount:true});await h.requestRide();assert.equal(h.calls.length,1);assert.equal(h.confirmations.length,0);assert.equal(h.reads.length,0);
 });
 test(path+': concurrent clicks submit only one quote and create request',async()=>{
   const h=harness(path);await Promise.all([h.requestRide(),h.requestRide()]);assert.equal(h.calls.length,2);assert.equal(h.reads.length,1);
 });
 test(path+': drivers and admins cannot request a customer ride',async()=>{
   for(const options of [{role:'driver'},{admin:true}]){const h=harness(path,options);await h.requestRide();assert.equal(h.calls.length,0);}
 });
 test(path+': malformed ride ID is rejected before Firestore read',async()=>{
   const h=harness(path,{result:{rideId:'x/y'}});await h.requestRide();assert.equal(h.calls.length,2);assert.equal(h.reads.length,0);
 });
}
