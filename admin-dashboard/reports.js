/* Admin reports: read-only, bounded and based on committed Firestore records. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.jayekReports=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const MAX=2000;
 const dateFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Tripoli',year:'numeric',month:'2-digit',day:'2-digit'});
 function day(ms){const p=Object.fromEntries(dateFmt.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
 function millis(v){try{return typeof v?.toMillis==='function'?v.toMillis():v instanceof Date?v.getTime():NaN;}catch{return NaN;}}
 function range(days,now=Date.now()){
  if(![1,7,30].includes(days))throw Error('مدة غير صالحة');
  const today=day(now),end=Date.parse(today+'T00:00:00+02:00')+86400000,start=end-days*86400000;
  const keys=Array.from({length:days},(_,i)=>day(start+i*86400000));
  return {start,end,keys};
 }
 function positive(n){if(!Number.isSafeInteger(n)||n<0)throw Error('قيمة مالية غير صالحة');return n;}
 function safeAdd(a,b){const n=a+b;if(!Number.isSafeInteger(n))throw Error('إجمالي مالي خارج النطاق');return n;}
 function summarize(data,period){
  const {rides,ledger,debts,reversals,drivers,topups,withdrawals}=data;
  for(const x of Object.values(data))if(!Array.isArray(x)||x.length>MAX)throw Error('عدد السجلات يتجاوز حد التقرير؛ اختر مدة أقصر أو استخدم السجل الأصلي.');
  const chart=new Map(period.keys.map(k=>[k,{date:k,rides:0,completed:0,commission:0}]));
  const people=new Map(),counts={pending:0,accepted:0,completed:0,cancelled:0,other:0};
  const ensure=id=>{if(typeof id!=='string'||!id)return null;if(!people.has(id))people.set(id,{id,name:id,approved:null,assigned:0,completed:0,cancelled:0,active:0,commission:0,fare:0});return people.get(id);};
  let credit=0,debt=0,unknownBalance=0,commission=0,fare=0,added=0,reversed=0,topupPending=0,withdrawPending=0,withdrawReserved=0;
  for(const d of drivers){if(d.role!=='driver')continue;const p=ensure(d.id);if(!p)continue;p.name=d.driverName||d.fullName||d.name||d.email||d.id;p.approved=d.approved===true;
   const n=d.walletBalanceMinor;if(!Number.isSafeInteger(n)){unknownBalance++;continue;}credit=safeAdd(credit,Math.max(n,0));debt=safeAdd(debt,Math.max(-n,0));}
  const bucket=x=>{const t=millis(x.createdAt);if(!Number.isFinite(t)||t<period.start||t>=period.end)throw Error('تاريخ سجل غير صالح');return chart.get(day(t));};
  for(const x of rides){const b=bucket(x),k=Object.hasOwn(counts,x.status)?x.status:'other';counts[k]++;b.rides++;if(k==='completed')b.completed++;
   const p=ensure(x.driverId);if(p){if(p.name===p.id&&x.driverName)p.name=x.driverName;p.assigned++;if(k==='completed')p.completed++;if(k==='cancelled')p.cancelled++;if(k==='accepted')p.active++;}}
  for(const x of ledger){const b=bucket(x),c=positive(x.commissionMinor),f=positive(x.fareMinor);commission=safeAdd(commission,c);fare=safeAdd(fare,f);b.commission=safeAdd(b.commission,c);const p=ensure(x.driverId);if(p){p.commission=safeAdd(p.commission,c);p.fare=safeAdd(p.fare,f);}}
  for(const x of debts){bucket(x);added=safeAdd(added,positive(x.amountMinor));}
  for(const x of reversals){bucket(x);reversed=safeAdd(reversed,positive(x.amountMinor));}
  for(const x of topups){bucket(x);if(x.status==='pending')topupPending=safeAdd(topupPending,positive(x.amountMinor));}
  for(const x of withdrawals){bucket(x);if(x.status==='pending')withdrawPending=safeAdd(withdrawPending,positive(x.amountMinor));if(x.status==='reserved')withdrawReserved=safeAdd(withdrawReserved,positive(x.amountMinor));}
  return {counts,chart:[...chart.values()],people:[...people.values()],finance:{commission,fare,added,reversed,net:safeAdd(added,-reversed),credit,debt,unknownBalance,topupPending,withdrawPending,withdrawReserved}};
 }
 function filterPeople(rows,search='',sort='completed'){
  const q=String(search).trim().toLowerCase();
  const key=['completed','commission','cancelled','assigned'].includes(sort)?sort:'completed';
  return rows.filter(x=>!q||(x.name+' '+x.id).toLowerCase().includes(q)).sort((a,b)=>b[key]-a[key]||a.name.localeCompare(b.name,'ar'));
 }
 function filterLive(rows,search='',kind='all'){
  const q=String(search).trim().toLowerCase();
  return rows.filter(d=>(!q||[d.driverName,d.name,d.fullName,d.email,d.id].some(x=>String(x||'').toLowerCase().includes(q)))&&(kind==='all'||(kind==='mapped'&&d.point)||(kind==='available'&&d.source==='presence')||(kind==='ride'&&['مشغول','في رحلة'].includes(d.state))||(kind==='missing'&&!d.point)));
 }
 return {MAX,day,range,summarize,filterPeople,filterLive};
});
