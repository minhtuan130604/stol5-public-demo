import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createDesk} from './desk.mjs';
import {analyzeBusiness} from './analytics.mjs';
import {appSource,uiContext,mockDeskFetch,mockActor} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
const css=await readFile(new URL('./public/polish.css',import.meta.url),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
async function harness(role='owner',hash='#admin',seed=()=>{}){
 const desk=createDesk();seed(desk);const events={},root={innerHTML:'',querySelector:()=>null};
 const actor={...mockActor,id:role==='owner'?'public-demo-admin':role==='cashier'?'public-demo-kassa':'ui-test-waiter',role};
 const nav=['tables','kitchen','cash','more'].map(view=>({dataset:{view},setAttribute(key,value){this[key]=value;}}));
 const connection={},toast={},title={},badge={},dialog={innerHTML:'',open:false,showModal(){this.open=true;},close(){this.open=false;}};
 const location={hash};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#workspace-name':title,'#actor-badge':badge,'#history-dialog':dialog,'#admin-dialog':dialog}[s]),querySelectorAll:s=>s==='[data-view]'?nav:[],addEventListener:(k,fn)=>events[k]=fn};
 const env={document,location,history:{replaceState(a,b,v){location.hash=v}},window:{scrollTo(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:async(path,options)=>{if(path==='/api/users')return {ok:true,json:async()=>({users:[{id:'owner',name:'Владелец',login:'owner',role:'owner',active:true},{id:'cashier',name:'Кассир',login:'cashier',role:'cashier',active:false}]})};const r=mockDeskFetch(desk,path,options,actor);return {...r,json:async()=>({...await r.json(),analytics:analyzeBusiness(desk.snapshot())})};}};
 runInNewContext(source,uiContext(env,{floor:false}));
 await tick();
 const click=async dataset=>{await events.click({target:{closest:()=>({dataset})}});await tick();};
 return {desk,root,nav,click,location,badge,dialog,search:async(id,value)=>{await events.input({target:{id,value}});await tick();},active:()=>nav.filter(n=>n['aria-pressed']==='true').map(n=>n.dataset.view)};
}




test('UI-05 all owner sections and custom reporting controls remain accessible',async()=>{
 const h=await harness();
 assert.equal((h.root.innerHTML.match(/data-action="admin-tab"/g)||[]).length,5);
 assert.match(h.root.innerHTML,/id="report-custom-period" data-keep-open><summary>Свой период/);
 assert.match(h.root.innerHTML,/id="report-date-form"/);
 assert.match(h.root.innerHTML,/Чистая выручка/);
 assert.match(h.root.innerHTML,/Без изменений/);
 assert.match(h.root.innerHTML,/Хиты продаж/);
 await h.click({action:'analytics-period',id:'week'});
 assert.match(h.root.innerHTML,/class="chosen" data-action="analytics-period" data-id="week"/);
 await h.click({action:'admin-tab',id:'staff'});
 assert.match(h.root.innerHTML,/Активные аккаунты/);assert.match(h.root.innerHTML,/1 \/ 2/);assert.match(h.root.innerHTML,/Отключён/);
 assert.match(h.root.innerHTML,/data-action="staff-edit" data-id="cashier"/);
 assert.doesNotMatch(h.root.innerHTML,/data-action="staff-edit" data-id="owner"/);
});
test('UI-05 menu displays variant prices and status without mutating catalog or permissions',async()=>{
 const h=await harness(),before=h.desk.snapshot();
 await h.click({action:'admin-tab',id:'menu'});
 assert.match(h.root.innerHTML,/admin-menu-card/);
 assert.match(h.root.innerHTML,/admin-menu-value"><b>[^<]+₽/);
 assert.match(h.root.innerHTML,/data-action="menu-toggle"/);
 assert.match(h.root.innerHTML,/data-action="menu-edit"/);
 assert.match(h.root.innerHTML,/data-action="discount-settings-open"/);
 await h.search('admin-search','Нет такого блюда');assert.match(h.root.innerHTML,/Ничего не найдено/);
 assert.deepEqual(h.desk.snapshot(),before);
 const kassa=await harness('cashier','#more');
 assert.doesNotMatch(kassa.root.innerHTML,/data-action="admin-open"/);
});
