import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {assertPilot,PROJECT} from './guard.mjs';

test('browser and HTTP pilot: main admin issues, activates, driver redeems, rules deny direct access', {timeout:90000}, async()=>{
 assertPilot(process.env);
 const {initializeApp,deleteApp}=await import('firebase-admin/app');
 const {getFirestore}=await import('firebase-admin/firestore');
 const {getAuth}=await import('firebase-admin/auth');
 const {chromium}=await import('playwright-core');
 const app=initializeApp({projectId:PROJECT});
 const db=getFirestore(app), auth=getAuth(app);
 const uid=()=> 'ferrari-phone-'+randomBytes(32).toString('hex');
 const admin=uid(),driver=uid(),other=uid();
 const refs=[db.doc('admins/'+admin),db.doc('users/'+driver),db.doc('users/'+other)];
 // Hand-crafted custom tokens are accepted ONLY by the local Auth emulator. No real identity or key.
 const signIn=async uid=>{
   const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
   const now=Math.floor(Date.now()/1000);
   const token=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:'demo@example.invalid',sub:'demo@example.invalid',aud:'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',iat:now,exp:now+3600,uid})+'.'+Buffer.from('emulator-only').toString('base64url');
   const response=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
   const json=await response.json();assert.equal(response.status,200,JSON.stringify(json.error));return json.idToken;
 };
 const child=spawn(process.execPath,[new URL('./server.mjs',import.meta.url).pathname],{env:process.env,stdio:['ignore','pipe','pipe']});
 let logs='';child.stderr.on('data',x=>logs+=x);child.stdout.on('data',x=>logs+=x);
 let browser,host,serial;
 try{
  for(let i=0;i<100&&!logs.includes('emulator pilot only');i++){if(child.exitCode!==null)throw Error(logs);await new Promise(r=>setTimeout(r,100));}
  assert.match(logs,/emulator pilot only/);
  await Promise.all([refs[0].set({role:'admin'}),...refs.slice(1).map(r=>r.set({role:'driver',approved:true,walletBalanceMinor:-3000}))]);
  const [adminToken,driverToken,otherToken]=await Promise.all([signIn(admin),signIn(driver),signIn(other)]);
  const ui=await readFile(new URL('./ui.js',import.meta.url),'utf8');
  // Local harness exercises the exact shipped UI module with real emulator identity tokens.
  host=createServer((req,res)=>{
    if(req.url==='/ui.js'){res.setHeader('Content-Type','text/javascript');res.end(ui);return;}
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><button onclick="openCommissionCards(isAdminUser)">فتح البطاقات</button><script src="/ui.js"></script></html>');
  });
  host.listen(0,'127.0.0.1');await once(host,'listening');
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox']});
  const helper=async(uid,token,admin,project=PROJECT)=>{
    const p=await browser.newPage();
    await p.addInitScript(({uid,token,admin,project})=>{window.firebase={app:()=>({options:{projectId:project}})};window.user={uid,getIdToken:async()=>token};window.isAdminUser=admin;window.profile={role:admin?'admin':'driver',approved:true};},{uid,token,admin,project});
    await p.goto('http://127.0.0.1:'+host.address().port);return p;
  };
  const a=await helper(admin,adminToken,true);
  await a.getByRole('button',{name:'فتح البطاقات'}).click();
  await a.getByRole('button',{name:'إصدار دفعة تجريبية'}).click();
  await a.locator('pre').filter({hasText:'الأكواد تظهر'}).waitFor();
  const output=await a.locator('pre').innerText();
  const match=output.match(/([a-f0-9]{24}) \| ([a-f0-9]{24}-[a-f0-9]{32})/);assert.ok(match);serial=match[1];const code=match[2];
  await a.locator('[data-serial]').fill(serial);
  await a.getByRole('button',{name:'تفعيل تجريبي',exact:true}).click();
  await a.locator('pre').filter({hasText:'مفعّل تجريبياً'}).waitFor();
  const d=await helper(driver,driverToken,false);
  await d.getByRole('button',{name:'فتح البطاقات'}).click();
  await d.locator('dialog input').fill(code);
  await d.getByRole('button',{name:'تسديد العمولة تجريبياً'}).click();
  await d.locator('pre').filter({hasText:'0.00'}).waitFor();
  assert.equal((await refs[1].get()).data().walletBalanceMinor,0);
  await d.locator('dialog input').fill(code);
  await d.getByRole('button',{name:'تسديد العمولة تجريبياً'}).click();
  await d.locator('pre').filter({hasText:'مسبقاً'}).waitFor();
  const call=async(action,token,data)=>fetch('http://127.0.0.1:8788/'+action,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
  assert.equal((await call('issue',driverToken,{amountMinor:3000,count:1})).status,403);
  assert.equal((await call('redeem',otherToken,{code})).status,400);
  assert.equal((await call('list',null,{})).status,401);
  const audit=(await db.doc('commissionCardAudit/'+serial+'-redeemed').get()).data();
  assert.equal(audit.balanceBeforeMinor,-3000);assert.equal(audit.balanceAfterMinor,0);
  for(const token of [driverToken,adminToken]){
    for(const path of ['commissionCards/'+serial,'commissionCardAudit/'+serial+'-redeemed']){
      const url='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+PROJECT+'/databases/(default)/documents/'+path;
      assert.equal((await fetch(url,{headers:{Authorization:'Bearer '+token}})).status,403);
      assert.equal((await fetch(url,{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({fields:{status:{stringValue:'active'}}})})).status,403);
    }
  }
  const prod=await helper(driver,driverToken,false,'not-the-demo-project');
  let blocked=false;prod.on('dialog',async dialog=>{blocked=true;await dialog.dismiss();});
  await prod.getByRole('button',{name:'فتح البطاقات'}).click();assert.equal(blocked,true);assert.equal(await prod.locator('dialog').count(),0);
 }finally{
  if(browser)await browser.close();
  if(host)await new Promise(r=>host.close(r));
  child.kill();await Promise.allSettled([once(child,'exit'),new Promise(r=>setTimeout(r,500))].slice(1));
  if(serial)refs.push(db.doc('commissionCards/'+serial),...['issued','active','redeemed'].map(x=>db.doc('commissionCardAudit/'+serial+'-'+x)));
  await Promise.allSettled([...refs.map(r=>r.delete()),...[admin,driver,other].map(u=>auth.deleteUser(u))]);await deleteApp(app);
 }
});
