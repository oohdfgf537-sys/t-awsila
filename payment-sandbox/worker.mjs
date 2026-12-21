// JAYEK: sandbox only. No production wallet paths or write credentials.
const PROD = 'tawsila-53870';
const EZONE = 'https://test.ezonepay.ly';
const GOOGLE = 'https://firestore.googleapis.com/v1/';
const UID = /^ferrari-phone-[a-f0-9]{64}$/;
const PROOF = /^JAYEK-PROOF-[a-f0-9]{32}$/;
const ORDER = /^JAYEK-SBX-[a-f0-9]{32}$/;
const TEST_METHOD_NAME = 'ون باي - تجريبي';
const TEST_PROJECT = 'jayek-payment-sandbox-2026';
const WEBHOOK_URL = 'https://jayek-payment.oohdfgf537.workers.dev/webhook/ezone';
const AMOUNTS = new Set([3000,5000,10000,20000]);
const RATE_LIMITS = Object.freeze({create:[1,5],verify:[6,120],balance:[15,300],recover:[4,30]});
const EDGE_ROUTES = new Set(['/sandbox/status','/sandbox/methods','/sandbox/preflight','/sandbox/audit-26982','/sandbox/audit-order','/sandbox/audit-expired-order','/sandbox/archive-expired-order','/sandbox/proof-create','/sandbox/proof-verify','/sandbox/proof-wallet','/sandbox/recover','/sandbox/create','/sandbox/verify','/sandbox/balance','/webhook/ezone']);
const edgeConfigured=e=>typeof e.PAYMENT_EDGE_LIMITER?.limit==='function';
const phoneApproved=e=>e.EZONE_TEST_PHONE_APPROVED==='true';
const enc = new TextEncoder();
class Fault extends Error { constructor(code,status=400){super(code);this.status=status;} }
const fail=(code,status)=>{throw new Fault(code,status);};
const positiveId=n=>Number.isSafeInteger(n)&&n>0;
const money=(n)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n*100-Math.round(n*100))<1e-7?Math.round(n*100):null;
const b64 = bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const url64 = bytes=>b64(bytes).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const bytes64 = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const json64=v=>url64(enc.encode(JSON.stringify(v)));
function config(e,diagnostic=false){
  if((diagnostic?e.SANDBOX_ENABLED!=='false':e.SANDBOX_ENABLED!=='true')||e.EZONE_BASE_URL!==EZONE||
    !e.EZONE_API_KEY||!e.EZONE_WEBHOOK_SECRET||!e.FIREBASE_WEB_API_KEY||
    e.SANDBOX_FIREBASE_PROJECT!==TEST_PROJECT||
    e.SANDBOX_FIREBASE_PROJECT===PROD||!e.SANDBOX_SERVICE_ACCOUNT_JSON||
    !UID.test(e.PILOT_DRIVER_UID||'')||!/^09[0-9]{8}$/.test(e.EZONE_TEST_CUSTOMER_PHONE||'')||
    e.APP_ORIGIN!=='https://oohdfgf537-sys.github.io')fail('SANDBOX_DISABLED',503);
  if(!diagnostic&&(!edgeConfigured(e)||!phoneApproved(e)))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
}
// Approximate Cloudflare per-location abuse limiter before upstream calls.
async function edgeLimit(req,e,path){
  if(!EDGE_ROUTES.has(path)||req.method!=='POST'||!edgeConfigured(e))return;
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||ip.length>64)fail('EDGE_IDENTITY_UNAVAILABLE',503);
  let allowed;
  try{
    // Global path bucket plus IP bucket; no secrets, tokens or UIDs in keys.
    for(const key of ['jayek-payment:path:'+path,'jayek-payment:ip:'+path+':'+ip]){
      allowed=await e.PAYMENT_EDGE_LIMITER.limit({key});
      if(allowed?.success!==true)break;
    }
  }catch{fail('EDGE_LIMIT_UNAVAILABLE',503);}
  if(allowed?.success!==true)fail('RATE_LIMITED',429);
}
// Only canonical error categories may leave the Worker; never raw Google payloads.
async function requestJSON(url,options={},identityDiagnostic=false){
  let r;
  try{r=await fetch(url,{...options,redirect:'manual',signal:AbortSignal.timeout(12000)});}catch{fail('UPSTREAM_UNAVAILABLE',502);}
  if(!r.ok){
    let identityError=null;
    if(identityDiagnostic){
      try{
        const j=await r.json(),err=j?.error;
        const message=typeof err?.message==='string'?err.message.split(' : ')[0]:'';
        const reasons=Array.isArray(err?.details)?err.details.map(d=>d?.reason):[];
        if(['INVALID_ID_TOKEN','TOKEN_EXPIRED','USER_NOT_FOUND','USER_DISABLED'].includes(message))identityError='AUTH_TOKEN_REJECTED';
        else if(['API_KEY_INVALID','API_KEY_HTTP_REFERRER_BLOCKED','API_KEY_SERVICE_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','SERVICE_DISABLED','PROJECT_NOT_FOUND','CONFIGURATION_NOT_FOUND'].some(x=>message===x||reasons.includes(x)))identityError='AUTH_KEY_CONFIGURATION';
      }catch{}
    }
    return {status:r.status,data:null,identityError};
  }
  try{return {status:r.status,data:await r.json()};}catch{fail('INVALID_UPSTREAM_RESPONSE',502);}
}
function bearer(token){return {Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json'};}
async function driver(req,e,diagnostic=false){
  // Keep payment route errors generic; only status checks return fixed step codes.
  const reject=(detail,code,status)=>fail(diagnostic?detail:code,status);
  const m=/^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.get('Authorization')||'');
  if(!m||m[1].length>8192)reject('AUTH_TOKEN_MISSING','UNAUTHORIZED',401);
  const token=m[1];
  const a=await requestJSON('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(e.FIREBASE_WEB_API_KEY),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})},diagnostic);
  if(a.status!==200){
    if(diagnostic&&a.identityError==='AUTH_KEY_CONFIGURATION')fail('AUTH_KEY_CONFIGURATION',503);
    if(diagnostic&&[403,429,500,502,503,504].includes(a.status)&&a.identityError!=='AUTH_TOKEN_REJECTED')fail('AUTH_LOOKUP_UNAVAILABLE',503);
    reject(a.identityError||'AUTH_LOOKUP_REJECTED','UNAUTHORIZED',401);
  }
  const u=a.data?.users?.[0],uid=u?.localId;
  if(!Array.isArray(a.data?.users)||a.data.users.length!==1||!UID.test(uid||''))reject('AUTH_ACCOUNT_INVALID','UNAUTHORIZED',401);
  if(u.disabled)reject('AUTH_ACCOUNT_DISABLED','UNAUTHORIZED',401);
  if(uid!==e.PILOT_DRIVER_UID)reject('PILOT_UID_MISMATCH','UNAUTHORIZED',401);
  // Existing rules validate the Firebase ID token and custom sign-in provider.
  // Keep the same user credential and field masks; no admin/service account fallback.
  const base=GOOGLE+'projects/'+PROD+'/databases/(default)/documents/';
  const [p,staff]=await Promise.all([requestJSON(base+'users/'+uid+'?mask.fieldPaths=role&mask.fieldPaths=approved',{headers:bearer(token)}),requestJSON(base+'admins/'+uid+'?mask.fieldPaths=role',{headers:bearer(token)})]);
  if(p.status!==200)reject(p.status===404?'DRIVER_PROFILE_NOT_FOUND':'DRIVER_PROFILE_READ_FAILED','DRIVER_NOT_ELIGIBLE',403);
  if(p.data?.fields?.role?.stringValue!=='driver'||p.data?.fields?.approved?.booleanValue!==true)reject('DRIVER_PROFILE_NOT_APPROVED','DRIVER_NOT_ELIGIBLE',403);
  if(staff.status!==404)reject(staff.status===200?'STAFF_ACCOUNT_PRESENT':'STAFF_CHECK_FAILED','DRIVER_NOT_ELIGIBLE',403);
  return uid;
}
async function oauth(e){
  let key;
  try{key=JSON.parse(e.SANDBOX_SERVICE_ACCOUNT_JSON);}catch{fail('SANDBOX_CONFIG_INVALID',503);}
  if(key.project_id!==e.SANDBOX_FIREBASE_PROJECT||
    !key.client_email?.endsWith('@'+e.SANDBOX_FIREBASE_PROJECT+'.iam.gserviceaccount.com')||
    typeof key.private_key!=='string')fail('SANDBOX_CONFIG_INVALID',503);
  const now=Math.floor(Date.now()/1000);
  const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+json64({iss:key.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+600});
  const pem=key.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
  const privateKey=await crypto.subtle.importKey('pkcs8',bytes64(pem),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const assertion=unsigned+'.'+url64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',privateKey,enc.encode(unsigned)));
  const r=await requestJSON('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if(r.status!==200||!r.data?.access_token)fail('SANDBOX_STORAGE_UNAVAILABLE',503);
  return r.data.access_token;
}
const fields=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==='number'?{integerValue:String(v)}:{stringValue:v}]));
const unpack=o=>Object.fromEntries(Object.entries(o.fields||{}).map(([k,v])=>[k,'integerValue'in v?Number(v.integerValue):v.stringValue]));
export function storeFor(project,token,send=requestJSON){
  if(!/^jayek-payment-sandbox-[a-z0-9-]+$/.test(project)||project===PROD)fail('SANDBOX_CONFIG_INVALID',503);
  const root='projects/'+project+'/databases/(default)/documents';
  const path=(c,id)=>{
    if(!['sandboxOrders','sandboxWallets','sandboxReceipts','sandboxRateLimits','sandboxProofOrders','sandboxProofReceipts'].includes(c)||!/^[A-Za-z0-9-]+$/.test(id))fail('INVALID_STORAGE_PATH',500);
    return root+'/'+c+'/'+id;
  };
  async function get(c,id){
    const r=await send(GOOGLE+path(c,id),{headers:bearer(token)});
    if(r.status===404)return null;
    if(r.status!==200||!r.data?.updateTime)fail('SANDBOX_STORAGE_UNAVAILABLE',503);
    return {data:unpack(r.data),version:r.data.updateTime};
  }
  function write(c,id,data,old){return {update:{name:path(c,id),fields:fields(data)},currentDocument:old?{updateTime:old.version}:{exists:false}};}
  async function commit(writes){
    const r=await send(GOOGLE+root+':commit',{method:'POST',headers:bearer(token),body:JSON.stringify({writes})});
    if(r.status===200)return true;
    if([409,400,412].includes(r.status))return false;
    fail('SANDBOX_STORAGE_UNAVAILABLE',503);
  }
  return {get,write,commit};
}
// Atomic per-driver fixed UTC minute/day counters in the isolated sandbox.
export async function consumeRate(s,uid,action,now=Date.now()){
  if(!UID.test(uid)||!Object.hasOwn(RATE_LIMITS,action))fail('INVALID_RATE_SCOPE',500);
  const [minuteLimit,dayLimit]=RATE_LIMITS[action],minute=Math.floor(now/60000),day=Math.floor(now/86400000);
  const key=uid+'-'+action;
  for(let i=0;i<5;i++){
    const old=await s.get('sandboxRateLimits',key),d=old?.data;
    if(d&&(![d.minute,d.day,d.minuteCount,d.dayCount].every(Number.isSafeInteger)||
      d.minuteCount<0||d.dayCount<0||d.minute>minute||d.day>day))fail('INVALID_RATE_STATE',503);
    const mc=d?.minute===minute?d.minuteCount:0,dc=d?.day===day?d.dayCount:0;
    if(mc>=minuteLimit||dc>=dayLimit)fail('RATE_LIMITED',429);
    if(await s.commit([s.write('sandboxRateLimits',key,{minute,day,minuteCount:mc+1,dayCount:dc+1},old)]))return;
  }
  fail('RETRY_REQUIRED',503);
}
function provider(e){
  return async(path,body)=>{
    const r=await requestJSON(EZONE+path,{method:body?'POST':'GET',headers:{'X-API-Key':e.EZONE_API_KEY,Accept:'application/json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(r.status!==200&&r.status!==201)fail('PROVIDER_UNAVAILABLE',502);
    return r.data;
  };
}
export async function testMethod(api){
  const rows=await api('/LookUp/paymentMethods');
  if(!Array.isArray(rows))fail('TEST_METHOD_UNVERIFIED',503);
  const found=rows.filter(x=>x?.name===TEST_METHOD_NAME&&x.isOnline===true&&positiveId(x.id));
  if(found.length!==1)fail('TEST_METHOD_UNVERIFIED',503);
  return found[0].id;
}
// Display-only provider catalog. Never returns a checkout link or enables a method.
export function displayLogo(value){
  if(typeof value!=='string'||value.length>512)return null;
  try{
    const u=new URL(value);
    return u.origin==='https://cdn.ezone.ly'&&!u.username&&!u.password&&!u.search&&!u.hash&&
      /^\/assets\/icons\/payment\/[A-Za-z0-9._-]+\.(?:webp|png|jpe?g|svg)$/i.test(u.pathname)?u.href:null;
  }catch{return null;}
}
export function displayMethods(rows){
  if(!Array.isArray(rows)||rows.length>100)fail('INVALID_METHOD_CATALOG',502);
  const result=[],seen=new Set();
  for(const row of rows){
    if(row?.isOnline!==true||!positiveId(row.id)||typeof row.name!=='string'||!row.name.trim()||row.name.length>100||seen.has(row.id))continue;
    seen.add(row.id);
    result.push({id:row.id,name:row.name.trim(),logoUrl:displayLogo(row.logoUrl??row.paymentMethodLogo),displayOnly:true});
  }
  return result;
}
// The live diagnostic for link 27018 showed a full merchant catalog with
// explicit isIncluded booleans. v1.4.0 does not define that response field;
// the multi-entry path stays disabled until its semantics are confirmed.
function includedRestriction(link,methodId,catalog){
  const rows=link?.paymentMethods;
  if(!Array.isArray(rows)||rows.length<1||rows.length>100||!Array.isArray(catalog)||
    catalog.length!==rows.length||!positiveId(methodId))return false;
  const known=new Map();
  for(const c of catalog){
    if(!positiveId(c?.id)||typeof c.name!=='string'||known.has(c.id))return false;
    known.set(c.id,c);
  }
  const seen=new Set();
  for(const row of rows){
    const c=known.get(row?.id);
    if(!c||seen.has(row.id)||typeof row.isIncluded!=='boolean'||
      row.isIncluded!==(row.id===methodId)||row.isOnline!==c.isOnline||
      typeof row.isOnline!=='boolean'||row.name!==c.name)return false;
    // Conflicting aliases are rejected instead of guessing precedence.
    if(Object.hasOwn(row,'IsIncluded')&&row.IsIncluded!==row.isIncluded)return false;
    if(row.id===methodId&&(row.name!==TEST_METHOD_NAME||row.isOnline!==true))return false;
    seen.add(row.id);
  }
  return seen.has(methodId);
}
function restrictedLink(link,methodId,catalog,confirmed=false){
  const rows=link?.paymentMethods;
  if(!Array.isArray(rows)||!rows.length)return false;
  if(rows.length===1){
    const row=rows[0];
    if(row?.id!==methodId||(row.name!==undefined&&row.name!==TEST_METHOD_NAME))return false;
    if(Object.hasOwn(row,'isIncluded')&&row.isIncluded!==true)return false;
    if(Object.hasOwn(row,'IsIncluded')&&row.IsIncluded!==true)return false;
    if(Object.hasOwn(row,'isOnline')&&row.isOnline!==true)return false;
    return true;
  }
  return confirmed===true&&includedRestriction(link,methodId,catalog);
}
const includedConfirmed=e=>e.EZONE_INCLUDED_FLAGS_CONFIRMED==='true';
// v1.4.0 documents IncludedPaymentMethods on the request, but does not
// define selection flags on PaymentMethodsResponseDto. Never infer an
// allowlist from those undocumented fields or from the merchant catalog.
const METHOD_DIAGNOSTIC_FIELDS=[
  'isEnabled','enabled','isActive','active','isSelected','selected',
  'isIncluded','included','isExcluded','excluded','isAvailable','available',
  'isAllowed','allowed','isOnline','online','isDisabled','disabled',
  'isChecked','checked','isVisible','visible','isRestricted','restricted'
];
function diagnosticFlags(row){
  if(!row||typeof row!=='object'||Array.isArray(row))return {};
  const result={};
  for(const field of METHOD_DIAGNOSTIC_FIELDS){
    for(const key of [field,field[0].toUpperCase()+field.slice(1)]){
      if(Object.hasOwn(row,key))result[key]=typeof row[key]==='boolean'?row[key]:'non-boolean';
    }
  }
  return result;
}
function diagnosticIds(row,key,methodId){
  if(!Object.hasOwn(row??{},key))return undefined;
  const list=row[key];
  if(!Array.isArray(list)||list.length>100||!list.every(positiveId))return {valid:false};
  return {valid:true,count:list.length,containsExpected:list.includes(methodId),onlyExpected:list.length===1&&list[0]===methodId};
}
export function methodDiagnostics(link,methodId,catalog,confirmed=false){
  const rows=link?.paymentMethods;
  const valid=Array.isArray(rows),bounded=valid&&rows.length<=100;
  const catalogBounded=Array.isArray(catalog)&&catalog.length<=100;
  const catalogIds=new Set(catalogBounded?catalog.filter(x=>positiveId(x?.id)).map(x=>x.id):[]);
  const ids=bounded?rows.filter(x=>positiveId(x?.id)).map(x=>x.id):[];
  const unique=ids.length===new Set(ids).size;
  const allIdsValid=bounded&&ids.length===rows.length&&unique;
  const exactCatalogSet=allIdsValid&&catalogBounded&&ids.length===catalogIds.size&&ids.every(id=>catalogIds.has(id));
  const entries=bounded?rows.map(row=>({
    id:positiveId(row?.id)?row.id:null,
    expectedId:row?.id===methodId,
    expectedName:row?.name===TEST_METHOD_NAME,
    inMerchantCatalog:catalogBounded&&catalogIds.has(row?.id),
    flags:diagnosticFlags(row)
  })):[];
  const declaredLists={};
  for(const key of ['includedPaymentMethods','IncludedPaymentMethods','excludedPaymentMethods','ExcludedPaymentMethods']){
    const evidence=diagnosticIds(link,key,methodId);
    if(evidence!==undefined)declaredLists[key]=evidence;
  }
  return {
    result:restrictedLink(link,methodId,catalog,confirmed)?(rows.length===1?'single-expected-method':'included-only-expected-method'):
      !valid?'missing-method-list':!bounded?'oversized-method-list':
      !allIdsValid?'invalid-or-duplicate-method-ids':
      rows.length===0?'empty-method-list':
      rows.length>1?'multiple-methods-unverified':'unexpected-method',
    expectedMethodId:methodId,merchantCatalogCount:catalogBounded?catalog.length:null,
    detailMatchesMerchantCatalog:exactCatalogSet,expectedIdCount:ids.filter(id=>id===methodId).length,
    entries,declaredLists,
    includedFlagsMatch:includedRestriction(link,methodId,catalog),
    selectionFlagsAuthoritative:confirmed===true
  };
}
function validLink(link){
  try{const u=new URL(link);return u.origin==='https://dlink.ezonepay.ly'&&!u.username&&!u.password&&/^\/[A-Za-z0-9_-]+$/.test(u.pathname)&&!u.search&&!u.hash;}catch{return false;}
}
// Local timestamps in the provider's text response have no documented zone.
// Accept an unzoned expiry only if its UTC wall-clock representation matches
// the exact expiry requested; never add/subtract a timezone offset by guesswork.
export function expiryCheck(value,expected){
  if(typeof value!=='string'||!Number.isSafeInteger(expected))return 'missing';
  const zoned=/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  const unzoned=/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?$/.test(value);
  if(!zoned&&!unzoned)return 'invalid';
  const parsed=Date.parse(value.replace(' ','T')+(unzoned?'Z':''));
  if(!Number.isFinite(parsed)||Math.abs(parsed-expected)>2000)return unzoned?'ambiguous-zone':'mismatch';
  return zoned?'explicit-offset-match':'utc-wall-clock-match';
}
function orderMatches(link,id,o,linkId){
  return positiveId(link?.id)&&link.id===linkId&&link.orderReference===id&&money(link.amount)===o.amountMinor&&link.currency==='LYD'&&validLink(link.link);
}
function usageRestricted(link){return link?.maxUsageCount===1||link?.maxUsageCount==='1';}
async function inspectOrder(id,uid,s,api,providedId,now=Date.now(),diagnostic=false,confirmed=false){
  if(!ORDER.test(id||''))fail('INVALID_ORDER');
  const found=await s.get('sandboxOrders',id),o=found?.data;
  if(!o||o.uid!==uid)fail('ORDER_NOT_FOUND',404);
  if(!['creating','pending','credited','expired-archived'].includes(o.status)||!AMOUNTS.has(o.amountMinor)||o.currency!=='LYD'||!positiveId(o.paymentMethodId)||!Number.isSafeInteger(o.createdAt)||!Number.isSafeInteger(o.expiresAt)||o.expiresAt!==o.createdAt+3600000)fail('INVALID_ORDER_STATE',409);
  let linkId=o.linkId??o.providerLinkId??o.archivedProviderLinkId??providedId;
  if(providedId!==undefined&&(!positiveId(providedId)||linkId!==providedId))fail('PROVIDER_LINK_MISMATCH',409);
  if(!positiveId(linkId)){
    // Documented listing supports exact amount but not order reference.
    // Bound pagination; only a unique exact reference is accepted.
    const matches=[];let complete=false;
    for(let page=1;page<=5;page++){
      const rows=await api('/payment-link/list?PageNumber='+page+'&PageSize=50&ExactAmount='+o.amountMinor/100);
      if(!Array.isArray(rows?.items)||rows.items.length>50||typeof rows.hasNext!=='boolean'||rows.pageNumber!==page)fail('PROVIDER_LIST_UNVERIFIED',503);
      for(const row of rows.items)if(row?.orderReference===id)matches.push(row);
      if(!rows.hasNext){complete=true;break;}
    }
    if(!complete||matches.length!==1||!positiveId(matches[0]?.id))fail('PROVIDER_LINK_NOT_UNIQUE',503);
    linkId=matches[0].id;
  }
  const detail=await api('/payment-link/'+linkId),catalog=await api('/LookUp/paymentMethods'),currentMethod=await testMethod(async()=>catalog);
  const details={
    orderState:o.status,linkId,referenceMatches:detail?.orderReference===id,
    exactLinkMatches:orderMatches(detail,id,o,linkId),
    catalogMethodMatches:currentMethod===o.paymentMethodId,
    methodRestricted:restrictedLink(detail,o.paymentMethodId,catalog,confirmed),
    methodCount:Array.isArray(detail?.paymentMethods)?detail.paymentMethods.length:null,
    methodEntryHasId:positiveId(detail?.paymentMethods?.[0]?.id),
    methodEntryHasName:typeof detail?.paymentMethods?.[0]?.name==='string',
    ...(diagnostic?{methodDiagnostics:methodDiagnostics(detail,o.paymentMethodId,catalog,confirmed)}:{}),
    singleUse:usageRestricted(detail),
    unused:detail?.currentUsageCount===0&&money(detail?.totalAmountPaid)===0,
    enabled:detail?.isEnabled===true,
    expiry:expiryCheck(detail?.expiresAt,o.expiresAt),
    expired:now>=o.expiresAt
  };
  const safe=details.exactLinkMatches&&details.catalogMethodMatches&&details.methodRestricted&&details.singleUse&&details.unused&&details.enabled&&['explicit-offset-match','utc-wall-clock-match'].includes(details.expiry)&&!details.expired;
  return {found,detail,details,safe};
}
export async function auditOrder(id,uid,s,api,linkId,now,confirmed=false){
  const x=await inspectOrder(id,uid,s,api,linkId,now,true,confirmed);
  return {success:true,orderId:id,checks:x.details,recoverable:x.safe&&x.found.data.status==='creating',diagnosticOnly:true,walletCredited:false,sandboxEnabled:false};
}
// Read successful transactions only. A zero count is an observation, NOT
// authorization to release the pilot lock, credit a wallet or create a link.
export async function auditExpiredOrder(id,uid,s,api,linkId,now=Date.now(),confirmed=false){
  if(!positiveId(linkId))fail('INVALID_LINK_ID');
  const x=await inspectOrder(id,uid,s,api,linkId,now,true,confirmed),o=x.found.data;
  if(!x.details.exactLinkMatches||!['explicit-offset-match','utc-wall-clock-match'].includes(x.details.expiry))fail('PROVIDER_ORDER_MISMATCH',409);
  if(!x.details.expired)fail('ORDER_NOT_EXPIRED',409);
  const page=await api('/payment-link/'+linkId+'/transactions?PageNumber=1&PageSize=10');
  // Documented pagination must be internally consistent. No assumption that
  // an absent field or upstream error means an empty result.
  const total=page?.totalItems,items=page?.items;
  const paginationValid=Array.isArray(items)&&Number.isSafeInteger(total)&&total>=0&&
    items.length===Math.min(total,10)&&page.pageNumber===1&&page.pageSize===10&&
    page.hasNext===(total>10)&&page.hasPrevious===false&&
    (page.totalPages===Math.ceil(total/10)||(total===0&&page.totalPages===1));
  const after=await api('/payment-link/'+linkId),latest=await s.get('sandboxOrders',id);
  const stable=orderMatches(after,id,o,linkId)&&after.link===x.detail.link&&
    after.isEnabled===x.detail.isEnabled&&after.maxUsageCount===x.detail.maxUsageCount&&
    after.currentUsageCount===x.detail.currentUsageCount&&
    money(after.totalAmountPaid)===money(x.detail.totalAmountPaid)&&
    expiryCheck(after.expiresAt,o.expiresAt)===x.details.expiry&&
    latest?.version===x.found.version&&latest?.data?.status===o.status;
  const zeroUsage=after?.currentUsageCount===0&&money(after?.totalAmountPaid)===0;
  const single=!!(paginationValid&&total===1),t=single?items[0]:null;
  const paidAt=Date.parse(t?.paidAt);
  const transactionMatches=single&&positiveId(t?.id)&&money(t.amount)===o.amountMinor&&
    t.currency===o.currency&&String(t.paymentType).toLowerCase()==='online'&&
    t.paymentMethodName===TEST_METHOD_NAME&&Number.isFinite(paidAt)&&
    paidAt>=o.createdAt-60000&&paidAt<=o.expiresAt+60000;
  let result='review-required';
  if(!paginationValid)result='pagination-unverified';
  else if(!stable)result='snapshot-changed';
  else if(total===0&&zeroUsage&&['creating','pending','expired-archived'].includes(o.status))result='no-successful-transactions-observed';
  else if(total===0)result='payment-state-inconsistent';
  else if(total>1)result='multiple-successful-transactions';
  else result=transactionMatches?'matching-successful-transaction-review-required':'transaction-mismatch';
  return {success:paginationValid&&stable,orderId:id,linkId,orderState:o.status,expired:true,
    expectedAmountMinor:o.amountMinor,currency:o.currency,methodRestricted:x.details.methodRestricted,
    transactionAudit:{result,paginationValid,snapshotStable:stable,successfulTransactionCount:paginationValid?total:null,
      zeroUsage,transactionMatches:!!transactionMatches},
    diagnosticOnly:true,manualReviewRequired:true,recoverable:false,newOrderAuthorized:false,walletCredited:false,sandboxEnabled:false};
}
// Explicit operator approval of this exact expired order must be recorded
// only after the provider confirms no pending or subsequently payable
// transaction. Zero successful transactions alone cannot authorize archival.
// Keep the driver pilot lock pointing to the original order; no new link
// may be created by this endpoint or as a side effect of archival.
export async function archiveExpiredOrder(id,uid,s,api,linkId,approvedOrder,now=Date.now()){
  if(!ORDER.test(id||'')||!positiveId(linkId))fail('INVALID_ORDER');
  if(approvedOrder!==id)fail('ARCHIVE_APPROVAL_REQUIRED',409);
  const before=await s.get('sandboxOrders',id);
  if(!before||before.data.uid!==uid)fail('ORDER_NOT_FOUND',404);
  if(!['creating','pending','expired-archived'].includes(before.data.status))fail('INVALID_ORDER_STATE',409);
  const lockId='pilot-'+uid,lock=await s.get('sandboxOrders',lockId);
  if(!lock||lock.data.uid!==uid||lock.data.orderId!==id)fail('PILOT_LOCK_MISMATCH',409);
  const audit=await auditExpiredOrder(id,uid,s,api,linkId,now);
  if(!audit.success||audit.transactionAudit.result!=='no-successful-transactions-observed')fail('ARCHIVE_RECONCILIATION_REQUIRED',409);
  const latest=await s.get('sandboxOrders',id),currentLock=await s.get('sandboxOrders',lockId);
  if(!latest||latest.version!==before.version||!currentLock||currentLock.version!==lock.version)fail('ORDER_CONFLICT',409);
  if(latest.data.status==='expired-archived'){
    if(latest.data.archivedProviderLinkId!==linkId)fail('PROVIDER_LINK_MISMATCH',409);
    return {success:true,orderId:id,status:'expired-archived',duplicate:true,pilotLockRetained:true,newOrderAuthorized:false,walletCredited:false,sandboxEnabled:false};
  }
  if(!await s.commit([
    s.write('sandboxOrders',id,{...latest.data,status:'expired-archived',archivedProviderLinkId:linkId,archivedAt:now},latest),
    s.write('sandboxOrders',lockId,currentLock.data,currentLock)
  ]))fail('ORDER_CONFLICT',409);
  return {success:true,orderId:id,status:'expired-archived',duplicate:false,pilotLockRetained:true,newOrderAuthorized:false,walletCredited:false,sandboxEnabled:false};
}
export async function recoverOrder(id,uid,s,api,linkId,now,confirmed=false){
  const x=await inspectOrder(id,uid,s,api,linkId,now,false,confirmed);
  if(x.details.expired||x.found.data.status==='expired-archived')return {status:'expired',orderId:id};
  if(!x.safe)fail('RECOVERY_LINK_UNVERIFIED',503);
  const o=x.found.data;
  if(o.status==='credited')fail('ORDER_ALREADY_CREDITED',409);
  if(o.status==='creating'){
    const next={...o,status:'pending',linkId:x.detail.id,link:x.detail.link};
    if(!await s.commit([s.write('sandboxOrders',id,next,x.found)]))fail('ORDER_CONFLICT',409);
  }else if(o.linkId!==x.detail.id||o.link!==x.detail.link)fail('PROVIDER_LINK_MISMATCH',409);
  return {status:'pending',orderId:id,link:x.detail.link,amountMinor:o.amountMinor,currency:'LYD'};
}
export async function createOrder(uid,amountMinor,s,api,phone,singlePilot=false,confirmed=false,rolloverOrderId=null){
  if(!UID.test(uid)||!AMOUNTS.has(amountMinor))fail('INVALID_AMOUNT');
  const catalog=await api('/LookUp/paymentMethods'),methodId=await testMethod(async()=>catalog);
  const id='JAYEK-SBX-'+crypto.randomUUID().replace(/-/g,'');
  const now=Date.now(),order={uid,amountMinor,currency:'LYD',paymentMethodId:methodId,status:'creating',createdAt:now,expiresAt:now+3600000};
  const writes=[s.write('sandboxOrders',id,order,null)];
  if(rolloverOrderId!==null){
    if(!singlePilot||!confirmed||!ORDER.test(rolloverOrderId)||amountMinor!==3000)fail('ROLLOVER_APPROVAL_REQUIRED',409);
    const lockId='pilot-'+uid,lock=await s.get('sandboxOrders',lockId),old=await s.get('sandboxOrders',rolloverOrderId);
    if(!lock||lock.data.uid!==uid||lock.data.orderId!==rolloverOrderId||
      !old||old.data.uid!==uid||old.data.status!=='expired-archived'||
      !positiveId(old.data.archivedProviderLinkId))fail('ROLLOVER_ORDER_NOT_ARCHIVED',409);
    if(old.data.paymentMethodId!==103||methodId!==103)fail('TEST_METHOD_UNVERIFIED',503);
    const audit=await auditExpiredOrder(rolloverOrderId,uid,s,api,old.data.archivedProviderLinkId,now,confirmed);
    if(!audit.success||audit.transactionAudit.result!=='no-successful-transactions-observed')fail('ROLLOVER_RECONCILIATION_REQUIRED',409);
    // The prior order is immutable and the driver lock rotates atomically.
    // Firestore preconditions prevent race or repeat creations before provider POST.
    writes.push(s.write('sandboxOrders',rolloverOrderId,old.data,old),
      s.write('sandboxOrders',lockId,{uid,orderId:id,previousOrderId:rolloverOrderId},lock));
  }else if(singlePilot)writes.push(s.write('sandboxOrders','pilot-'+uid,{uid,orderId:id},null));
  if(!await s.commit(writes))fail('ORDER_CONFLICT',409);
  const r=await api('/payment-link/new',{Title:'JAYEK Sandbox',OrderReference:id,IsUniqueOrderReference:true,Amount:amountMinor/100,Currency:'LYD',MaxUsageCount:1,IncludedPaymentMethods:[methodId],Customer:{FirstName:'Jayek',LastName:'Sandbox',PhoneNumber:phone},ExpiresAt:new Date(order.expiresAt).toISOString()});
  if(!orderMatches(r,id,order,r?.id))fail('INVALID_PROVIDER_LINK',502);
  // Persist only the candidate ID BEFORE reading and validating details.
  // A lost or rejected detail response must never cause a second creation.
  const initial=await s.get('sandboxOrders',id);
  if(!initial||initial.data.status!=='creating'||!await s.commit([s.write('sandboxOrders',id,{...order,providerLinkId:r.id},initial)]))fail('ORDER_CANDIDATE_SAVE_FAILED',503);
  const detail=await api('/payment-link/'+r.id);
  if(!orderMatches(detail,id,order,r.id)||detail.link!==r.link)fail('PROVIDER_DETAIL_MISMATCH',503);
  if(!restrictedLink(detail,methodId,catalog,confirmed))fail('TEST_METHOD_UNVERIFIED',503);
  if(!usageRestricted(detail)||detail.currentUsageCount!==0||money(detail.totalAmountPaid)!==0||detail.isEnabled!==true)fail('PROVIDER_USAGE_UNVERIFIED',503);
  if(!['explicit-offset-match','utc-wall-clock-match'].includes(expiryCheck(detail.expiresAt,order.expiresAt)))fail('PROVIDER_EXPIRY_UNVERIFIED',503);
  const old=await s.get('sandboxOrders',id);
  if(!old||old.data.status!=='creating'||!await s.commit([s.write('sandboxOrders',id,{...order,status:'pending',providerLinkId:r.id,linkId:r.id,link:r.link},old)]))fail('ORDER_CONFLICT',409);
  return {orderId:id,link:r.link,amountMinor,currency:'LYD'};
}
// Independent operator-only sandbox proof. Its ID can never enter settle()
// and its collections can never update the driver's actual sandbox wallet.
// This is an observed restriction check, not a provider-confirmation claim.
function proofMethodEvidence(detail,catalog){
  return restrictedLink(detail,103,catalog,false)||includedRestriction(detail,103,catalog);
}
export async function createProof(uid,s,api,phone){
  if(!UID.test(uid))fail('INVALID_DRIVER');
  const catalog=await api('/LookUp/paymentMethods');
  if(await testMethod(async()=>catalog)!==103)fail('TEST_METHOD_UNVERIFIED',503);
  const lock='proof-'+uid,id='JAYEK-PROOF-'+crypto.randomUUID().replace(/-/g,'');
  const now=Date.now(),o={uid,amountMinor:3000,currency:'LYD',paymentMethodId:103,status:'creating',createdAt:now,expiresAt:now+3600000};
  if(!await s.commit([s.write('sandboxProofOrders',id,o,null),s.write('sandboxProofOrders',lock,{uid,orderId:id},null)]))fail('PROOF_ALREADY_RESERVED',409);
  const link=await api('/payment-link/new',{Title:'JAYEK Independent Sandbox Proof',OrderReference:id,IsUniqueOrderReference:true,Amount:30,Currency:'LYD',MaxUsageCount:1,IncludedPaymentMethods:[103],Customer:{FirstName:'Jayek',LastName:'Sandbox',PhoneNumber:phone},ExpiresAt:new Date(o.expiresAt).toISOString()});
  if(!orderMatches(link,id,o,link?.id))fail('INVALID_PROVIDER_LINK',502);
  const first=await s.get('sandboxProofOrders',id);
  if(!first||!await s.commit([s.write('sandboxProofOrders',id,{...o,providerLinkId:link.id},first)]))fail('PROOF_STATE_CONFLICT',409);
  const detail=await api('/payment-link/'+link.id);
  if(!orderMatches(detail,id,o,link.id)||detail.link!==link.link||!proofMethodEvidence(detail,catalog)||
    !usageRestricted(detail)||detail.currentUsageCount!==0||money(detail.totalAmountPaid)!==0||detail.isEnabled!==true||
    !['explicit-offset-match','utc-wall-clock-match'].includes(expiryCheck(detail.expiresAt,o.expiresAt)))fail('PROOF_LINK_UNVERIFIED',503);
  const saved=await s.get('sandboxProofOrders',id);
  if(!saved||!await s.commit([s.write('sandboxProofOrders',id,{...o,status:'pending',providerLinkId:link.id,linkId:link.id,link:link.link},saved)]))fail('PROOF_STATE_CONFLICT',409);
  return {success:true,proofOrderId:id,linkId:link.id,link:link.link,amountMinor:3000,currency:'LYD',methodId:103,
    independentProof:true,providerConfirmationRecorded:false,walletCredited:false,sandboxEnabled:false};
}
export async function verifyProof(id,uid,s,api,phone){
  if(!PROOF.test(id||''))fail('INVALID_ORDER');
  const found=await s.get('sandboxProofOrders',id),o=found?.data;
  if(!o||o.uid!==uid||!positiveId(o.linkId)||o.amountMinor!==3000||o.currency!=='LYD'||o.paymentMethodId!==103)fail('ORDER_NOT_FOUND',404);
  if(o.status==='verified')return {success:true,status:'verified',proofOrderId:id,verifiedAmountMinor:3000,duplicate:true,walletCredited:false,independentProof:true};
  if(o.status!=='pending')fail('INVALID_ORDER_STATE',409);
  const detail=await api('/payment-link/'+o.linkId),catalog=await api('/LookUp/paymentMethods');
  if(!orderMatches(detail,id,o,o.linkId)||detail.link!==o.link||await testMethod(async()=>catalog)!==103||!proofMethodEvidence(detail,catalog))fail('PROOF_LINK_UNVERIFIED',503);
  const p=await api('/payment-link/'+o.linkId+'/transactions?PageNumber=1&PageSize=10');
  if(!Array.isArray(p?.items)||p.hasNext!==false||p.totalItems!==p.items.length||p.items.length>1)fail('UNEXPECTED_TRANSACTIONS',409);
  if(!p.items.length)return {success:true,status:'pending',proofOrderId:id,walletCredited:false,independentProof:true};
  const t=p.items[0],paid=Date.parse(t?.paidAt),expectedPhone=comparablePhone(phone);
  if(!positiveId(t?.id)||money(t.amount)!==3000||t.currency!=='LYD'||t.paymentMethodName!==TEST_METHOD_NAME||
    String(t.paymentType).toLowerCase()!=='online'||!Number.isFinite(paid)||paid<o.createdAt-60000||paid>o.expiresAt+60000||
    !expectedPhone||comparablePhone(t.customerPhoneNumber)!==expectedPhone)fail('TRANSACTION_MISMATCH',409);
  const txid=String(t.id);
  const receipt=await s.get('sandboxProofReceipts',txid);
  if(receipt){
    const latest=await s.get('sandboxProofOrders',id);
    if(receipt.data.orderId===id&&latest?.data?.status==='verified'&&latest.data.transactionId===t.id)return {success:true,status:'verified',proofOrderId:id,verifiedAmountMinor:3000,duplicate:true,walletCredited:false,independentProof:true};
    fail('TRANSACTION_ALREADY_USED',409);
  }
  if(!await s.commit([s.write('sandboxProofReceipts',txid,{orderId:id,amountMinor:3000,currency:'LYD',createdAt:Date.now()},null),
    s.write('sandboxProofOrders',id,{...o,status:'verified',transactionId:t.id,verifiedAt:Date.now()},found)])){
    const latest=await s.get('sandboxProofOrders',id);
    if(latest?.data?.status==='verified'&&latest.data.transactionId===t.id)return {success:true,status:'verified',proofOrderId:id,verifiedAmountMinor:3000,duplicate:true,walletCredited:false,independentProof:true};
    fail('PROOF_STATE_CONFLICT',409);
  }
  return {success:true,status:'verified',proofOrderId:id,verifiedAmountMinor:3000,duplicate:false,walletCredited:false,independentProof:true};
}
// Read-only balance projection from the single immutable verified proof
// receipt. It cannot write a balance, create a payment or credit twice.
export async function proofWallet(uid,s){
  if(!UID.test(uid))fail('INVALID_DRIVER');
  const base={success:true,currency:'LYD',independentProof:true,readOnly:true,walletCredited:false,sandboxEnabled:false};
  const lock=await s.get('sandboxProofOrders','proof-'+uid);
  if(!lock)return {...base,balanceMinor:0,status:'not-started'};
  if(lock.data.uid!==uid||!PROOF.test(lock.data.orderId||''))fail('PROOF_STATE_CONFLICT',409);
  const found=await s.get('sandboxProofOrders',lock.data.orderId),o=found?.data;
  if(!o||o.uid!==uid||o.amountMinor!==3000||o.currency!=='LYD'||o.paymentMethodId!==103)fail('PROOF_STATE_CONFLICT',409);
  if(['creating','pending'].includes(o.status))return {...base,balanceMinor:0,status:'pending'};
  if(o.status!=='verified'||!positiveId(o.transactionId)||!positiveId(o.linkId))fail('PROOF_STATE_CONFLICT',409);
  const receipt=await s.get('sandboxProofReceipts',String(o.transactionId));
  if(!receipt||receipt.data.orderId!==lock.data.orderId||receipt.data.amountMinor!==3000||receipt.data.currency!=='LYD')fail('PROOF_RECEIPT_MISMATCH',409);
  return {...base,balanceMinor:3000,status:'verified',verifiedCount:1};
}
export async function settle(id,uid,eventTx,s,api,confirmed=false){
  if(!ORDER.test(id))fail('INVALID_ORDER');
  let found=await s.get('sandboxOrders',id);
  if(!found||uid&&found.data.uid!==uid)fail('ORDER_NOT_FOUND',404);
  const o=found.data;
  if(o.status==='credited'){
    if(eventTx!==null&&eventTx!==o.transactionId)fail('TRANSACTION_MISMATCH',409);
    return {status:'credited',duplicate:true};
  }
  if(o.status!=='pending'||!positiveId(o.linkId)||!UID.test(o.uid)||!AMOUNTS.has(o.amountMinor)||o.currency!=='LYD'||!positiveId(o.paymentMethodId))fail('INVALID_ORDER_STATE',409);
  const link=await api('/payment-link/'+o.linkId),catalog=await api('/LookUp/paymentMethods');
  if(link?.id!==o.linkId||link.orderReference!==id||money(link.amount)!==o.amountMinor||link.currency!=='LYD'||!restrictedLink(link,o.paymentMethodId,catalog,confirmed)||await testMethod(async()=>catalog)!==o.paymentMethodId)fail('PROVIDER_ORDER_MISMATCH',409);
  const result=await api('/payment-link/'+o.linkId+'/transactions?PageNumber=1&PageSize=10');
  if(!Array.isArray(result?.items)||result.hasNext!==false||result.totalItems!==result.items.length)fail('UNEXPECTED_TRANSACTIONS',409);
  if(!result.items.length)return {status:'pending'};
  if(result.items.length!==1)fail('UNEXPECTED_TRANSACTIONS',409);
  const t=result.items[0],paid=Date.parse(t.paidAt);
  if(!positiveId(t.id)||eventTx!==null&&eventTx!==t.id||String(t.paymentType).toLowerCase()!=='online'||t.paymentMethodName!==TEST_METHOD_NAME||money(t.amount)!==o.amountMinor||t.currency!=='LYD'||!Number.isFinite(paid)||paid<o.createdAt-60000||paid>o.expiresAt+60000)fail('TRANSACTION_MISMATCH',409);
  const txid=String(t.id);
  for(let i=0;i<5;i++){
    found=await s.get('sandboxOrders',id);
    if(found?.data.status==='credited'&&found.data.transactionId===t.id)return {status:'credited',duplicate:true};
    if(!found||found.data.status!=='pending'||found.data.uid!==o.uid||found.data.linkId!==o.linkId||found.data.amountMinor!==o.amountMinor||found.data.currency!==o.currency||found.data.paymentMethodId!==o.paymentMethodId)fail('ORDER_CONFLICT',409);
    const [receipt,wallet]=await Promise.all([s.get('sandboxReceipts',txid),s.get('sandboxWallets',o.uid)]);
    if(receipt){
      const latest=await s.get('sandboxOrders',id);
      if(receipt.data.orderId===id&&latest?.data.status==='credited'&&latest.data.transactionId===t.id)return {status:'credited',duplicate:true};
      fail('TRANSACTION_ALREADY_USED',409);
    }
    const balance=wallet?.data.balanceMinor??0;
    if(!Number.isSafeInteger(balance)||balance<0||!Number.isSafeInteger(balance+o.amountMinor))fail('INVALID_SANDBOX_BALANCE',409);
    const ok=await s.commit([
      s.write('sandboxReceipts',txid,{orderId:id,uid:o.uid,amountMinor:o.amountMinor,currency:'LYD',createdAt:Date.now()},null),
      s.write('sandboxWallets',o.uid,{balanceMinor:balance+o.amountMinor,currency:'LYD'},wallet),
      s.write('sandboxOrders',id,{...found.data,status:'credited',transactionId:t.id,creditedAt:Date.now()},found)
    ]);
    if(ok)return {status:'credited',duplicate:false};
  }
  fail('RETRY_REQUIRED',503);
}
async function signedPayload(raw,signature,secret){
  if(!signature||!secret||!/^[A-Za-z0-9+/]{43}=$/.test(signature))fail('INVALID_SIGNATURE',401);
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',key,bytes64(signature),raw))fail('INVALID_SIGNATURE',401);
  let e;try{e=JSON.parse(new TextDecoder().decode(raw));}catch{fail('INVALID_JSON');}
  return e;
}
export async function verifiedEvent(raw,signature,secret){
  const e=await signedPayload(raw,signature,secret);
  if(e?.event!==2||e.transactionType!=='online'||!positiveId(e.transactionId)||!ORDER.test(e.orderReference||'')||!Number.isFinite(Date.parse(e.updatedUtc)))fail('UNSUPPORTED_EVENT');
  return e;
}
async function body(req){
  if(Number(req.headers.get('content-length'))>8192)fail('BODY_TOO_LARGE',413);
  const reader=req.body?.getReader();if(!reader)return new Uint8Array();
  const chunks=[];let n=0;
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();fail('BODY_TOO_LARGE',413);}chunks.push(value);}
  const all=new Uint8Array(n);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.length;}return all;
}
async function sameSecret(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!a||!b||a.length>8192||b.length>8192)return false;
  const [x,y]=await Promise.all([a,b].map(v=>crypto.subtle.digest('SHA-256',enc.encode(v))));
  let diff=0;for(let i=0;i<32;i++)diff|=new Uint8Array(x)[i]^new Uint8Array(y)[i];return diff===0;
}
// Read only: distinguish provider access/shape failures from missing subscription
// and unavailable/mismatched secret. Never return subscription contents.
export async function subscriptionChecks(send,secret){
  const result={webhookSubscription:false,webhookSecretMatches:false,webhookLookupStatus:null,webhookLookupResult:'unavailable',webhookSecretStatus:'not-checked',webhookSubscriptionCount:null,webhookEventFormats:null};
  try{
    const r=await send();
    result.webhookLookupStatus=r.status;
    if(r.status!==200){result.webhookLookupResult='http-error';return result;}
    if(!Array.isArray(r.data)){result.webhookLookupResult='unexpected-format';return result;}
    // Provider documentation uses PascalCase, JSON responses may use camelCase.
    // Do not trust ambiguous conflicting representations.
    const field=(row,camel,pascal)=>{
      if(Object.hasOwn(row,camel)&&Object.hasOwn(row,pascal)&&row[camel]!==row[pascal])return undefined;
      return row[camel]??row[pascal];
    };
    const paidEnum=v=>v===2||v==='2'||v==='Paid';
    const eventFormat={numericPaid:0,stringPaid:0,namedPaid:0,other:0};
    result.webhookSubscriptionCount=r.data.length;
    for(const row of r.data){
      const v=row&&typeof row==='object'?field(row,'event','Event'):undefined;
      eventFormat[v===2?'numericPaid':v==='2'?'stringPaid':v==='Paid'?'namedPaid':'other']++;
    }
    result.webhookEventFormats=eventFormat;
    const paid=r.data.filter(x=>x&&typeof x==='object'&&paidEnum(field(x,'event','Event')));

    if(paid.length!==1){result.webhookLookupResult=paid.length?'ambiguous-subscription':'paid-subscription-not-found';return result;}
    const row=paid[0];
    if(field(row,'isActive','IsActive')!==true){result.webhookLookupResult='subscription-not-active';return result;}
    if(field(row,'url','Url')!==WEBHOOK_URL){result.webhookLookupResult='callback-mismatch';return result;}
    result.webhookSubscription=true;
    result.webhookLookupResult='matched';
    const value=field(row,'secretKey','SecretKey');
    if(typeof value!=='string'||!value){result.webhookSecretStatus='not-returned';return result;}
    result.webhookSecretMatches=await sameSecret(value,secret);
    result.webhookSecretStatus=result.webhookSecretMatches?'matched':'not-matched-or-masked';
  }catch{}
  return result;
}
const lookupSubscription=e=>subscriptionChecks(()=>requestJSON(EZONE+'/Webhook/subscriptions',{
  headers:{'X-API-Key':e.EZONE_API_KEY,Accept:'application/json'}
}),e.EZONE_WEBHOOK_SECRET);
async function requireTestSecret(req,e){
  if(!e.PAYMENT_TEST_SECRET||e.PAYMENT_TEST_SECRET.length<32||!await sameSecret(req.headers.get('X-Test-Secret'),e.PAYMENT_TEST_SECRET))fail('UNAUTHORIZED',401);
}
// Checkout accepts the national number without trunk zero. Compare both
// representations without guessing an outbound API format or disclosing a phone.
export function comparablePhone(value){
  if(typeof value!=='string')return null;
  if(/^09[0-9]{8}$/.test(value))return value.slice(1);
  if(/^9[0-9]{8}$/.test(value))return value;
  if(/^\+2189[0-9]{8}$/.test(value))return value.slice(4);
  return null;
}
async function audit26982(req,e){
  await requireTestSecret(req,e);
  config(e,true);
  if(!edgeConfigured(e))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
  // Two fixed historical links, one from dashboard and one from API.
  // No caller-selected IDs, OAuth, Firestore or settlement.
  const id=26982,controlId=26976,expected=3000;
  const read=async path=>{
    try{
      const r=await requestJSON(EZONE+path,{method:'GET',headers:{'X-API-Key':e.EZONE_API_KEY,Accept:'application/json'}});
      return {status:r.status,data:r.status===200?r.data:null,error:null};
    }catch(err){return {status:null,data:null,error:err instanceof Fault&&err.message==='INVALID_UPSTREAM_RESPONSE'?'INVALID_RESPONSE':'UPSTREAM_UNAVAILABLE'};}
  };
  const detailPath=id=>'/payment-link/'+id;
  const txPath=id=>detailPath(id)+'/transactions?PageNumber=1&PageSize=10';
  const [detail,transactions,methods,controlDetail,controlTransactions]=await Promise.all([
    read(detailPath(id)),read(txPath(id)),read('/LookUp/paymentMethods'),read(detailPath(controlId)),read(txPath(controlId))
  ]);
  const providerChecks={linkStatus:detail.status,transactionsStatus:transactions.status,methodsStatus:methods.status,
    linkError:detail.error,transactionsError:transactions.error,methodsError:methods.error};
  const link=detail.data,page=transactions.data;
  let methodId=null;
  try{methodId=await testMethod(async()=>methods.data);}catch{}
  function summarize(result,linkId,detailResult){
    const page=result.data,items=Array.isArray(page?.items)?page.items:null;
    const total=Number.isSafeInteger(page?.totalItems)&&page.totalItems>=0?page.totalItems:null;
    const hasNext=typeof page?.hasNext==='boolean'?page.hasNext:null;
    const shapeValid=items!==null&&total!==null&&hasNext!==null&&total>=items.length&&items.length<=10&&
      (hasNext?total>items.length:total===items.length);
    const onePaid=shapeValid&&items.length===1&&total===1&&hasNext===false;
    const t=onePaid?items[0]:null;
    const expectedTransaction=!!(positiveId(t?.id)&&money(t.amount)===expected&&t.currency==='LYD'&&
      String(t.paymentType).toLowerCase()==='online'&&t.paymentMethodName===TEST_METHOD_NAME&&Number.isFinite(Date.parse(t.paidAt)));
    return {linkId,linkStatus:detailResult.status,transactionsStatus:result.status,
      linkError:detailResult.error,transactionsError:result.error,
      linkIdMatches:detailResult.data?.id===linkId,
      paginationValid:shapeValid,returnedItems:items?.length??null,totalItems:total,hasNext,
      onePaid,transactionMatchesExpected:expectedTransaction};
  }
  const manual=summarize(transactions,id,detail),control=summarize(controlTransactions,controlId,controlDetail);
  let comparisonResult='inconclusive';
  if(detail.status===404&&controlDetail.status===200&&control.linkIdMatches)comparisonResult='manual-detail-not-found-control-readable';
  else if(detail.status===404&&controlDetail.status===404)comparisonResult='both-details-not-found';
  else if(detail.status===200&&controlDetail.status===200&&manual.linkIdMatches&&control.linkIdMatches)comparisonResult='both-details-readable';
  else if(detail.status===200&&manual.linkIdMatches&&controlDetail.status===404)comparisonResult='control-detail-not-found-manual-readable';
  const linkMatches=link?.id===id&&money(link.amount)===expected&&link.currency==='LYD';
  const methodRestricted=methodId===103&&restrictedLink(link,methodId,methods.data,includedConfirmed(e));
  const onePaid=manual.onePaid;
  const t=onePaid?page.items[0]:null;
  const paymentVerified=linkMatches&&manual.transactionMatchesExpected;
  const expectedPhone=comparablePhone(e.EZONE_TEST_CUSTOMER_PHONE),actualPhone=comparablePhone(t?.customerPhoneNumber);
  const phoneMatches=!!expectedPhone&&!!actualPhone&&expectedPhone===actualPhone;
  return {success:paymentVerified&&methodRestricted&&phoneMatches,paymentLinkId:id,expectedAmountMinor:expected,currency:'LYD',
    paymentVerified,methodRestricted,onePaid,phoneMatches,phoneAvailable:!!actualPhone,providerChecks,manual,control,comparisonResult,
    testPhoneApprovalRecorded:phoneApproved(e),walletCreditEligible:false,walletCredited:false,sandboxEnabled:false,diagnosticOnly:true};
}
async function preflight(req,e){
  await requireTestSecret(req,e);
  config(e,true);
  const api=provider(e);
  const checks={};
  try{const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));await s.get('sandboxWallets',e.PILOT_DRIVER_UID);checks.firebaseSandboxReadable=true;}catch{checks.firebaseSandboxReadable=false;}
  try{checks.testMethodId=await testMethod(api);}catch{checks.testMethodId=null;}
  Object.assign(checks,await lookupSubscription(e));
  const success=checks.firebaseSandboxReadable&&positiveId(checks.testMethodId)&&checks.webhookSubscription&&checks.webhookSecretMatches;
  // success describes connectivity; it does not authorize enabling payments.
  return {success,checks,activationChecks:{edgeRateLimiterConfigured:edgeConfigured(e),testPhoneApprovalRecorded:phoneApproved(e)},activationConfigReady:success&&edgeConfigured(e)&&phoneApproved(e),sandboxEnabled:false,walletCredited:false,diagnosticOnly:true};
}
export default {async fetch(req,e){
  const url=new URL(req.url),origin=req.headers.get('Origin'),headers={'Cache-Control':'no-store','Vary':'Origin'};
  if(origin&&origin===e.APP_ORIGIN)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST,GET,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type'});
  const reply=(v,status=200)=>Response.json({...v,environment:'sandbox',livePaymentsEnabled:false},{status,headers});
  if(req.method==='GET'&&url.pathname==='/')return reply({service:'JAYEK PAYMENT',version:'1.1.17-sandbox',sandboxEnabled:e.SANDBOX_ENABLED==='true'&&edgeConfigured(e)&&phoneApproved(e)});
  try{
    await edgeLimit(req,e,url.pathname);
    if(req.method==='POST'&&url.pathname==='/sandbox/preflight')return reply(await preflight(req,e));
    if(req.method==='POST'&&url.pathname==='/sandbox/audit-26982')return reply(await audit26982(req,e));
    if(req.method==='POST'&&url.pathname==='/sandbox/audit-order'){
      await requireTestSecret(req,e);config(e,true);
      if(!edgeConfigured(e))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
      let input;try{input=JSON.parse(new TextDecoder().decode(await body(req)));}catch{fail('INVALID_JSON');}
      const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      return reply(await auditOrder(input?.orderId,e.PILOT_DRIVER_UID,s,provider(e),input?.linkId,undefined,includedConfirmed(e)));
    }
    if(req.method==='POST'&&url.pathname==='/sandbox/audit-expired-order'){
      await requireTestSecret(req,e);config(e,true);
      if(!edgeConfigured(e))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
      let input;try{input=JSON.parse(new TextDecoder().decode(await body(req)));}catch{fail('INVALID_JSON');}
      const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      return reply(await auditExpiredOrder(input?.orderId,e.PILOT_DRIVER_UID,s,provider(e),input?.linkId,undefined,includedConfirmed(e)));
    }
    if(req.method==='POST'&&url.pathname==='/sandbox/archive-expired-order'){
      await requireTestSecret(req,e);config(e,true);
      if(!edgeConfigured(e))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
      let input;try{input=JSON.parse(new TextDecoder().decode(await body(req)));}catch{fail('INVALID_JSON');}
      if(input?.confirmArchive!==true||!ORDER.test(input?.orderId||'')||
        e.SANDBOX_EXPIRED_ORDER_CONFIRMED!==input.orderId||
        e.SANDBOX_NEW_PILOT_APPROVED!=='false')fail('ARCHIVE_APPROVAL_REQUIRED',409);
      const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      return reply(await archiveExpiredOrder(input.orderId,e.PILOT_DRIVER_UID,s,provider(e),input.linkId,e.SANDBOX_EXPIRED_ORDER_CONFIRMED));
    }
    if(req.method==='POST'&&['/sandbox/proof-create','/sandbox/proof-verify'].includes(url.pathname)){
      await requireTestSecret(req,e);config(e,true);
      if(!edgeConfigured(e)||!phoneApproved(e)||e.SANDBOX_INDEPENDENT_PROOF_APPROVED!=='true')fail('PROOF_APPROVAL_REQUIRED',409);
      let input;try{input=JSON.parse(new TextDecoder().decode(await body(req)));}catch{fail('INVALID_JSON');}
      if(url.pathname.endsWith('proof-create')&&input?.confirmIndependentProof!==true)fail('PROOF_APPROVAL_REQUIRED',409);
      const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      return reply(url.pathname.endsWith('proof-create')?
        await createProof(e.PILOT_DRIVER_UID,s,provider(e),e.EZONE_TEST_CUSTOMER_PHONE):
        await verifyProof(input?.proofOrderId,e.PILOT_DRIVER_UID,s,provider(e),e.EZONE_TEST_CUSTOMER_PHONE));
    }
    if(url.pathname==='/sandbox/proof-wallet'){
      if(origin&&origin!==e.APP_ORIGIN)fail('ORIGIN_DENIED',403);
      config(e,true);
      if(!edgeConfigured(e)||e.SANDBOX_INDEPENDENT_PROOF_APPROVED!=='true')fail('PROOF_APPROVAL_REQUIRED',409);
      if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
      if(req.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
      const uid=await driver(req,e,true),s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      return reply(await proofWallet(uid,s));
    }
    if(url.pathname==='/sandbox/methods'){
      if(origin&&origin!==e.APP_ORIGIN)fail('ORIGIN_DENIED',403);
      config(e,true);
      if(!edgeConfigured(e))fail('ACTIVATION_REQUIREMENTS_MISSING',503);
      if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
      if(req.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
      await driver(req,e);
      const methods=displayMethods(await provider(e)('/LookUp/paymentMethods'));
      return reply({success:true,methods,displayOnly:true,sandboxEnabled:false,walletCredited:false});
    }
    // Read-only pilot eligibility check works with payments disabled.
    if(url.pathname==='/sandbox/status'){
      if(origin&&origin!==e.APP_ORIGIN)fail('ORIGIN_DENIED',403);
      config(e,e.SANDBOX_ENABLED==='false');
      if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
      if(req.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
      await driver(req,e,true);
      return reply({success:true,driverEligible:true,sandboxEnabled:e.SANDBOX_ENABLED==='true',walletCredited:false,...(e.SANDBOX_ENABLED==='false'&&e.SANDBOX_INDEPENDENT_PROOF_APPROVED==='true'&&edgeConfigured(e)?{proofWalletAvailable:true}:{})});
    }
    // Disabled webhook mode checks only signature. No network or wallet operations.
    if(req.method==='POST'&&url.pathname==='/webhook/ezone'&&e.SANDBOX_ENABLED==='false'){
      if(e.EZONE_BASE_URL!==EZONE||!e.EZONE_WEBHOOK_SECRET)fail('SANDBOX_DISABLED',503);
      const event=await signedPayload(await body(req),req.headers.get('X-Signature'),e.EZONE_WEBHOOK_SECRET);
      // Provider's dummy Paid event can use offline. This exception applies
      // ONLY with payments disabled and never grants permission to settle.
      if(event?.event!==2||!['online','offline'].includes(event.transactionType)||
        !positiveId(event.transactionId)||!Number.isFinite(Date.parse(event.updatedUtc)))fail('UNSUPPORTED_EVENT');
      if(typeof event.orderReference==='string'&&event.orderReference.startsWith('JAYEK-SBX-'))fail('SANDBOX_DISABLED',503);
      if(event.orderReference!==null&&typeof event.orderReference!=='string')fail('UNSUPPORTED_EVENT');
      // Fixed diagnostic message only: never log raw payload, headers or secret.
      console.info('JAYEK_SANDBOX_WEBHOOK_SIGNATURE_VERIFIED_NO_CREDIT');
      return reply({success:true,signatureVerified:true,diagnosticOnly:true,walletCredited:false,sandboxEnabled:false});
    }
    config(e);
    if(origin&&origin!==e.APP_ORIGIN)fail('ORIGIN_DENIED',403);
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
    if(url.pathname==='/webhook/ezone'){
      const event=await verifiedEvent(await body(req),req.headers.get('X-Signature'),e.EZONE_WEBHOOK_SECRET);
      const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
      const result=await settle(event.orderReference,null,event.transactionId,s,provider(e),includedConfirmed(e));
      if(result.status!=='credited')fail('PAYMENT_NOT_CONFIRMED',503);
      return reply({success:true,...result});
    }
    if(!['/sandbox/create','/sandbox/verify','/sandbox/balance','/sandbox/recover'].includes(url.pathname))fail('NOT_FOUND',404);
    const uid=await driver(req,e);
    let input;try{input=JSON.parse(new TextDecoder().decode(await body(req)));}catch{fail('INVALID_JSON');}
    if(!input||typeof input!=='object'||Array.isArray(input))fail('INVALID_JSON');
    const s=storeFor(e.SANDBOX_FIREBASE_PROJECT,await oauth(e));
    const action=url.pathname.split('/').pop();
    if(action==='create'&&!AMOUNTS.has(input.amountMinor))fail('INVALID_AMOUNT');
    if(['verify','recover'].includes(action)&&!ORDER.test(input.orderId||''))fail('INVALID_ORDER');
    const rollover=e.SANDBOX_ROLLOVER_ORDER_ID||null;
    if(action==='create'){
      if(e.SANDBOX_NEW_PILOT_APPROVED!=='true')fail('ORDER_RECONCILIATION_REQUIRED',409);
      if(rollover!==null){
        if(!ORDER.test(rollover)||e.SANDBOX_RECOVERY_ORDER_ID!==rollover||
          e.SANDBOX_EXPIRED_ORDER_CONFIRMED!==rollover||!includedConfirmed(e)||
          input.amountMinor!==3000)fail('ROLLOVER_APPROVAL_REQUIRED',409);
      }else if(e.SANDBOX_RECOVERY_ORDER_ID)fail('ORDER_RECONCILIATION_REQUIRED',409);
    }
    await consumeRate(s,uid,action);
    if(action==='recover'){
      const webhook=await lookupSubscription(e);
      if(!webhook.webhookSubscription||!webhook.webhookSecretMatches)fail('WEBHOOK_NOT_READY',503);
      return reply({success:true,...await recoverOrder(input.orderId,uid,s,provider(e),input.linkId,undefined,includedConfirmed(e))});
    }
    if(action==='create'){
      // Existing v1.1.9 orphan: set the migration reference before ever enabling.
      const webhook=await lookupSubscription(e);
      if(!webhook.webhookSubscription||!webhook.webhookSecretMatches)fail('WEBHOOK_NOT_READY',503);
      return reply({success:true,...await createOrder(uid,input.amountMinor,s,provider(e),e.EZONE_TEST_CUSTOMER_PHONE,true,includedConfirmed(e),rollover)});
    }
    if(url.pathname==='/sandbox/verify')return reply({success:true,...await settle(input.orderId,uid,null,s,provider(e),includedConfirmed(e))});
    const w=await s.get('sandboxWallets',uid);
    return reply({success:true,balanceMinor:w?.data.balanceMinor??0,currency:'LYD'});
  }catch(err){const code=err instanceof Fault?err.message:'INTERNAL_ERROR';if(['/sandbox/create','/sandbox/recover','/sandbox/audit-order'].includes(url.pathname))console.warn('JAYEK_SANDBOX',url.pathname,code);return reply({success:false,error:code},err instanceof Fault?err.status:500);}
}};
