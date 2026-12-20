import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('./overview.js',import.meta.url),'utf8');
function setup(){
 const nodes=new Map(),nav=['home','rides','wallet','monitor'].map(k=>({dataset:{adminNav:k},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}}));
 const root={querySelectorAll:()=>nav,scrollTop:20};
 const get=id=>id==='adminPanel'?root:(nodes.get(id)||nodes.set(id,{textContent:'',style:{}}).get(id));
 const context={document:{getElementById:get},window:{},user:{uid:'admin-test'},isAdminUser:true,Intl};
 vm.runInNewContext(code,context);
 return {api:context.window.jayekAdminOverview,get,context,nav,root};
}
const data={users:[{role:'driver',approved:true,walletBalanceMinor:3000},{role:'driver',approved:false,walletBalanceMinor:-5000},{role:'driver',approved:true,walletBalanceMinor:'bad'},{role:'customer',walletBalanceMinor:900000},{role:'admin'}],rides:[{status:'accepted'},{status:'completed'},{status:'cancelled'},{status:'pending'},{status:'special'}],topups:[{status:'pending'},{status:'approved'}],apps:[]};
const fmt=n=>new Intl.NumberFormat('ar-LY',{maximumFractionDigits:0}).format(n);
const money=n=>new Intl.NumberFormat('ar-LY',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n/100)+' د.ل';
test('actual snapshot-derived metrics distinguish drivers, trips and pending topups',()=>{
 const t=setup();t.api.render(data);
 assert.equal(t.get('overviewDrivers').textContent,fmt(2));assert.equal(t.get('overviewAccounts').textContent,fmt(1));assert.equal(t.get('overviewRides').textContent,fmt(5));assert.equal(t.get('overviewActive').textContent,fmt(1));assert.equal(t.get('overviewPending').textContent,fmt(1));
 for(const k of ['pending','accepted','cancelled','completed','other']){assert.equal(t.get('overviewRideCount-'+k).textContent,fmt(1));assert.equal(t.get('overviewRideBar-'+k).style.width,'20%');}
 assert.match(t.get('overviewScope').textContent,/100/);
});
test('financial summary displays only driver balances, excluding invalid and passenger balances',()=>{
 const t=setup();t.api.render(data);assert.equal(t.get('overviewCredit').textContent,money(3000));assert.equal(t.get('overviewDebt').textContent,money(5000));assert.match(t.get('overviewBalanceScope').textContent,/مستبعد/);assert.match(t.get('overviewBalanceScope').textContent,/ليست إيرادات/);
});
test('error clears previous data, non-admin cannot render, navigation remains independent',()=>{
 const t=setup();t.api.render(data);t.api.error();assert.equal(t.get('overviewDrivers').textContent,'—');assert.equal(t.get('overviewRideBar-completed').style.width,'0%');
 t.context.isAdminUser=false;t.api.render(data);assert.equal(t.get('overviewDrivers').textContent,'—');
 t.api.select('wallet');assert.equal(t.nav.find(n=>n.dataset.adminNav==='wallet')['aria-current'],'page');assert.equal(t.root.scrollTop,0);t.api.select(null);assert.equal(t.nav[0]['aria-current'],'page');
});
