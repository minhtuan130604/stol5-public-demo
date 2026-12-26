import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createDesk} from './desk.mjs';
import {appSource,uiContext,mockDeskFetch,mockActor} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
const css=await readFile(new URL('./public/polish.css',import.meta.url),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
async function harness(role='owner',hash='#cash',seed=()=>{}){
 const desk=createDesk();seed(desk);const events={},root={innerHTML:'',querySelector:()=>null};
 const actor={...mockActor,id:role==='owner'?'public-demo-admin':role==='cashier'?'public-demo-kassa':'ui-test-waiter',role};
 const nav=['tables','kitchen','cash','more'].map(view=>({dataset:{view},setAttribute(key,value){this[key]=value;}}));
 const connection={},toast={},title={},badge={};
 const location={hash};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#workspace-name':title,'#actor-badge':badge}[s]),querySelectorAll:s=>s==='[data-view]'?nav:[],addEventListener:(k,fn)=>events[k]=fn};
 const env={document,location,history:{replaceState(a,b,v){location.hash=v}},window:{scrollTo(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:async(path,options)=>mockDeskFetch(desk,path,options,actor)};
 runInNewContext(source,uiContext(env,{floor:false}));
 await tick();
 const click=async dataset=>{await events.click({target:{closest:()=>({dataset})}});await tick();};
 return {desk,root,nav,click,location,badge,active:()=>nav.filter(n=>n['aria-pressed']==='true').map(n=>n.dataset.view)};
}


test('UI-03 empty and draft cash states have contextual actions and shift footer',async()=>{
 const empty=await harness('cashier');
 assert.match(empty.root.innerHTML,/Нет позиций к оплате/);
 assert.match(empty.root.innerHTML,/Перейти в зал/);
 assert.doesNotMatch(empty.root.innerHTML,/data-action="discount-open"/);
 assert.ok(empty.root.innerHTML.indexOf('cash-shift-footer')>empty.root.innerHTML.indexOf('cash-layout'));
 assert.match(empty.root.innerHTML,/data-action="shift-open"/);
 const draft=await harness('cashier','#cash',desk=>{const dish=desk.snapshot().catalog.find(m=>m.variants.length===1).variants[0];desk.apply({action:'add',table:5,dish:dish.id});});
 assert.match(draft.root.innerHTML,/1 поз. не отправлено на кухню/);
 assert.match(draft.root.innerHTML,/data-view="floor">К заказу/);
 assert.doesNotMatch(draft.root.innerHTML,/data-action="discount-open"/);
 assert.match(draft.root.innerHTML,/cash-open[^>]*disabled/);
 await draft.click({view:'floor'});assert.match(draft.root.innerHTML,/Заказ · 1/);
});
test('UI-03 selection controls preserve independent portions and never alter state before payment',async()=>{
 const h=await harness('cashier','#cash',desk=>{
  const dish=desk.snapshot().catalog.find(m=>m.variants.length===1).variants[0];
  desk.apply({action:'add',table:5,dish:dish.id});desk.apply({action:'add',table:5,dish:dish.id});desk.apply({action:'send',table:5});
 });
 const before=h.desk.snapshot();
 assert.match(h.root.innerHTML,/data-action="discount-open"/);
 assert.match(h.root.innerHTML,/Выбрано: 0 \/ 2/);
 await h.click({action:'select-all'});assert.match(h.root.innerHTML,/Выбрано: 2 \/ 2/);
 await h.click({action:'cash-mobile-tab',id:'pay'});assert.match(h.root.innerHTML,/mobile-cash-pay/);
 assert.match(h.root.innerHTML,/Выбрано к оплате<small>2 поз\.<\/small>/);
 await h.click({action:'cash-mobile-tab',id:'items'});await h.click({action:'select-none'});
 assert.match(h.root.innerHTML,/Выбрано: 0 \/ 2/);
 assert.deepEqual(h.desk.snapshot(),before);
});
