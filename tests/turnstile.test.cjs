const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const start=html.indexOf('let ferrariPhoneBusy='),end=html.indexOf('async function verifyFerrariPhoneCode',start);
assert.ok(start>=0&&end>start);
const create=new Function('window','document','fetch','el','message','setTimeout','clearTimeout','console',html.slice(start,end)+'\nreturn {sendFerrariPhoneCode};');
function harness(actions,loadScript=false){
 const requests=[],messages=[],removed=[],nodes={ferrariPhone:{value:'0910000000'},ferrariSendCode:{disabled:false},ferrariCodeBox:{hidden:true}};
 const api={ready:()=>{throw Error('Remove async/defer from the Turnstile api.js script tag before using turnstile.ready()')},render:(selector,cfg)=>{assert.equal(selector,'#ferrariRecaptcha');assert.equal(cfg.action,'ferrari_phone_public');assert.equal(cfg.execution,'render');actions.shift()(cfg);return 'mock-widget';},remove:id=>removed.push(id)};
 const win=loadScript?{}:{turnstile:api},scripts=[];
 const doc={createElement:()=>({remove(){}}),head:{appendChild(script){scripts.push(script);const cb=new URL(script.src).searchParams.get('onload');assert.ok(cb);assert.equal(typeof win[cb],'function');win.turnstile=api;win[cb]();}}};
 const {sendFerrariPhoneCode:send}=create(win,doc,async(url,opts)=>{requests.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>({success:true,challengeId:'11111111-1111-1111-1111-111111111111'})}},id=>nodes[id],(_,m)=>messages.push(m),()=>1,()=>{},{warn:()=>{}});
 return {send,requests,messages,removed,nodes,scripts};
}
test('one verified token results in exactly one mocked send',async()=>{const h=harness([c=>c.callback('mock-valid-token')]);await h.send();assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.token,'mock-valid-token');assert.match(h.requests[0].url,/\/public-phone\/send$/);assert.equal(h.nodes.ferrariCodeBox.hidden,false);assert.equal(h.nodes.ferrariSendCode.disabled,false);assert.equal(h.removed.length,1);});
for(const [name,action] of [['host rejection',c=>c['error-callback']('110200')],['expired challenge',c=>c['expired-callback']()],['interaction timeout',c=>c['timeout-callback']()],['unsupported browser',c=>c['unsupported-callback']()],['empty token',c=>c.callback('')],['render failure',()=>{throw Error('bad render')}]]){
 test(name+' never sends an SMS request and unlocks the button',async()=>{const h=harness([action]);await h.send();assert.equal(h.requests.length,0);assert.equal(h.nodes.ferrariSendCode.disabled,false);if(name==='host rejection')assert.match(h.messages.at(-1),/TS-110200/);});
}
test('manual retry after a failure obtains a fresh token',async()=>{const h=harness([c=>c['error-callback']('200500'),c=>c.callback('fresh-token')]);await h.send();assert.equal(h.requests.length,0);await h.send();assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.token,'fresh-token');assert.equal(h.removed.length,2);});

test('async script uses the Cloudflare onload callback, never turnstile.ready()',async()=>{const h=harness([c=>c.callback('loaded-token')],true);await h.send();assert.equal(h.scripts.length,1);assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.token,'loaded-token');assert.equal(h.nodes.ferrariSendCode.disabled,false);});
