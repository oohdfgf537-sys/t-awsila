import {onRequest} from 'firebase-functions/v2/https';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {PROJECT,createService,actions} from './service.mjs';
const allowedOrigin='https://oohdfgf537-sys.github.io';
const errors=new Set(['FORBIDDEN','DISABLED','INVALID_ACTION','INVALID_BATCH','INVALID_STATE','INVALID_CARD','CARD_EXCEEDS_DEBT','INVALID_BALANCE','RATE_LIMIT','DAILY_LIMIT']);
let service,auth;
function initialize(){
 const project=process.env.GCLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT;
 if(project!==PROJECT||process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST)throw Error('Invalid production project');
 if(!service){const app=initializeApp({projectId:PROJECT});auth=getAuth(app);service=createService(getFirestore(app));}
}
export const commissionCards=onRequest({region:'us-central1',maxInstances:3,timeoutSeconds:30,memory:'256MiB'},async(req,res)=>{
 res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');res.set('Vary','Origin');
 const origin=req.get('Origin');
 if(origin&&origin!==allowedOrigin)return res.status(403).json({error:'FORBIDDEN'});
 if(origin){res.set('Access-Control-Allow-Origin',origin);res.set('Access-Control-Allow-Methods','POST, OPTIONS');res.set('Access-Control-Allow-Headers','Authorization, Content-Type');}
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='POST'||!req.is('application/json')||!req.body||Array.isArray(req.body)||!actions.includes(req.body.action)||!req.rawBody||req.rawBody.length>4096)return res.status(400).json({error:'INVALID_ACTION'});
 try{
  initialize();
  const header=req.get('Authorization')||'';
  if(!header.startsWith('Bearer '))return res.status(401).json({error:'FORBIDDEN'});
  let token;
  try{token=await auth.verifyIdToken(header.slice(7),true);}catch{return res.status(401).json({error:'FORBIDDEN'});}
  const result=await service.run(token,req.body.action,req.body.data??{});
  return res.json({success:true,result});
 }catch(e){const code=errors.has(e.code)?e.code:'INTERNAL';return res.status(code==='FORBIDDEN'?403:code==='RATE_LIMIT'?429:code==='DISABLED'?503:code==='INTERNAL'?500:400).json({error:code});}
});
