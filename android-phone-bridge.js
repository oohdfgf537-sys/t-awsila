const androidAuthKey='ferrari-android-auth-v1';
let androidAuthBusy=false;
function androidRandom(){return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
async function startAndroidPhoneLogin(){
 if(androidAuthBusy)return;
 androidAuthBusy=true;
 try{
 const verifier=androidRandom(),state=androidRandom();
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
 const challenge=btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
 localStorage.setItem(androidAuthKey,JSON.stringify({verifier,state,expires:Date.now()+600000}));
 await window.Capacitor.Plugins.Browser.open({url:'https://oohdfgf537-sys.github.io/t-awsila/android-phone-login.html#'+new URLSearchParams({state,code_challenge:challenge})});
 }catch(e){localStorage.removeItem(androidAuthKey);message('ferrariPhoneStatus','تعذر فتح تسجيل الهاتف');}finally{androidAuthBusy=false;}
}
async function finishAndroidPhoneLogin(event){
 if(androidAuthBusy||!event?.url)return;
 try{
 const u=new URL(event.url);
 if(u.protocol!=='com.ferrari.taferrariwsila:'||u.hostname!=='auth'||u.pathname!=='/callback')return;
 const pending=JSON.parse(localStorage.getItem(androidAuthKey)||'null'),code=u.searchParams.get('code');
 if(!pending||pending.expires<Date.now()||pending.state!==u.searchParams.get('state')||!/^[A-Za-z0-9_-]{43}$/.test(code||''))return;
 androidAuthBusy=true;localStorage.removeItem(androidAuthKey);
 const r=await fetch('https://ferrari-auth.oohdfgf537.workers.dev/android-auth/exchange',{method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier:pending.verifier})});
 const d=await r.json();
 if(!r.ok||d.success!==true||typeof d.customToken!=='string'||!/^ferrari-phone-[a-f0-9]{64}$/.test(d.uid))throw Error('LoginFailed');
 await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
 const result=await auth.signInWithCustomToken(d.customToken);
 if(result.user.uid!==d.uid){await auth.signOut();throw Error('InvalidUid');}
 try{await window.Capacitor.Plugins.Browser.close();}catch{}
 closeLogin();
 }catch(e){message('ferrariPhoneStatus','تعذر تسجيل الدخول. حاول مجدداً.');}finally{androidAuthBusy=false;}
}
async function initAndroidPhoneLogin(){
 const app=window.Capacitor?.Plugins?.App;if(!app)return;
 await app.addListener('appUrlOpen',finishAndroidPhoneLogin);
 const launch=await app.getLaunchUrl();if(launch?.url)await finishAndroidPhoneLogin(launch);
}
initAndroidPhoneLogin().catch(()=>{});
