/* Read-only live-map data selection. No database writes. */
(function(root,factory){
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;
 else root.jayekAdminMonitor=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
 function timestamp(value){
  try{return typeof value==="number"?value:typeof value?.toMillis==="function"?value.toMillis():NaN;}catch{return NaN;}
 }
 function freshPoint(value,now,maxAge){
  if(!value||!Number.isFinite(value.lat)||!Number.isFinite(value.lng)||Math.abs(value.lat)>90||Math.abs(value.lng)>180)return null;
  const updatedAt=timestamp(value.updatedAt);
  if(!Number.isFinite(updatedAt)||updatedAt<=0||now-updatedAt>maxAge||updatedAt>now+30000)return null;
  return {lat:value.lat,lng:value.lng,updatedAt};
 }
 function selectDrivers(users,rides,presence,now,isBanned){
  const active=new Map(rides.filter(r=>r.status==="accepted"&&r.driverId).map(r=>[r.driverId,r]));
  const points=new Map(presence.map(p=>[p.id,p]));
  return users.filter(d=>d.role==="driver"&&d.approved===true).map(d=>{
   const ride=active.get(d.id),p=points.get(d.id),banned=isBanned(d,now);
   let point=null,source=null;
   if(ride){point=freshPoint(ride.driverLocation,now,120000);if(point)source="ride";}
   else if(!banned&&d.driverAccepting===true&&p?.available===true){point=freshPoint(p,now,90000);if(point)source="presence";}
   const state=ride?(ride.rideStarted?"في رحلة":"مشغول"):banned?"محظور":d.driverAccepting===true?(point?"متاح":"يستقبل — الموقع غير محدث"):"متوقف";
   return {...d,point,source,state};
  });
 }
 return {freshPoint,selectDrivers};
});
