import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createDesk} from './desk.mjs';
import {analyzeBusiness} from './analytics.mjs';
import {appSource,uiContext,mockState,mockActor,response} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const css=await readFile(new URL('./public/polish.css',import.meta.url),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
const owner={...mockActor,id:'public-demo-admin'},kassa={...mockActor,id:'public-demo-kassa',role:'cashier'};
function seeded(){
 const d=createDesk(),dish=d.snapshot().catalog.find(p=>p.variants.length).variants[0].id;
 d.apply({action:'shift-open',openingCash:100000});
 d.apply({action:'add',table:5,dish});d.apply({action:'add',table:5,dish});d.apply({action:'send',table:5});
 const items=d.snapshot().tables.find(t=>t.id===5).items;
 const total=items.reduce((a,i)=>a+i.price,0);
 d.apply({action:'cash-pay',table:5,ids:items.map(i=>i.id),received:total});
 d.apply({action:'refund',id:d.snapshot().orders[0].id,ids:[items[0].id],reason:'QA'});
 d.apply({action:'shift-expense',amount:10000,reason:'QA'});
 return d;
}
async function harness(d=createDesk()){
 let actor=owner,failedLogout=false,failedLogin=false,eventId=0;const timers=new Map(),root={innerHTML:'',querySelector:()=>null},toast={hidden:true,textContent:''},nodes={'#app':root,'#toast':toast,'#connection':{}};
 const location={hash:'#admin'};
 const ctx=uiContext({document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener(){}},location,history:{replaceState(a,b,v){location.hash=v}},window:{scrollTo(){}},setInterval:()=>0,setTimeout(fn){const id=++eventId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),fetch:async(path,options)=>{
  if(path==='/api/logout'){if(failedLogout)return response({error:'failed'},500);actor=null;return response({ok:true});}
  if(path==='/api/demo-login'){if(failedLogin)return response({error:'Ошибка входа'},403);actor=JSON.parse(options.body).mode==='admin'?owner:kassa;return response({user:actor});}
  if(path==='/api/state')return actor?response({...mockState(d,actor),analytics:analyzeBusiness(d.snapshot())}):response({publicDemo:true,needsSetup:false},401);
  throw Error('Unexpected request '+path);
 }},{floor:false});
 runInNewContext(source+'\n;globalThis.hooks={flash,refresh,logout,publicDemoLogin,period:(p)=>{analyticsPeriod=p;render();}};',ctx);
 await tick();
 return {root,toast,timers,hooks:ctx.hooks,changeActor:a=>actor=a,failLogout:()=>failedLogout=true,failLogin:()=>failedLogin=true};
}
const rects=markup=>[...markup.matchAll(/<rect class="(bar-\w+)" x="\d+" y="([^"]+)" width="20" height="([^"]+)"\s*\/>/g)].map(m=>({key:m[1],y:Number(m[2]),h:Number(m[3])}));
test('UI-06C report uses CSP-safe numeric geometry for all three real financial series',async()=>{
 const d=seeded(),before=d.snapshot(),h=await harness(d),current=analyzeBusiness(before).periods.day.current;
 const markup=h.root.innerHTML,chart=markup.match(/<div class="analytics-chart">[\s\S]*?<div class="chart-key">/)[0],r=rects(chart);
 assert.doesNotMatch(chart,/\bstyle=|--days/);assert.match(chart,/viewBox="0 0 72 100"/);
 assert.equal(r.length,3);const max=Math.max(current.gross,current.refunds,current.expenses);
 for(const [i,key] of ['gross','refunds','expenses'].entries()){assert.ok(current[key]>0);assert.ok(Math.abs(r[i].h-current[key]/max*100)<1e-8);assert.ok(Math.abs(r[i].y+r[i].h-100)<1e-8);}
 assert.doesNotMatch(markup,/Нет операций за период/);
 assert.match(markup,/По дням · точные суммы/);
 assert.deepEqual(d.snapshot(),before);
 h.hooks.period('week');assert.equal(rects(h.root.innerHTML).length,21);
 h.hooks.period('month');assert.equal(rects(h.root.innerHTML).length,analyzeBusiness(before).periods.month.current.timeline.length*3);
 assert.match(css,/\.chart-day\{flex:1 0 34px;min-width:34px\}/);
});
test('UI-06C empty report never invents amounts or nonzero bars',async()=>{
 const h=await harness();assert.match(h.root.innerHTML,/Нет операций за период/);
 assert.equal(rects(h.root.innerHTML).length,3);assert.ok(rects(h.root.innerHTML).every(r=>r.h===0&&r.y===100));
});
test('UI-06C successful logout and demo login clear old toast and timer',async()=>{
 const h=await harness();h.hooks.flash('Старое сообщение');assert.equal(h.toast.hidden,false);assert.equal(h.timers.size,1);
 await h.hooks.logout();await tick();assert.match(h.root.innerHTML,/demo-auth/);
 assert.equal(h.toast.hidden,true);assert.equal(h.toast.textContent,'');assert.equal(h.timers.size,0);
 h.hooks.flash('Ошибка входа из предыдущей попытки');
 await h.hooks.publicDemoLogin('kassa');await h.hooks.refresh(true);await tick();
 assert.equal(h.toast.hidden,true);assert.equal(h.toast.textContent,'');assert.equal(h.timers.size,0);
 assert.match(h.root.innerHTML,/hall-grid/);
});
test('UI-06C remote actor change clears stale toast; same actor and failed logout keep current feedback',async()=>{
 const h=await harness();h.hooks.flash('Старый результат');await h.hooks.refresh(true);assert.equal(h.toast.hidden,false);
 h.changeActor(kassa);await h.hooks.refresh(true);assert.equal(h.toast.hidden,true);assert.equal(h.toast.textContent,'');
 h.failLogout();await h.hooks.logout();await tick();assert.equal(h.toast.hidden,false);assert.match(h.toast.textContent,/Не удалось выйти/);
});
test('UI-06C unsuccessful login keeps current error visible',async()=>{
 const h=await harness();await h.hooks.logout();await tick();h.failLogin();await h.hooks.publicDemoLogin('kassa');
 assert.equal(h.toast.hidden,false);assert.equal(h.toast.textContent,'Ошибка входа');assert.match(h.root.innerHTML,/demo-auth/);
});
