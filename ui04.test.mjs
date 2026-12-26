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
 const connection={},toast={},title={},badge={},dialog={innerHTML:'',open:false,showModal(){this.open=true;},close(){this.open=false;}};
 const location={hash};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#workspace-name':title,'#actor-badge':badge,'#history-dialog':dialog}[s]),querySelectorAll:s=>s==='[data-view]'?nav:[],addEventListener:(k,fn)=>events[k]=fn};
 const env={document,location,history:{replaceState(a,b,v){location.hash=v}},window:{scrollTo(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:async(path,options)=>mockDeskFetch(desk,path,options,actor)};
 runInNewContext(source,uiContext(env,{floor:false}));
 await tick();
 const click=async dataset=>{await events.click({target:{closest:()=>({dataset})}});await tick();};
 return {desk,root,nav,click,location,badge,dialog,search:async(id,value)=>{await events.input({target:{id,value}});await tick();},active:()=>nav.filter(n=>n['aria-pressed']==='true').map(n=>n.dataset.view)};
}



const oneDish=desk=>desk.snapshot().catalog.find(m=>m.variants.length===1).variants[0].id;
const tableAt=(desk,id)=>desk.snapshot().tables.find(t=>t.id===id);
test('UI-04 kitchen feed groups tickets and follows an open order after a table move',async()=>{
 const h=await harness('cashier','#kitchen',desk=>{
  desk.apply({action:'add',table:5,dish:oneDish(desk)});
  desk.apply({action:'notes',table:5,changes:[{id:tableAt(desk,5).items[0].id,note:'без лука'}]});
  desk.apply({action:'send',table:5});
  desk.apply({action:'table-transfer',table:5,orderId:tableAt(desk,5).orderId,target:2,targetOrderId:null});
 });
 const before=h.desk.snapshot(),key=tableAt(h.desk,2).orderId;
 assert.match(h.root.innerHTML,/Открытые · 1/);
 assert.equal((h.root.innerHTML.match(/class="history-row kitchen-row"/g)||[]).length,1);
 assert.match(h.root.innerHTML,/Стол 02/);assert.doesNotMatch(h.root.innerHTML,/без лука/);
 await h.search('ticket-search','Стол 02');assert.match(h.root.innerHTML,/Стол 02/);
 await h.click({action:'kitchen-detail',id:key});
 assert.match(h.dialog.innerHTML,/Стол 05 → Стол 02/);assert.match(h.dialog.innerHTML,/без лука/);
 assert.match(h.dialog.innerHTML,/Повторная печать/);
 await h.click({action:'history-close'});await h.click({action:'ticket-filter',id:'archive'});
 assert.match(h.root.innerHTML,/Архив пока пуст/);assert.deepEqual(h.desk.snapshot(),before);
});
test('UI-04 history filters and refund detail retain immutable financial records',async()=>{
 const h=await harness('owner','#history',desk=>{
  for(const table of [5,6]){
   for(let n=0;n<2;n++)desk.apply({action:'add',table,dish:oneDish(desk)});
   desk.apply({action:'send',table});
   const items=tableAt(desk,table).items,amount=items.reduce((n,i)=>n+i.price,0);
   desk.apply({action:'cash-pay',table,ids:items.map(i=>i.id),received:amount,expectedAmount:amount});
   if(table===6){const order=desk.snapshot().orders[0];desk.apply({action:'refund',table,id:order.id,ids:[order.lines[0].id],reason:'Тест'});}
  }
 });
 const before=h.desk.snapshot(),ref=before.orders.find(o=>o.refunds.length);
 assert.match(h.root.innerHTML,/Все · 2/);assert.match(h.root.innerHTML,/feed-status paid/);assert.match(h.root.innerHTML,/feed-status refunded/);
 await h.click({action:'history-filter',id:'refunds'});
 assert.match(h.root.innerHTML,/Частичный возврат/);assert.doesNotMatch(h.root.innerHTML,/Стол 05/);
 await h.click({action:'history-open',id:ref.id});
 assert.match(h.dialog.innerHTML,/После возвратов/);assert.match(h.dialog.innerHTML,/Повторная печать/);
 assert.match(h.dialog.innerHTML,/Оформить возврат/);
 await h.click({action:'history-close'});
 await h.search('history-search','Нет такого стола');assert.match(h.root.innerHTML,/ничего не найдено/);
 assert.deepEqual(h.desk.snapshot(),before);
});
