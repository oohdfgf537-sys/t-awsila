import {createServer} from 'node:http';
import {assertPilot, PROJECT} from './guard.mjs';
import {createCommissionCards} from './service.mjs';
assertPilot(process.env);
const {initializeApp}=await import('firebase-admin/app');
const {getAuth}=await import('firebase-admin/auth');
const {getFirestore}=await import('firebase-admin/firestore');
const app=initializeApp({projectId:PROJECT});
const auth=getAuth(app), service=createCommissionCards(getFirestore(app));
const attempts=new Map();
const actions=new Set(['issue','activate','void','redeem','list']);
const allowedOrigin = value => /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(value||'');
createServer(async(req,res)=>{
  const origin=req.headers.origin;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json');
  if(origin && !allowedOrigin(origin)){res.writeHead(403).end();return;}
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
  res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
  if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
  const action=req.url?.slice(1);
  if(req.method!=='POST'||!actions.has(action)){res.writeHead(404).end();return;}
  const send=(status,data)=>res.writeHead(status).end(JSON.stringify(data));
  try{
    const header=req.headers.authorization||'';
    if(!header.startsWith('Bearer '))return send(401,{error:'FORBIDDEN'});
    let token;
    try{token=await auth.verifyIdToken(header.slice(7));}catch{return send(401,{error:'FORBIDDEN'});}
    const now=Date.now();
    for(const [key,value] of attempts)if(now-value.start>=60000)attempts.delete(key);
    const key=token.uid+':'+action, record=attempts.get(key)||{start:now,count:0};
    if(record.count>=10)return send(429,{error:'RATE_LIMIT'});
    record.count++;attempts.set(key,record);
    let body='';
    for await(const chunk of req){body+=chunk;if(body.length>4096)return send(413,{error:'INVALID_REQUEST'});}
    let data;
    try{data=JSON.parse(body||'{}');}catch{return send(400,{error:'INVALID_REQUEST'});}
    if(!data||Array.isArray(data)||typeof data!=='object')return send(400,{error:'INVALID_REQUEST'});
    let result;
    if(action==='issue')result=await service.issue(token,data.amountMinor,data.count);
    else if(action==='redeem')result=await service.redeem(token,data.code);
    else if(action==='list')result=await service.list(token);
    else result=await service.transition(token,data.serial,action);
    return send(200,{success:true,pilot:true,result});
  }catch(err){
    const known=['FORBIDDEN','INVALID_CARD','INVALID_BATCH','INVALID_ACTION','INVALID_STATE','CARD_EXCEEDS_DEBT','INVALID_BALANCE'];
    return send(err.code==='FORBIDDEN'?403:known.includes(err.code)?400:500,{error:known.includes(err.code)?err.code:'INTERNAL'});
  }
}).listen(8788,'127.0.0.1',()=>console.log('Commission cards emulator pilot only: 127.0.0.1:8788'));
