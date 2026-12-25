import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createDesk as newDesk } from './desk.mjs';
import { analyzeBusiness } from './analytics.mjs';
import { createServer } from './server.mjs';

test('HTTP: order, kitchen batches, split repeated portions, terminal/receipts', async t=>{
 const server=createServer(newDesk({useLegacyMenu:true}),{unsafeTestOnly:true}).listen(0,'127.0.0.1');
 t.after(()=>server.close()); await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const get=async path=>await fetch(base+path);
 const state=async()=>await (await get('/api/state')).json();
 const table=async(id=5)=>(await state()).tables.find(x=>x.id===id);
 const act=async(action,values={},status=200)=>{
  const response=await fetch(base+'/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,table:5,...values})});
  const result=await response.json();assert.equal(response.status,status,result.error);return result;
 };
 assert.match(await (await get('/')).text(), /Стол 5/);
 assert.equal((await get('/app.js')).status,200);
 assert.equal((await get('/style.css')).status,200);
 assert.equal((await get('/desk.mjs')).status,404);
 await act('add',{dish:'pho'});await act('add',{dish:'pho'});await act('add',{dish:'tea'});
 let {items}=await table();
 let [a,b,c]=items.map(i=>i.id); assert.equal(new Set([a,b,c]).size,3);
 assert.deepEqual(items.map(i=>i.kitchen),['draft','draft','draft']);assert.equal((await table(6)).items.length,0);
 await act('start',{method:'card',ids:[a]},409);
 await act('send');
 let batch=(await table()).items[0].batch;
 assert.ok((await table()).items.every(i=>i.batch===batch&&i.kitchen==='sent'));
 const ticket=(await state()).tickets[0];assert.equal(ticket.table,5);assert.deepEqual(ticket.lines,[{name:'Фо бо',qty:2},{name:'Жасминовый чай',qty:1}]);
 await act('send',{},409); await act('remove',{id:a},409);
 await act('add',{dish:'roll'});let d=(await table()).items[3].id;
 await act('send');let batch2=(await table()).items[3].batch;assert.notEqual(batch,batch2);
 assert.deepEqual((await state()).tickets[0].lines,[{name:'Нэм',qty:1}]);
 await act('start',{ids:[a,a],method:'card'},409);
 await act('start',{ids:[a],method:'card'});
 let sale=(await table()).sales.at(-1);assert.equal(sale.amount,59000);assert.equal(sale.status,'pending');
 await act('start',{ids:[b],method:'card'},409);
 await act('finish',{id:sale.id,status:'declined'});assert.equal((await table()).items[0].payment,'unpaid');
 await act('start',{ids:[a],method:'sbp'});sale=(await table()).sales.at(-1);
 await act('finish',{id:sale.id,status:'paid'});await act('finish',{id:sale.id,status:'paid'},409);
 assert.deepEqual((await table()).items.map(i=>i.payment),['paid','unpaid','unpaid','unpaid']);
 await act('start',{ids:[a],method:'card'},409);assert.equal((await table()).items.length,4);
 await act('start',{ids:[b,c,d],method:'card'});sale=(await table()).sales.at(-1);assert.equal(sale.amount,109000);
 await act('finish',{id:sale.id,status:'paid'});
 assert.equal((await table()).items.length,0);
 const history=await state();assert.equal(history.receipts.length,2);assert.equal(history.tickets.length,2);
 assert.equal(history.receipts[0].lines.length,3);
 await act('finish',{id:sale.id,status:'paid'},409);
 await act('add',{dish:'tea'});assert.equal((await table()).items.length,1);assert.equal((await state()).receipts.length,2);
});

test('draft quantity subtracts only a draft; draft keeps table open after last sent item is paid', async()=>{
 const {createDesk}=await import('./desk.mjs'); const desk=createDesk({useLegacyMenu:true});
 const act=(action,o={})=>desk.apply({action,table:5,...o});
 const t=()=>desk.snapshot().tables[4];
 act('add',{dish:'pho'});act('add',{dish:'pho'});act('remove',{id:t().items[1].id});assert.equal(t().items.length,1);
 act('send');const sent=t().items[0].id;
 act('add',{dish:'pho'});const draft=t().items[1].id;
 assert.throws(()=>act('remove',{id:sent}));
 act('start',{ids:[sent],method:'card'});act('finish',{id:t().sales[0].id,status:'paid'});
 assert.equal(t().items.length,2);assert.equal(t().items[1].id,draft);
});

test('UI render and handlers: quantity buttons, printed kitchen content, free table and retained receipt', async()=>{
 const {readFile}=await import('node:fs/promises');
 const {runInNewContext}=await import('node:vm');
 const {createDesk}=await import('./desk.mjs');
 const desk=createDesk({useLegacyMenu:true}), events={};
 const root={innerHTML:'',querySelector:()=>null}, connection={}, toast={}, paper={
  innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}
 };
 let prints=0;
 const cashBox={...paper,querySelector:()=>({focus(){}})}; const sg={...paper}; const hg={...paper}; const tg={...paper}; const grid={innerHTML:''}; const notes={...paper,querySelector:()=>null};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#receipt':paper,'#menu-grid':grid,'#notes':notes,'#cash-dialog':cashBox,'#service-dialog':sg,'#history-dialog':hg,'#table-dialog':tg}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 const globals={document,location:{hash:''},history:{replaceState(){}},window:{print(){prints++}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},
  fetch:async(path,options)=>({ok:true,json:async()=>options?.method==='POST'?desk.apply(JSON.parse(options.body)):desk.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset)=>{events.click({target:{closest:()=>({dataset})}});await tick();};
 assert.match(root.innerHTML,/Поиск по меню/);
 events.input({target:{id:'menu-search',value:'  ФО  бо '}});
 assert.match(grid.innerHTML,/Фо бо/);assert.doesNotMatch(grid.innerHTML,/Жасминовый чай/);
 events.input({target:{id:'menu-search',value:'нет такого'}});
 assert.match(grid.innerHTML,/Ничего не найдено/);
 events.input({target:{id:'menu-search',value:''}});
 assert.match(grid.innerHTML,/Жасминовый чай/);
 await click({action:'add',id:'pho'});assert.match(root.innerHTML,/Уменьшить: Фо бо/);assert.match(root.innerHTML,/Добавить: Фо бо/);
 await click({action:'add',id:'pho'});await click({action:'notes',id:'pho'});
 assert.match(notes.innerHTML,/Количество порций с примечанием/);assert.doesNotMatch(notes.innerHTML,/Порция №2/);
 const commonFields=desk.snapshot().tables[4].items.map(i=>({dataset:{noteId:i.id},value:''}));
 await events.submit({target:{id:'note-form',dataset:{mode:'common'},elements:{commonNote:{value:'без лука'},noteCount:{value:'2'}},querySelectorAll:()=>commonFields},preventDefault(){}});
 assert.ok(desk.snapshot().tables[4].items.every(i=>i.note==='без лука'));
 await click({action:'notes',id:'pho'});await click({action:'notes-individual',id:'pho'});
 assert.match(notes.innerHTML,/Порция №2/);
 const fields=desk.snapshot().tables[4].items.map((i,n)=>({dataset:{noteId:i.id},value:n?'поострее':'без лука'}));
 await events.submit({target:{id:'note-form',querySelectorAll:()=>fields},preventDefault(){}});
 assert.equal(notes.open,false);assert.match(root.innerHTML,/без лука/);
 await click({action:'service-fast',id:'away'});assert.ok(desk.snapshot().tables[4].items.every(i=>i.service==='away'));
 await click({action:'service-fast',id:'here'});assert.ok(desk.snapshot().tables[4].items.every(i=>i.service==='here'));
 await click({action:'service-item',id:'pho'});assert.match(sg.innerHTML,/Порция 2/);assert.match(sg.innerHTML,/Все с собой/);
 const servings=desk.snapshot().tables[4].items.map((i,n)=>({dataset:{portionId:i.id},querySelector:()=>({value:n?'away':'here'})}));
 await events.submit({target:{id:'service-form',dataset:{mode:'portions',table:'5'},querySelectorAll:()=>servings},preventDefault(){}});
 assert.equal(sg.open,false);
 assert.match(root.innerHTML,/В зале · 1/);assert.match(root.innerHTML,/С собой · 1/);
 assert.doesNotMatch(root.innerHTML,/В зале ↔/);
 await click({action:'send'});assert.equal(prints,1);
 assert.match(paper.innerHTML,/Стол 05/);assert.match(paper.innerHTML,/Фо бо/);assert.match(paper.innerHTML,/В ЗАЛЕ/);assert.match(paper.innerHTML,/С СОБОЙ/);assert.equal((paper.innerHTML.match(/class="print-unified"/g)||[]).length,1);assert.match(paper.innerHTML,/без лука/);assert.match(paper.innerHTML,/поострее/);assert.equal((paper.innerHTML.match(/×1/g)||[]).length,2);assert.doesNotMatch(paper.innerHTML,/₽/);
 await click({action:'dismiss'});await click({view:'kitchen'});assert.match(root.innerHTML,/Кухонные талоны/);assert.match(root.innerHTML,/Открытые · 1/);assert.equal((root.innerHTML.match(/class="history-row kitchen-row"/g)||[]).length,1);assert.doesNotMatch(root.innerHTML,/без лука/);await click({action:"kitchen-detail",id:desk.snapshot().tickets[0].orderId});assert.match(hg.innerHTML,/без лука/);assert.match(hg.innerHTML,/поострее/);assert.match(hg.innerHTML,/Повторная печать/);await click({action:"history-close"});assert.doesNotMatch(root.innerHTML,/Начать готовить/);
 await click({view:'cash'});
 await click({action:'select-all'});assert.match(root.innerHTML,/Выбрано: 2 \/ 2/);assert.match(root.innerHTML,/К оплате/);
 await click({action:'select-none'});assert.match(root.innerHTML,/Выбрано: 0 \/ 2/);assert.equal(desk.snapshot().tables[4].items.length,2);
 await click({action:'select-all'});await click({action:'cash-open'});assert.match(cashBox.innerHTML,/Получено от гостя/);
 const cashDom={'#cash-change':{},'#cash-error':{},'[type=submit]':{}};
 const cashForm={elements:{received:{value:'1 500,50'}},querySelector:k=>cashDom[k]};
 events.input({target:{id:'cash-received',form:cashForm}});
 assert.match(cashDom['#cash-change'].textContent,/320,5/);
 cashForm.elements.received.value='1000';events.input({target:{id:'cash-received',form:cashForm}});
 assert.equal(cashDom['[type=submit]'].disabled,true);assert.match(cashDom['#cash-error'].textContent,/Не хватает/);
 await click({action:'cash-close'});await click({action:'select-none'});
 for(const item of desk.snapshot().tables[4].items){
  events.change({target:{dataset:{unit:item.id},checked:true}});
  await click({action:'card'});await click({action:'paid',id:desk.snapshot().tables[4].sales.at(-1).id});
 }
 assert.match(root.innerHTML,/Стол 05<\/strong><small>Свободен/);
 assert.match(root.innerHTML,/Показать чек/);
 await click({action:'table-picker'});assert.match(tg.innerHTML,/Поиск по номеру/);
 await click({action:'table',id:'5'});assert.equal(tg.open,false);
 await click({view:'kitchen'});assert.match(root.innerHTML,/Открытые · 0/);
 await click({action:'ticket-filter',id:'archive'});assert.match(root.innerHTML,/Талон № 001/);
 await click({view:'history'});assert.match(root.innerHTML,/История заказов/);
 const order=desk.snapshot().orders[0];
 await click({action:'history-open',id:order.id});assert.match(hg.innerHTML,/без лука/);assert.match(hg.innerHTML,/поострее/);
 await click({action:'refund-open',id:order.id});assert.match(hg.innerHTML,/Причина возврата/);
 await events.submit({target:{id:'refund-form',dataset:{id:order.id},elements:{reason:{value:'Ошибка'}},querySelectorAll:()=>[{value:order.lines[0].id}]},preventDefault(){}});
 assert.match(hg.innerHTML,/Частичный возврат/);assert.match(hg.innerHTML,/Возвращено/);
 const prior=desk.snapshot();await click({action:'reprint',id:prior.receipts[0].id});
 assert.match(paper.innerHTML,/НЕФИСКАЛЬНЫЙ · ДЕМО · КОПИЯ/);assert.match(paper.innerHTML,/Заказ № 001/);
 assert.equal(prints,2);assert.deepEqual(desk.snapshot(),prior);
 await click({action:'dismiss'});await click({view:'floor'});
 for(let n=0;n<7;n++)await click({action:'add',id:'pho'});
 await click({action:'notes',id:'pho'});
 assert.match(notes.innerHTML,/из 7/);assert.match(notes.innerHTML,/name="noteCount"[^>]+value="1"/);
 const seven=desk.snapshot().tables[4].items.map(i=>({dataset:{noteId:i.id},value:''}));
 await events.submit({target:{id:'note-form',dataset:{mode:'common'},elements:{commonNote:{value:'без лука'},noteCount:{value:'1'}},querySelectorAll:()=>seven},preventDefault(){}});
 assert.equal(desk.snapshot().tables[4].items.filter(i=>i.note==='без лука').length,1);
 assert.match(root.innerHTML,/1 порция — без лука/);
 await click({action:'send'});assert.match(paper.innerHTML,/×7/);assert.match(paper.innerHTML,/1 порция — без лука/);assert.match(paper.innerHTML,/Phở bò/);
 assert.equal((paper.innerHTML.match(/<strong>Фо бо<\/strong>/g)||[]).length,1);


});

test('notes are validated atomically, locked after send, and group only identical portions', async()=>{
 const {createDesk}=await import('./desk.mjs'); const desk=createDesk({useLegacyMenu:true});
 const act=(action,o={})=>desk.apply({action,table:5,...o});
 for(let j=0;j<3;j++)act('add',{dish:'pho'});
 const [a,b,c]=desk.snapshot().tables[4].items.map(i=>i.id);
 assert.throws(()=>act('notes',{changes:[{id:a,note:'без лука'},{id:b,note:'не\nнадо'}]}));
 assert.equal(desk.snapshot().tables[4].items[0].note,'');
 act('notes',{changes:[{id:a,note:' без лука '},{id:b,note:'поострее'},{id:c,note:'без лука'}]});
 act('send');
 assert.deepEqual(desk.snapshot().tickets[0].lines,[{name:'Фо бо',qty:2,note:'без лука'},{name:'Фо бо',qty:1,note:'поострее'}]);
 assert.throws(()=>act('notes',{changes:[{id:a,note:''}]}));
});

test('tables can grow and shrink without deleting closed orders; partial refunds are atomic',async()=>{
 const {createDesk}=await import('./desk.mjs');
 let saved;const desk=createDesk({useLegacyMenu:true,persist:s=>saved=JSON.stringify(s)});
 const act=(action,o={})=>desk.apply({action,table:12,...o});const t=()=>desk.snapshot().tables.find(x=>x.id===12);
 for(let number=7;number<=40;number++)act('table-add',{number});
 assert.equal(desk.snapshot().tables.length,40);
 assert.throws(()=>act('table-add',{number:12}),/уже есть/);
 assert.throws(()=>act('table-add',{number:0}),/от 1/);
 act('add',{dish:'pho'});act('add',{dish:'pho'});act('add',{dish:'tea'});
 assert.throws(()=>act('table-remove'),/открытым/);
 const [a,b,c]=t().items.map(i=>i.id);act('notes',{changes:[{id:a,note:'без лука'}]});act('send');
 for(const [ids,method] of [[[a],'sbp'],[[b,c],'card']]){
   act('start',{ids,method});act('finish',{id:t().sales.at(-1).id,status:'paid'});
 }
 assert.equal(t().items.length,0);
 const order=desk.snapshot().orders[0];assert.equal(order.amount,136000);assert.equal(order.lines[0].note,'без лука');assert.equal(order.payments.length,2);
 act('refund',{id:order.id,ids:[a,b],reason:'Ошибка заказа'});
 const result=desk.snapshot().orders[0];assert.equal(result.refunds[0].amount,118000);
 assert.deepEqual(result.refunds[0].payments.map(x=>x.method),['sbp','card']);
 assert.throws(()=>act('refund',{id:order.id,ids:[a,c],reason:'Повтор'}),/уже возвращена/);
 assert.deepEqual(desk.snapshot().orders[0],result);
 act('refund',{id:order.id,ids:[c],reason:'Остаток'});
 assert.equal(desk.snapshot().orders[0].refunds.reduce((n,r)=>n+r.amount,0),order.amount);
 act('table-remove');assert.equal(t(),undefined);
 const restored=createDesk({initial:JSON.parse(saved)}).snapshot();
 assert.equal(restored.orders[0].id,order.id);assert.equal(restored.orders[0].refunds.length,2);
 assert.ok(!restored.tables.some(x=>x.id===12));
});

test('failed save rolls back the operation',async()=>{
 const {createDesk}=await import('./desk.mjs');const desk=createDesk({persist(){throw Error('disk');}});
 const original=desk.snapshot();
 assert.throws(()=>desk.apply({action:'table-add',number:8}),/disk/);
 assert.deepEqual(desk.snapshot(),original);
});

test('cash payment by HTTP: 5 480 ₽ plus change, previous V4 persistence and mixed history',async t=>{
 const {createDesk}=await import('./desk.mjs');
 const old=createDesk({useLegacyMenu:true}).snapshot();delete old.apiRevision;
 const desk=createDesk({initial:old,useLegacyMenu:true});
 const server=createServer(desk,{unsafeTestOnly:true}).listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const act=async(action,options={},status=200)=>{
   const r=await fetch(base+'/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,table:2,...options})});
   const data=await r.json();assert.equal(r.status,status,data.error);return data;
 };
 for(const dish of ['salad','roll','bun','pho','roll','tea','roll','bun',...Array(8).fill('coffee')])await act('add',{dish});
 const table=()=>desk.snapshot().tables.find(x=>x.id===2);
 const ids=table().items.map(i=>i.id);assert.equal(ids.length,16);
 await act('cash-pay',{ids,received:600000},409);await act('send');
 await act('cash-pay',{ids,received:547999},409);
 await act('cash-pay',{ids:[ids[0],ids[0]],received:600000},409);
 await act('start',{ids:[ids[0]],method:'card'});const pending=table().sales.at(-1);
 await act('cash-pay',{ids:ids.slice(1),received:600000},409);
 await act('finish',{id:pending.id,status:'declined'});
 const paid=await act('cash-pay',{ids,received:600000});
 assert.equal(paid.apiRevision,25);assert.equal(paid.receipts[0].amount,548000);assert.equal(paid.receipts[0].change,52000);
 assert.equal(table().items.length,0);assert.equal(paid.orders[0].payments[0].received,600000);
 await act('cash-pay',{ids,received:600000},409);
 const refund=await act('refund',{id:paid.orders[0].id,ids:[ids[0]],reason:'Ошибка'});
 assert.equal(refund.orders[0].refunds[0].payments[0].method,'cash');
});

test('real menu: variant pricing, old draft compatibility, notes, kitchen and split settlement',()=>{
 const legacy=newDesk({useLegacyMenu:true});
 const actOld=(action,o={})=>legacy.apply({action,table:5,...o});actOld('add',{dish:'pho'});
 const desk=newDesk({initial:legacy.snapshot()});
 const act=(action,o={})=>desk.apply({action,table:5,...o});
 const t=()=>desk.snapshot().tables.find(x=>x.id===5);
 const snap=desk.snapshot();
 assert.equal(snap.catalog.length,85);assert.ok(snap.catalog.every(p=>p.nameVi));assert.equal(snap.menuGroups.length,7);
 const all=snap.catalog.flatMap(x=>x.variants);
 assert.equal(all.length,130);assert.equal(snap.translations['Фо бо · 600 мл'],'Phở bò · 600 ml');assert.equal(snap.translations['Мьен сао · 400 г · С говядиной'],'Miến xào · 400 g · Bò');assert.equal(new Set(all.map(x=>x.id)).size,130);
 assert.equal(snap.catalog.filter(p=>p.cat==='Бизнес-ланч').length,20);
 assert.throws(()=>act('add',{dish:'s-pho-bo'}));
 act('add',{dish:'pho'});assert.equal(t().items[1].dish,'pho');act('remove',{id:t().items[1].id});
 for(const dish of ['s-pho-bo-1','s-pho-bo-2','w-pad-thai-3','d-bubble-1-2','l-set-20-1'])act('add',{dish});
 assert.deepEqual(t().items.map(i=>i.price),[59000,55000,65000,70000,50000,69000]);
 const ids=t().items.map(i=>i.id);act('notes',{changes:[{id:ids[1],note:'без кинзы'}]});
 act('send');const job=desk.snapshot().tickets[0];
 assert.ok(job.lines.some(l=>l.name==='Фо бо · 600 мл'&&l.note==='без кинзы'));
 assert.ok(job.lines.some(l=>l.name==='Фо бо · 1000 мл'));
 act('cash-pay',{ids:[ids[1],ids[2]],received:150000});
 assert.equal(desk.snapshot().receipts[0].change,30000);
 assert.equal(t().items.filter(i=>i.payment==='paid').length,2);
});
test('menu UI: category browse, global search, then choose a size',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {runInNewContext}=await import('node:vm');const events={};const desk=newDesk();
 const root={innerHTML:'',querySelector:()=>null},grid={},variant={open:false,showModal(){this.open=true},close(){this.open=false}};
 const nodes={'#app':root,'#connection':{},'#toast':{},'#menu-grid':grid,'#variant-dialog':variant};
 const env={document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},location:{hash:''},history:{replaceState(){}},setInterval(){},setTimeout(){},clearTimeout(){},fetch:async(path,o)=>({ok:true,json:async()=>o?.method==='POST'?desk.apply(JSON.parse(o.body)):desk.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),env);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(action,id)=>{events.click({target:{closest:()=>({dataset:{action,id}})}});await tick();};
 assert.match(root.innerHTML,/Позиций: 12/);assert.match(root.innerHTML,/от 550/);assert.match(root.innerHTML,/Phở bò/);
 events.input({target:{id:'menu-search',value:'pho bo'}});assert.match(grid.innerHTML,/Phở bò/);assert.doesNotMatch(grid.innerHTML,/Митай/);
 events.input({target:{id:'menu-search',value:'падтай'}});
 assert.match(grid.innerHTML,/Падтай/);assert.match(grid.innerHTML,/Митай/);
 await click('category','Напитки');await click('subcat','Кофе');
 assert.match(root.innerHTML,/Позиций: 4/);
 await click('category','Бизнес-ланч');assert.match(root.innerHTML,/10:00–16:00/);assert.match(root.innerHTML,/Сет 20/);
 await click('category','Супы');await click('variants','s-pho-bo');
 assert.match(variant.innerHTML,/1000 мл/);assert.match(variant.innerHTML,/650/);
 await click('variant-add','s-pho-bo-2');
 assert.equal(variant.open,false);assert.equal(desk.snapshot().tables[4].items[0].price,65000);assert.match(root.innerHTML,/Фо бо · 1000 мл/);
 events.click({target:{closest:()=>({dataset:{view:'tables'}})}});await tick();
 assert.match(root.innerHTML,/hall-card occupied/);assert.match(root.innerHTML,/Стол 05/);
 await click('hall-open','5');assert.match(root.innerHTML,/Фо бо · 1000 мл/);
});


test('mixed service: two tickets, retained order number and distinct daily sequences across restart and Moscow midnight',()=>{
 let time=Date.parse('2026-12-22T20:50:00Z');let saved;
 let desk=newDesk({now:()=>time,persist:s=>saved=structuredClone(s)});
 const act=(action,o={})=>desk.apply({action,table:5,...o});
 const t=()=>desk.snapshot().tables.find(x=>x.id===5);
 act('add',{dish:'s-pho-bo-1'});act('add',{dish:'s-pho-bo-1',service:'away'});
 const [a,b]=t().items.map(i=>i.id);act('notes',{changes:[{id:a,note:'без лука'},{id:b,note:'поострее'}]});
 act('send');
 const tickets=desk.snapshot().tickets;
 assert.equal(tickets.length,2);assert.equal(new Set(tickets.map(j=>j.batchGroup)).size,1);
 assert.deepEqual(tickets.map(x=>x.service).sort(),['away','here']);
 assert.deepEqual(tickets.map(x=>x.ticketNumber).sort(),[1,2]);
 assert.ok(tickets.every(x=>x.orderId===t().orderId&&x.orderNumber===1&&x.orderDate==='2026-12-22'));
 assert.throws(()=>act('service',{id:a,service:'away'}));
 act('cash-pay',{ids:[a,b],received:110000});
 const o=desk.snapshot().orders[0];assert.equal(o.orderNumber,1);
 assert.equal(o.id,tickets[0].orderId);assert.deepEqual(o.lines.map(x=>x.service),['here','away']);
 desk=newDesk({initial:saved,now:()=>time,persist:s=>saved=structuredClone(s)});
 act('add',{dish:'s-pho-bo-1'});act('send');
 assert.equal(t().orderNumber,2);assert.equal(desk.snapshot().tickets[0].ticketNumber,3);
 assert.notEqual(t().orderId,o.id);
 time=Date.parse('2026-12-22T21:05:00Z');act('add',{dish:'s-pho-bo-1',table:6});act('send',{table:6});
 const j=desk.snapshot().tickets[0];assert.equal(j.orderDate,'2026-12-23');assert.equal(j.orderNumber,1);assert.equal(j.ticketNumber,1);
});
test('Yandex order is separate from physical tables; no second payment or refund via demo POS',()=>{
 const desk=newDesk();const act=(action,o={})=>desk.apply({action,table:5,...o});
 act('delivery-add',{ref:'Y-123'});const d=desk.snapshot().tables.find(t=>t.source==='yandex');
 assert.ok(d.id<0);assert.throws(()=>act('delivery-add',{ref:'Y-123'}));
 act('add',{table:d.id,dish:'s-pho-bo-1'});const item=desk.snapshot().tables.find(t=>t.id===d.id).items[0];assert.throws(()=>act('delivery-ready',{table:d.id}));
 assert.equal(item.service,'away');assert.throws(()=>act('service',{table:d.id,id:item.id,service:'here'}));
 act('send',{table:d.id});const ticket=desk.snapshot().tickets[0];assert.equal(ticket.ref,'Y-123');assert.equal(ticket.source,'yandex');
 assert.throws(()=>act('cash-pay',{table:d.id,ids:[item.id],received:55000}));
 assert.throws(()=>act('start',{table:d.id,ids:[item.id],method:'card'}));
 assert.throws(()=>act('delivery-paid',{table:d.id,ids:[item.id]}));
 assert.throws(()=>act('delivery-paid',{table:d.id,ids:[item.id],confirmed:true}));
 act('delivery-ready',{table:d.id});
 const s=desk.snapshot(),o=s.orders[0];assert.equal(o.ref,'Y-123');assert.equal(o.fulfillment,'ready');assert.equal(o.externalPayment,'not_tracked');assert.deepEqual(o.payments,[]);assert.equal(o.amount,0);assert.equal(o.listedAmount,55000);assert.equal(s.receipts.length,0);
 assert.equal(s.tables.length,6);assert.throws(()=>act('delivery-add',{ref:'Y-123'}));
 assert.throws(()=>act('refund',{id:o.id,ids:[item.id],reason:'test'}));
});

test('bulk service only affects drafts, persists default for later units, atomic per-portion changes',()=>{
 const desk=newDesk();const act=(action,o={})=>desk.apply({action,table:5,...o});const t=()=>desk.snapshot().tables.find(x=>x.id===5);
 act('add',{dish:'s-pho-bo-1'});act('send');const old=t().items[0].id;
 act('add',{dish:'s-pho-bo-1'});act('service-all',{service:'away'});act('add',{dish:'s-pho-bo-1'});
 assert.deepEqual(t().items.map(i=>i.service),['here','away','away']);
 const [a,b]=t().items.slice(1).map(i=>i.id);
 assert.throws(()=>act('service-many',{changes:[{id:a,service:'here'},{id:old,service:'away'}]}));
 assert.equal(t().items[1].service,'away');
 act('service-many',{changes:[{id:a,service:'here'},{id:b,service:'away'}]});
 assert.deepEqual(t().items.map(i=>i.service),['here','here','away']);
 act('send');act('cash-pay',{ids:t().items.map(i=>i.id),received:165000});
 act('add',{dish:'s-pho-bo-1'});assert.equal(t().items[0].service,'here');
});
test('ten portions simultaneously take away and one common note produce one kitchen line',()=>{
 const desk=newDesk();const act=(action,o={})=>desk.apply({action,table:4,...o});
 for(let n=0;n<10;n++)act('add',{dish:'s-pho-bo-1'});
 act('service-all',{service:'away'});
 const units=desk.snapshot().tables.find(t=>t.id===4).items;
 act('notes',{changes:units.map(i=>({id:i.id,note:'без лука'}))});
 act('send');
 const tickets=desk.snapshot().tickets;assert.equal(tickets.length,1);assert.equal(tickets[0].service,'away');
 assert.deepEqual(tickets[0].lines,[{name:'Фо бо · 600 мл',nameVi:'Phở bò · 600 ml',qty:10,note:'без лука'}]);
});
test('Yandex UI creates order, shows ready without checkout, archives kitchen ticket without local sales history',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {runInNewContext}=await import('node:vm');const events={};const desk=newDesk();
 const root={innerHTML:'',querySelector:()=>null},error={},focus={focus(){}};
 const delivery={innerHTML:'',open:false,querySelector:s=>s==='#delivery-error'?error:focus,showModal(){this.open=true},close(){this.open=false}};
 const paper={innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}};
 const nodes={'#app':root,'#connection':{},'#toast':{},'#delivery-dialog':delivery,'#receipt':paper};
 const env={document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},location:{hash:''},history:{replaceState(){}},window:{prompt(){throw Error('native prompt forbidden')},confirm(){throw Error('native confirm forbidden')},print(){}},requestAnimationFrame:cb=>cb(),setInterval(){},setTimeout(){},clearTimeout(){},fetch:async(path,o)=>({ok:true,json:async()=>o?.method==='POST'?desk.apply(JSON.parse(o.body)):desk.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),env);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(action,id)=>{events.click({target:{closest:()=>({dataset:{action,id}})}});await tick();};
 await click('delivery-new');assert.equal(delivery.open,true);assert.match(delivery.innerHTML,/Новый заказ Яндекс Еда/);
 const submit=async(ref)=>events.submit({target:{id:'delivery-form',dataset:{mode:'create'},elements:{ref:{value:ref}}},preventDefault(){}});
 await submit(' ');assert.equal(delivery.open,true);assert.match(error.textContent,/Введите номер/);
 await submit('YA-477');assert.equal(delivery.open,false);assert.match(root.innerHTML,/YA-477/);
 await click('delivery-new');await submit('YA-477');assert.equal(delivery.open,true);assert.match(error.textContent,/уже записан/);
 await click('delivery-close');await click('add','s-bun-ca-1');const t=desk.snapshot().tables.find(t=>t.ref==='YA-477');
 await click('send');assert.equal(desk.snapshot().tickets[0].source,'yandex');await click('dismiss');await click('go-cash');
 assert.match(root.innerHTML,/Сборка заказа/);assert.match(root.innerHTML,/Готов/);assert.doesNotMatch(root.innerHTML,/Выбрать всё|Выбрано к оплате|Картой/);
 await click('delivery-ready');
 assert.match(root.innerHTML,/Касса/);assert.doesNotMatch(root.innerHTML,/YA-477/);
 await click('noop');events.click({target:{closest:()=>({dataset:{view:'history'}})}});await tick();assert.doesNotMatch(root.innerHTML,/YA-477/);
 events.click({target:{closest:()=>({dataset:{view:'kitchen'}})}});await tick();await click('ticket-filter','archive');assert.match(root.innerHTML,/YA-477/);
 assert.equal(desk.snapshot().orders[0].fulfillment,'ready');assert.equal(desk.snapshot().receipts.length,0);assert.equal(desk.snapshot().orders[0].payments.length,0);
});
test('authenticated HTTP: owner bootstrap, staff access, edit menu, historical price, refund audit and account recovery',async t=>{
 const {createAuth}=await import('./auth.mjs');
 const {mkdtemp,readFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'stol5-auth-test-'));t.after(()=>rm(folder,{recursive:true,force:true}));
 const file=join(folder,'users.json');let saved;
 const desk=newDesk({persist:s=>saved=structuredClone(s)});
 const server=createServer(desk,{auth:createAuth({file})}).listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const req=async(method,path,body,cookie,status=200)=>{
 const r=await fetch(base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(body||{})}:{})});
 const data=await r.json();assert.equal(r.status,status,data.error);return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
 };
 assert.equal((await req('GET','/api/state',null,null,401)).data.needsSetup,true);
 const owner=(await req('POST','/api/setup',{login:'owner',name:'Владелец',password:'owner-secret-123'})).cookie;
 await req('POST','/api/setup',{login:'other',name:'X',password:'test-secret-123'},null,403);
 await req('POST','/api/users',{action:'add',login:'staff',name:'Анна',role:'waiter',password:'staff-secret-123',refund:true},owner);
 const staff=(await req('POST','/api/login',{login:'staff',password:'staff-secret-123'})).cookie;
 const act=async(cookie,action,data={},status=200)=>(await req('POST','/api/action',{table:5,action,...data},cookie,status)).data;
 await req('GET','/api/users',null,staff,403);
 assert.ok(!('analytics' in (await req('GET','/api/state',null,staff)).data));
 assert.ok((await req('GET','/api/state',null,owner)).data.analytics.periods.day);
 await req('POST','/api/users',{action:'add',login:'cashier',name:'Кассир',role:'cashier',password:'cashier-secret-123',refund:true},owner);
 const cashier=(await req('POST','/api/login',{login:'cashier',password:'cashier-secret-123'})).cookie;
 await act(staff,'shift-open',{openingCash:0},403);
 const opened=await act(cashier,'shift-open',{openingCash:100000});
 assert.equal(opened.shifts[0].openedBy.name,'Кассир');assert.ok(!('analytics' in opened));
 await act(staff,'attendance-start');
 const work=await act(cashier,'attendance-start');assert.equal(work.attendance.length,1);assert.equal(work.attendance[0].name,'Кассир');
 const allWork=(await req('GET','/api/state',null,owner)).data.attendance;assert.equal(allWork.length,2);
 await act(staff,'attendance-end',{id:work.attendance[0].id},409);
 await act(cashier,'attendance-save',{kind:'plan'},403);
 await req('GET','/api/users',null,cashier,403);
 await act(cashier,'menu-toggle',{id:'s-pho-bo',active:false},403);


 const before=await act(staff,'add',{dish:'s-pho-bo-1'});const old=before.tables.find(x=>x.id===5).items[0];
 assert.equal(old.price,55000);
 const patch={id:'s-pho-bo',name:'Фо бо',nameVi:'Phở bò',cat:'Супы',sub:'',desc:'',variants:[{id:'s-pho-bo-1',label:'600 мл',labelVi:'600 ml',price:61000},{id:'s-pho-bo-2',label:'1000 мл',labelVi:'1000 ml',price:72000}]};
 await act(staff,'menu-save',patch,403);
 const edited=await act(owner,'menu-save',patch);assert.equal(edited.catalog.find(p=>p.id===patch.id).variants[0].price,61000);
 const second=await act(staff,'add',{dish:'s-pho-bo-1'});const rows=second.tables.find(t=>t.id===5).items;assert.deepEqual(rows.map(i=>i.price),[55000,61000]);
 await act(owner,'menu-toggle',{id:patch.id,active:false});await act(staff,'add',{dish:'s-pho-bo-1'},409);
 await act(staff,'send');const paid=await act(staff,'cash-pay',{ids:rows.map(i=>i.id),received:116000});
 assert.equal(paid.orders[0].amount,116000);
 const refunded=await act(staff,'refund',{id:paid.orders[0].id,ids:[old.id],reason:'Ошибка заказа'});
 assert.equal(refunded.orders[0].refunds[0].amount,55000);assert.equal(refunded.orders[0].refunds[0].actor.name,'Анна');
 await act(staff,'menu-toggle',{id:patch.id,active:true},403);
 const newP=await act(owner,'menu-save',{name:'Тест блюдо',nameVi:'Món thử',cat:'Новое',variants:[{label:'',labelVi:'',price:15000}]});
 const custom=newP.catalog.find(p=>p.name==='Тест блюдо');assert.equal(custom.nameVi,'Món thử');assert.ok(newP.menuGroups.includes('Новое'));
 const restored=newDesk({initial:saved});assert.equal(restored.snapshot().catalog.find(p=>p.id===patch.id).active,false);assert.equal(restored.snapshot().catalog.find(p=>p.id===custom.id).variants[0].price,15000);
 const content=await readFile(file,'utf8');assert.doesNotMatch(content,/owner-secret-123|staff-secret-123/);assert.match(content,/"hash"/);
 const s=(await req('GET','/api/users',null,owner)).data.users.find(u=>u.login==='staff');
 assert.ok(!('hash' in s)&&!('salt' in s));
 await req('POST','/api/users',{action:'update',id:s.id,active:false,refund:false},owner);await req('GET','/api/state',null,staff,401);
 const reopened=createAuth({file});assert.equal(reopened.needsSetup(),false);assert.throws(()=>reopened.login({login:'staff',password:'staff-secret-123'},'test'));
});
test('UI renders initial owner setup, authenticates, then opens owner menu editor',async()=>{
 const {readFile}=await import('node:fs/promises');const {runInNewContext}=await import('node:vm');
 const desk=newDesk(),events={};let logged=false;
 const root={innerHTML:'',querySelector:()=>null},admin={open:false,innerHTML:'',showModal(){this.open=true},close(){this.open=false}},error={};
 const nodes={'#app':root,'#connection':{},'#toast':{},'#admin-dialog':admin,'#auth-error':error,'#actor-badge':{},'#logout':{}};
 const actor={role:'owner',name:'Туан',refund:true};
 const env={document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},location:{hash:''},history:{replaceState(){}},setInterval(){},setTimeout(){},clearTimeout(){},fetch:async(path,o)=>{
 if(path==='/api/setup'){logged=true;return {ok:true,status:200,json:async()=>({user:actor})};}
 if(!logged)return {ok:false,status:401,json:async()=>({needsSetup:true})};
 return {ok:true,status:200,json:async()=>({...desk.snapshot(),actor,analytics:analyzeBusiness(desk.snapshot())})};
 }};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),env);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 assert.match(root.innerHTML,/Первичная настройка/);
 await events.submit({target:{id:'auth-form',dataset:{mode:'setup'},elements:{login:{value:'owner'},password:{value:'local-test'},name:{value:'Туан'}}},preventDefault(){}});
 assert.match(root.innerHTML,/Управление/);assert.match(root.innerHTML,/Выручка и расходы/);assert.match(root.innerHTML,/Хиты продаж/);
 events.click({target:{closest:()=>({dataset:{action:'admin-tab',id:'menu'}})}});await tick();assert.match(root.innerHTML,/Добавить блюдо/);assert.match(root.innerHTML,/admin-cat-strip/);assert.doesNotMatch(root.innerHTML,/select id="admin-cat"/);
 events.click({target:{closest:()=>({dataset:{action:'menu-edit',id:'s-pho-bo'}})}});await tick();assert.match(admin.innerHTML,/Редактировать блюдо/);assert.match(admin.innerHTML,/600 мл/);assert.match(admin.innerHTML,/Phở bò/);assert.match(admin.innerHTML,/variant-more/);
});

test('shift ledger: cash opening, partial card/QR/transfer payments, refunds, expenses, close and immutable restart',()=>{
 const owner={id:'owner',name:'Owner',role:'owner',refund:true},cashier={id:'cashier',name:'Cashier',role:'cashier',refund:true};
 const d=newDesk({useLegacyMenu:true});const act=(action,data={},actor=cashier)=>d.apply({table:5,action,...data},actor);
 act('shift-open',{openingCash:100000});
 for(const dish of ['pho','tea','roll','coffee'])act('add',{dish});act('send');
 const items=d.snapshot().tables.find(t=>t.id===5).items;
 act('cash-pay',{ids:[items[0].id],received:60000});
 act('start',{method:'card',ids:[items[1].id]});
 let sale=d.snapshot().tables.find(t=>t.id===5).sales.at(-1);act('finish',{id:sale.id,status:'paid'});
 act('start',{method:'transfer',ids:[items[2].id],ref:'ref123'});
 const transfer=d.snapshot().tables.find(t=>t.id===5).sales.at(-1);
 assert.throws(()=>act('finish',{id:transfer.id,status:'paid'}),/владелец/);
 act('start',{method:'sbp',ids:[items[3].id]});
 sale=d.snapshot().tables.find(t=>t.id===5).sales.at(-1);
 const id=d.snapshot().currentShiftId;
 assert.throws(()=>act('shift-close',{shiftId:id,countedCash:159000}),/ожидающие/);
 act('finish',{id:sale.id,status:'paid'});
 act('shift-expense',{amount:20000,reason:'Покупка упаковки'});
 assert.throws(()=>act('shift-close',{shiftId:id,countedCash:138000}),/расхождения/);
 act('shift-close',{shiftId:id,countedCash:139000});
 const closed=d.snapshot().shifts[0];assert.equal(closed.closedBy.name,'Cashier');
 assert.deepEqual(closed.summary.payments,{cash:59000,card:18000,sbp:26000,transfer:0});
 assert.equal(closed.summary.pendingTransfers,32000);assert.equal(closed.summary.expectedCash,139000);assert.equal(closed.summary.net,103000);
 assert.throws(()=>act('shift-close',{shiftId:id,countedCash:139000}),/закрыта/);
 assert.throws(()=>act('finish',{id:transfer.id,status:'paid'},owner),/закрыта/);
 act('shift-open',{openingCash:139000});
 act('finish',{id:transfer.id,status:'paid'},owner);
 const order=d.snapshot().orders[0];assert.equal(order.amount,135000);
 act('refund',{id:order.id,ids:[items[0].id,items[1].id],reason:'Ошибка'});
 const next=d.snapshot().currentShiftId;
 act('shift-close',{shiftId:next,countedCash:80000});
 const state=d.snapshot();assert.equal(state.shifts[0].summary.returned,77000);assert.equal(state.shifts[0].summary.payments.transfer,32000);assert.equal(state.shifts[0].summary.expectedCash,80000);
 assert.deepEqual(state.shifts[1],closed);
 const restarted=newDesk({initial:state,useLegacyMenu:true});assert.deepEqual(restarted.snapshot().shifts,state.shifts);
});
test('shift access: waiters not authorized for opening, expense or closing',async()=>{
 const {allowed}=await import('./auth.mjs');
 for(const action of ['shift-open','shift-expense','shift-close']){
  assert.equal(allowed({role:'waiter'},action),false);
  assert.equal(allowed({role:'cashier'},action),true);
  assert.equal(allowed({role:'owner'},action),true);
 }
});
test('analytics compares Moscow periods by actual payment/refund/expense time, includes old receipts and excludes Yandex',()=>{
 const at=Date.parse('2026-12-22T13:00:00+03:00'),today=Date.parse('2026-12-21T21:15:00Z'),yesterday=Date.parse('2026-12-21T20:59:00Z');
 const items=[{id:'p1',name:'Фо бо · 600 мл',nameVi:'Phở bò · 600 ml',price:55000},{id:'p2',name:'Фо бо · 1000 мл',price:65000}];
 const state={receipts:[{id:'a',at:today,amount:120000,method:'cash',lines:items},{id:'b',at:yesterday,amount:50000,method:'card',lines:[{id:'old',name:'Чай',price:50000}]},{id:'y',at:today,amount:990000,method:'yandex',source:'yandex',lines:[]}],
 orders:[{id:'o',lines:[items[0]],refunds:[{at:today,amount:55000,ids:['p1'],payments:[{method:'cash',amount:55000}]}]}],
 shifts:[{entries:[{type:'expense',at:today,amount:10000}]}],
 managedCatalog:[{id:'p',name:'Фо бо',nameVi:'Phở bò',variants:[{id:'a'}]},{id:'z',name:'Том ям',variants:[{id:'b'}]}]};
 const a=analyzeBusiness(state,at),{current:c,previous:p}=a.periods.day;
 assert.equal(a.today,'2026-12-22');assert.equal(c.gross,120000);assert.equal(c.net,65000);assert.equal(c.afterExpenses,55000);assert.equal(c.expenses,10000);assert.equal(c.sold,2);assert.equal(c.refundQty,1);assert.equal(p.gross,50000);assert.equal(c.top.length,1);assert.equal(c.top[0].sold,2);assert.equal(c.top[0].name,'Фо бо');assert.equal(c.zero[0].name,'Том ям');assert.equal(a.periods.week.current.gross,170000);assert.equal(a.periods.month.previous.start,'2026-11-01');assert.equal(a.periods.month.previous.end,'2026-11-22');
});
test('analytics month comparison clamps to prior month length and does not invent sales',()=>{
 const a=analyzeBusiness({},Date.parse('2028-03-31T12:00:00Z'));
 assert.equal(a.periods.month.previous.end,'2028-02-29');assert.equal(a.periods.month.current.net,0);assert.equal(a.periods.week.current.timeline.length,7);
});
test('personnel attendance persists separate from cash sessions, prevents overlaps, tracks owner corrections and order actor',()=>{
 let time=Date.parse('2026-12-22T09:00:00+03:00');
 const owner={id:'owner',name:'Туан',role:'owner'},worker={id:'staff-A',name:'Анна',role:'cashier'},second={id:'staff-B',name:'Борис',role:'waiter'};
 const d=newDesk({now:()=>time,useLegacyMenu:true});
 const act=(action,data={},actor=worker)=>d.apply({action,table:5,...data},actor);
 act('attendance-start');const id=d.snapshot().attendance[0].id;
 assert.equal(d.snapshot().currentShiftId,null);
 assert.throws(()=>act('attendance-start'),/уже начата/);
 assert.throws(()=>act('attendance-end',{id},second),/не найдена/);
 assert.throws(()=>act('attendance-save',{kind:'actual'}),/владелец/);
 act('attendance-start',{},second);
 act('add',{dish:'pho'});const item=d.snapshot().tables.find(t=>t.id===5).items[0];assert.equal(item.addedBy.name,'Анна');
 act('send',{},second);assert.equal(d.snapshot().tickets[0].actor.name,'Борис');
 time+=8*3600000;act('attendance-end',{id});const r=d.snapshot().attendance.find(r=>r.id===id);assert.equal(r.endAt-r.startAt,8*3600000);
 act('attendance-save',{kind:'plan',name:'Линь',job:'Повар',startAt:time+3600000,endAt:time+9*3600000,note:''},owner);
 act('attendance-save',{kind:'actual',name:'Линь',job:'Повар',startAt:time-8*3600000,endAt:time,note:'По табелю'},owner);
 const cook=d.snapshot().attendance.find(r=>r.name==='Линь'&&r.kind==='actual');
 assert.throws(()=>act('attendance-save',{kind:'actual',name:'Линь',job:'Повар',startAt:time-3600000,endAt:time,note:''},owner),/пересекаются/);
 assert.throws(()=>act('attendance-save',{id:cook.id,startAt:time-8*3600000,endAt:time-1800000,note:''},owner),/Проверьте/);
 act('attendance-save',{id:cook.id,startAt:time-8*3600000,endAt:time-1800000,note:'Уточнение'},owner);
 const updated=d.snapshot().attendance.find(r=>r.id===cook.id);assert.equal(updated.changes[0].previous.endAt,time);assert.equal(updated.changes[0].by.id,'owner');
 assert.deepEqual(newDesk({initial:d.snapshot()}).snapshot().attendance,d.snapshot().attendance);
});
test('move partly-paid order to free table keeps receipt, portions, numbers, audit and prevents stale move',()=>{
 const d=newDesk({useLegacyMenu:true});const act=(action,data={})=>d.apply({action,table:5,...data});
 act('add',{dish:'pho'});act('add',{dish:'tea'});act('send');
 const source=d.snapshot().tables.find(t=>t.id===5),[first,second]=source.items;
 act('cash-pay',{ids:[first.id],received:60000});
 const original=d.snapshot().receipts[0];
 act('table-transfer',{orderId:source.orderId,target:2,targetOrderId:null});
 let state=d.snapshot(),dest=state.tables.find(t=>t.id===2);
 assert.equal(state.tables.find(t=>t.id===5).items.length,0);assert.equal(dest.orderId,source.orderId);
 assert.equal(dest.items[0].payment,'paid');assert.equal(dest.items[1].id,second.id);assert.deepEqual(state.receipts[0],original);
 assert.equal(state.tickets[0].kind,'move');assert.equal(state.tickets[0].notice.from,5);assert.equal(state.tickets[1].originalTable,5);assert.equal(state.tickets[1].table,2);
 assert.throws(()=>act('table-transfer',{orderId:source.orderId,target:3,targetOrderId:null}),/изменился/);
 act('cash-pay',{table:2,ids:[second.id],received:18000});
 state=d.snapshot();assert.equal(state.orders[0].amount,77000);assert.equal(state.orders[0].events[0].kind,'move');assert.equal(state.receipts.length,2);
});
test('combine unpaid orders into selected table, preserve original order trace, cancel only unpaid sent portions',()=>{
 const d=newDesk({useLegacyMenu:true});const act=(action,data={})=>d.apply({action,table:5,...data});
 act('add',{dish:'pho'});act('send');const a=d.snapshot().tables.find(t=>t.id===5);
 act('add',{table:4,dish:'tea'});act('send',{table:4});const b=d.snapshot().tables.find(t=>t.id===4);
 act('table-merge',{orderId:a.orderId,target:4,targetOrderId:b.orderId});
 let s=d.snapshot(),t=s.tables.find(t=>t.id===4);assert.equal(t.items.length,2);assert.equal(t.orderId,b.orderId);assert.equal(s.tickets.filter(j=>j.orderId===b.orderId).length,3);assert.ok(s.tickets.some(j=>j.originalOrderId===a.orderId));
 const pho=t.items.find(i=>i.dish==='pho'),tea=t.items.find(i=>i.dish==='tea');
 assert.throws(()=>act('cancel-sent',{table:4,orderId:b.orderId,ids:[pho.id],reason:''}),/Проверьте/);
 act('cash-pay',{table:4,ids:[tea.id],received:18000});
 assert.throws(()=>act('cancel-sent',{table:4,orderId:b.orderId,ids:[tea.id],reason:'Ошибка'}),/неоплаченных/);
 act('cancel-sent',{table:4,orderId:b.orderId,ids:[pho.id],reason:'Гость отказался'});
 s=d.snapshot();assert.equal(s.tables.find(t=>t.id===4).items.length,0);assert.equal(s.orders[0].amount,18000);assert.equal(s.orders[0].events.at(-1).kind,'cancel');assert.equal(s.tickets[0].kind,'cancel');assert.equal(s.tickets[0].lines[0].qty,1);assert.equal(s.receipts.length,1);assert.equal(s.orders[0].lines.length,1);
 assert.throws(()=>act('cancel-sent',{table:4,orderId:b.orderId,ids:[pho.id],reason:'Повтор'}),/изменился/);
});
test('all sent items cancelled closes unpaid table without receipt or sales; pending payments block operations',()=>{
 const d=newDesk({useLegacyMenu:true});const act=(action,data={})=>d.apply({action,table:5,...data});
 act('add',{dish:'pho'});act('send');let t=d.snapshot().tables.find(t=>t.id===5),id=t.items[0].id;
 act('start',{method:'card',ids:[id]});
 assert.throws(()=>act('cancel-sent',{orderId:t.orderId,ids:[id],reason:'Отказ'}),/ожидающие/);
 assert.throws(()=>act('table-transfer',{orderId:t.orderId,target:2,targetOrderId:null}),/ожидающие/);
 act('finish',{id:d.snapshot().tables.find(t=>t.id===5).sales[0].id,status:'declined'});
 act('cancel-sent',{orderId:t.orderId,ids:[id],reason:'Отказ'});
 const s=d.snapshot();assert.equal(s.orders[0].status,'cancelled');assert.equal(s.orders[0].amount,0);assert.equal(s.receipts.length,0);assert.equal(s.tables.find(t=>t.id===5).items.length,0);assert.equal(analyzeBusiness(s).periods.day.current.gross,0);
 const restored=newDesk({initial:s,useLegacyMenu:true});assert.deepEqual(restored.snapshot().orders,s.orders);assert.deepEqual(restored.snapshot().tickets,s.tickets);
});

test('discount: whole bill exact rounding, split cash/card, transfer lock, refund net and historical receipt',()=>{
 const d=newDesk({useLegacyMenu:true});const act=(action,data={})=>d.apply({action,table:5,...data});
 const table=()=>d.snapshot().tables.find(t=>t.id===5);
 const apply=(scope,ids,percent,more={})=>act('discount-apply',{orderId:table().orderId,expectedVersion:d.snapshot().version,scope,ids,percent,reason:'Проверка',...more});
 act('add',{dish:'pho'});act('add',{dish:'pho'});act('add',{dish:'tea'});
 const ids=table().items.map(i=>i.id);
 assert.throws(()=>apply('all',ids,15),/отправки/);
 act('send');
 apply('all',ids,15,{preset:'student',reason:'Студент'});
 assert.deepEqual(table().items.map(i=>i.price),[50150,50150,15300]);
 assert.equal(table().items.reduce((n,i)=>n+i.price,0),115600);
 assert.equal(table().events[0].amount,20400);
 assert.throws(()=>apply('all',ids,15,{expectedVersion:0}),/изменились/);
 assert.throws(()=>act('cash-pay',{ids:[ids[0]],received:59000,expectedAmount:59000}),/Сумма изменилась/);
 act('cash-pay',{ids:[ids[0]],received:55000,expectedAmount:50150});
 const original=d.snapshot().receipts[0];
 assert.equal(original.amount,50150);assert.equal(original.change,4850);assert.equal(original.lines[0].basePrice,59000);assert.equal(original.lines[0].discount.amount,8850);
 assert.throws(()=>apply('all',ids.slice(1),10),/первой оплаты/);
 assert.throws(()=>apply('selected',[ids[0]],10),/оплачены/);
 apply('selected',[ids[1]],10,{preset:'birthday',reason:'День рождения'});
 assert.equal(table().items[1].price,53100); // replaces 15%, never stacks
 act('start',{method:'transfer',ids:[ids[1]],expectedAmount:53100});
 const sale=table().sales.at(-1);
 assert.throws(()=>apply('selected',[ids[2]],5),/ожидающие/);
 act('finish',{id:sale.id,status:'declined'});
 apply('selected',[ids[2]],0,{reason:'Отмена скидки'});
 assert.equal(table().items[2].price,18000);
 act('start',{method:'card',ids:ids.slice(1),expectedAmount:71100});
 act('finish',{id:table().sales.at(-1).id,status:'paid'});
 const closed=d.snapshot().orders[0];
 assert.equal(closed.amount,121250);assert.equal(closed.lines[0].price,50150);
 assert.equal(closed.lines[0].discount.reason,'Студент');assert.deepEqual(d.snapshot().receipts[1],original);
 act('refund',{id:closed.id,ids:[ids[0]],reason:'Возврат'});
 assert.equal(d.snapshot().orders[0].refunds[0].amount,50150);
 const metrics=analyzeBusiness(d.snapshot()).periods.day.current;
 assert.equal(metrics.gross,121250);assert.equal(metrics.discounts,14750);assert.equal(metrics.refunds,50150);
 assert.equal(metrics.net,71100);
 const restored=newDesk({initial:d.snapshot(),useLegacyMenu:true});assert.deepEqual(restored.snapshot().orders,d.snapshot().orders);
});
test('discount: exact kopeck allocation, preserve applied price on new dishes, zero order',()=>{
 const seed=newDesk({useLegacyMenu:true}).snapshot();
 const first=newDesk({initial:seed,useLegacyMenu:true});
 const sku='pho';for(let i=0;i<3;i++)first.apply({action:'add',table:5,dish:sku});
 const initial=first.snapshot();initial.tables.find(t=>t.id===5).items.forEach(i=>i.price=103);
 const d=newDesk({initial,useLegacyMenu:true}), act=(action,data={})=>d.apply({action,table:5,...data}),table=()=>d.snapshot().tables.find(t=>t.id===5);
 act('send');let ids=table().items.map(i=>i.id);
 const apply=(scope,ids,percent)=>act('discount-apply',{scope,ids,percent,reason:'Демо',orderId:table().orderId,expectedVersion:d.snapshot().version});
 apply('all',ids,15);
 assert.deepEqual(table().items.map(i=>i.price),[87,88,88]);assert.equal(table().items.reduce((n,i)=>n+i.price,0),263);
 act('add',{dish:sku});assert.equal(table().items.at(-1).price,59000);
 assert.throws(()=>apply('all',ids,10),/отправки/);
 act('send');ids=table().items.map(i=>i.id);apply('all',ids,100);
 assert.ok(table().items.every(i=>i.price===0));
 assert.throws(()=>act('start',{ids,method:'card',expectedAmount:0}),/Нулевая/);
 act('cash-pay',{ids,received:0,expectedAmount:0});
 assert.equal(d.snapshot().receipts[0].amount,0);assert.equal(d.snapshot().orders[0].amount,0);
 assert.throws(()=>act('refund',{id:d.snapshot().orders[0].id,ids,reason:'Нет денег'}),/нет оплаченной суммы/);
});
test('discount settings and action authorization, version endpoint and server validation',async t=>{
 const {createAuth}=await import('./auth.mjs');
 const server=createServer(newDesk({useLegacyMenu:true}),{auth:createAuth()}).listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,body,cookie,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();assert.equal(response.status,status,data.error);return {data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
 };
 assert.deepEqual((await call('/api/version')).data,{build:'V11A',apiRevision:25});
 const owner=(await call('/api/setup',{name:'Owner',login:'owner',password:'owner-secret-123'})).cookie;
 await call('/api/users',{action:'add',name:'Cashier',login:'cashier',password:'cashier-secret-123',role:'cashier',refund:true},owner);
 const cashier=(await call('/api/login',{login:'cashier',password:'cashier-secret-123'})).cookie;
 await call('/api/action',{action:'discount-settings',presets:{student:20,birthday:10,employee:30}},cashier,403);
 await call('/api/action',{action:'discount-settings',presets:{student:-1,birthday:10,employee:30}},owner,409);
 await call('/api/action',{action:'discount-settings',presets:{student:20,birthday:10,employee:30}},owner);
 const action=async(body,status=200)=>(await call('/api/action',{table:5,...body},cashier,status)).data;
 await action({action:'add',dish:'pho'});let s=await action({action:'send'}),order=s.tables.find(t=>t.id===5);
 const req={action:'discount-apply',scope:'selected',ids:[order.items[0].id],orderId:order.orderId,expectedVersion:s.version,preset:'employee',percent:30,reason:'Сотрудник'};
 await action({...req,percent:31},409);await action({...req,reason:''},409);
 s=await action(req);
 assert.equal(s.tables.find(t=>t.id===5).items[0].price,41300);
 await action({action:'cash-pay',ids:req.ids,received:59000},409); // quote required after discount
 s=await action({action:'cash-pay',ids:req.ids,expectedAmount:41300,received:45000});
 assert.equal(s.receipts[0].amount,41300);assert.equal(s.receipts[0].change,3700);
 assert.equal(s.orders[0].events[0].actor.name,'Cashier');
});
test('discounted items keep net amounts across merge, move, cancel and reprint',()=>{
 const d=newDesk({useLegacyMenu:true}), act=(action,data={})=>d.apply({action,table:5,...data}),table=(id=5)=>d.snapshot().tables.find(t=>t.id===id);
 act('add',{dish:'pho'});act('add',{dish:'pho'});act('send');let current=table(),ids=current.items.map(i=>i.id);
 act('discount-apply',{scope:'all',ids,orderId:current.orderId,expectedVersion:d.snapshot().version,percent:15,reason:'Студент',preset:'student'});
 act('add',{table:4,dish:'tea'});act('send',{table:4});const target=table(4);
 act('table-merge',{orderId:current.orderId,target:4,targetOrderId:target.orderId});
 assert.deepEqual(table(4).items.filter(i=>i.dish==='pho').map(i=>i.price),[50150,50150]);
 act('cancel-sent',{table:4,orderId:target.orderId,ids:[ids[0]],reason:'Отказ'});
 act('table-transfer',{table:4,orderId:target.orderId,target:2,targetOrderId:null});
 const items=table(2).items;
 act('cash-pay',{table:2,ids:items.map(i=>i.id),received:70000,expectedAmount:68150});
 const s=d.snapshot();assert.equal(s.receipts[0].amount,68150);assert.equal(s.receipts[0].change,1850);
 assert.equal(s.receipts[0].lines.find(i=>i.dish==='pho').discount.amount,8850);
 assert.equal(analyzeBusiness(s).periods.day.current.discounts,8850);
});
test('discount UI: full bill and selected controls, preset preview, payment and reprint show net price',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const d=newDesk({useLegacyMenu:true}),events={};
 for(let i=0;i<2;i++)d.apply({action:'add',table:5,dish:'pho'});d.apply({action:'send',table:5});
 const root={innerHTML:'',querySelector:()=>null}, connection={},toast={};
 const paper={innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}};
 const dom={'#discount-saving':{},'#discount-net':{},'[type=submit]':{},'#admin-error':{}};
 const form={id:'discount-form',elements:{percent:{value:'0'},preset:{value:'custom'},reason:{value:''}},querySelector:k=>dom[k]};
 const admin={...paper,querySelector:k=>k==='#discount-form'?form:dom[k]};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#receipt':paper,'#admin-dialog':admin}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 const globals={document,location:{hash:'#cash'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},
 fetch:async(path,options)=>({ok:true,json:async()=>options?.method==='POST'?d.apply(JSON.parse(options.body)):d.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset)=>{events.click({target:{closest:()=>({dataset,closest:()=>form})}});await tick();};
 assert.match(root.innerHTML,/% Скидка/);await click({action:"discount-open",id:"choose"});assert.match(admin.innerHTML,/На весь заказ/);assert.match(admin.innerHTML,/На отдельные блюда/);
 await click({action:'discount-open',id:'all'});assert.match(admin.innerHTML,/Студент · 15%/);
 await click({action:'discount-preset',id:'student'});assert.match(dom['#discount-net'].textContent,/1\s*003/);
 await events.submit({target:form,preventDefault(){}});assert.equal(admin.open,false);
 assert.match(root.innerHTML,/<del>/);assert.match(root.innerHTML,/−15%/);
 await click({action:'select-all'});await click({action:'card'});const pending=d.snapshot().tables.find(t=>t.id===5).sales[0];assert.equal(pending.amount,100300);
 await click({action:'paid',id:pending.id});
 await click({action:'receipt',id:pending.id});assert.match(paper.innerHTML,/До скидки/);assert.match(paper.innerHTML,/−15%/);assert.match(paper.innerHTML,/1\s*003/);
});
test('custom report: one day, cross-month date bounds, equal previous period, discounts and refunds by event day',()=>{
 const at=Date.parse('2026-12-23T12:00:00+03:00');
 const dt=s=>Date.parse(s);
 const state={receipts:[
 {id:'a',at:dt('2026-11-30T23:59:59+03:00'),method:'cash',amount:100,lines:[]},
 {id:'b',at:dt('2026-12-01T00:00:00+03:00'),method:'card',amount:850,lines:[{name:'Фо',price:850,discount:{amount:150}}]},
 {id:'c',at:dt('2026-12-02T00:00:00+03:00'),method:'cash',amount:500,lines:[]},
 {id:'d',at:dt('2026-12-01T12:00:00+03:00'),method:'yandex',source:'yandex',amount:10000}
 ],orders:[{refunds:[{at:dt('2026-12-01T23:59:59+03:00'),amount:100,ids:[],payments:[]}],lines:[]}],shifts:[{entries:[{type:'expense',at:dt('2026-12-01T01:00:00+03:00'),amount:50}]}]};
 let pair=analyzeBusiness(state,at,{start:'2026-12-01',end:'2026-12-01'}).periods.custom;
 assert.equal(pair.current.gross,850);assert.equal(pair.current.discounts,150);assert.equal(pair.current.refunds,100);assert.equal(pair.current.expenses,50);assert.equal(pair.current.net,750);
 assert.equal(pair.previous.start,'2026-11-30');assert.equal(pair.previous.gross,100);assert.equal(pair.current.timeline.length,1);
 pair=analyzeBusiness(state,at,{start:'2026-11-30',end:'2026-12-02'}).periods.custom;
 assert.equal(pair.current.gross,1450);assert.equal(pair.current.timeline.length,3);assert.equal(pair.previous.start,'2026-11-27');assert.equal(pair.previous.end,'2026-11-29');
 for(const bad of [{start:'2026-02-30',end:'2026-12-01'},{start:'2026-12-02',end:'2026-12-01'},{start:'2026-12-23',end:'2026-12-24'},{start:'2025-01-01',end:'2026-12-01'}])assert.throws(()=>analyzeBusiness(state,at,bad),/дат|366/);
});
test('report range endpoint authenticates owner, validates and does not mutate data',async t=>{
 const {createAuth}=await import('./auth.mjs');
 const d=newDesk({useLegacyMenu:true}),server=createServer(d,{auth:createAuth()}).listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,body,cookie,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();assert.equal(response.status,status,data.error);return {data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
 };
 const today=analyzeBusiness(d.snapshot()).today,path='/api/analytics?start='+today+'&end='+today;
 await call(path,null,null,401);
 const owner=(await call('/api/setup',{name:'Owner',login:'owner',password:'owner-secret-123'})).cookie;
 await call('/api/users',{action:'add',name:'Cashier',login:'cashier',password:'cashier-secret-123',role:'cashier',refund:true},owner);
 const cashier=(await call('/api/login',{login:'cashier',password:'cashier-secret-123'})).cookie;
 await call(path,null,cashier,403);const before=d.snapshot();
 const reported=(await call(path,null,owner)).data;assert.equal(reported.current.start,today);assert.equal(reported.current.net,0);assert.equal(reported.version,before.version);
 await call('/api/analytics?start=bogus&end=2026-01-01',null,owner,400);assert.deepEqual(d.snapshot(),before);
});
test('cash UI discount picker independently selects servings and cancellation bulk controls select only eligible items',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const d=newDesk({useLegacyMenu:true}),events={};
 for(let i=0;i<3;i++)d.apply({action:'add',table:5,dish:'pho'});d.apply({action:'send',table:5});
 const rows=d.snapshot().tables.find(t=>t.id===5).items.map(i=>({value:i.id,checked:false}));
 const root={innerHTML:'',querySelector:()=>null}, connection={},toast={};
 const modal={innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}};
 const dom={'#discount-saving':{},'#discount-net':{},'#discount-count':{},'[type=submit]':{},'#admin-error':{},'#cancel-count':{}};
 const discountForm={id:'discount-form',elements:{percent:{value:'0'},preset:{value:'custom'},reason:{value:''}},querySelector:k=>dom[k],querySelectorAll:k=>k.includes(':checked')?rows.filter(i=>i.checked):rows};
 const cancelForm={id:'order-operation',dataset:{mode:'cancel',table:'5',order:d.snapshot().tables.find(t=>t.id===5).orderId},elements:{reason:{value:'Отказ'}},querySelector:k=>dom[k],querySelectorAll:k=>k.includes(':checked')?rows.filter(i=>i.checked):rows};
 const admin={...modal,querySelector:k=>k==='#discount-form'?discountForm:dom[k]};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#receipt':modal,'#admin-dialog':admin}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 const globals={document,location:{hash:'#cash'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},
 fetch:async(path,options)=>({ok:true,json:async()=>options?.method==='POST'?d.apply(JSON.parse(options.body)):d.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset,form=discountForm)=>{events.click({target:{closest:()=>({dataset,closest:()=>form})}});await tick();};
 await click({action:'discount-open',id:'choose'});await click({action:'discount-open',id:'selected'});
 assert.match(admin.innerHTML,/name="discountUnit"/);assert.equal(dom['[type=submit]'].disabled,true);
 await click({action:'discount-select',id:'all'});assert.equal(rows.filter(i=>i.checked).length,3);assert.equal(dom['[type=submit]'].disabled,false);
 await click({action:'discount-select',id:'none'});assert.ok(rows.every(i=>!i.checked));assert.equal(dom['[type=submit]'].disabled,true);
 rows[1].checked=true;events.change({target:{name:'discountUnit',form:discountForm}});
 await click({action:'discount-preset',id:'student'});await events.submit({target:discountForm,preventDefault(){}});
 assert.deepEqual(d.snapshot().tables.find(t=>t.id===5).items.map(i=>i.price),[59000,50150,59000]);
 await click({view:'floor'});await click({action:'order-actions'});await click({action:'order-op',id:'cancel'});
 assert.match(admin.innerHTML,/Выбрать всё/);assert.match(admin.innerHTML,/Снять выбор/);
 await click({action:'cancel-select',id:'all'},cancelForm);assert.equal(dom['#cancel-count'].textContent,'3 / 3');
 await click({action:'cancel-select',id:'none'},cancelForm);assert.equal(dom['#cancel-count'].textContent,'0 / 3');assert.equal(dom['[type=submit]'].disabled,true);
 await click({action:'cancel-select',id:'all'},cancelForm);await events.submit({target:cancelForm,preventDefault(){}});
 assert.equal(d.snapshot().tables.find(t=>t.id===5).items.length,0);assert.equal(d.snapshot().tickets[0].kind,'cancel');
});
test('report UI selects exact date range, renders server custom metrics and resets to preset; shift close date filter',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const at=Date.parse('2026-12-23T12:00:00+03:00'),d=newDesk({useLegacyMenu:true,now:()=>at});
 d.apply({action:'shift-open',openingCash:0});let shift=d.snapshot().shifts[0];d.apply({action:'shift-close',shiftId:shift.id,countedCash:0,reason:''});
 const actor={role:'owner',name:'Owner',id:'owner'},events={},root={innerHTML:'',querySelector:()=>null},connection={},toast={};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 let queried='';
 const globals={document,location:{hash:'#admin'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},URLSearchParams,
 fetch:async(path)=>({ok:true,json:async()=>{if(path.startsWith('/api/analytics?')){queried=path;const params=new URLSearchParams(path.split('?')[1]),s=d.snapshot(),custom=analyzeBusiness(s,at,{start:params.get('start'),end:params.get('end')});return {...custom.periods.custom,version:s.version,instance:s.instance,today:custom.today};}
 const s=d.snapshot();return {...s,actor,analytics:analyzeBusiness(s,at)};}})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset)=>{events.click({target:{closest:()=>({dataset})}});await tick();};
 assert.match(root.innerHTML,/id="report-date-form"/);
 await events.submit({target:{id:'report-date-form',elements:{start:{value:'2026-12-20'},end:{value:'2026-12-21'}}},preventDefault(){}});
 assert.match(queried,/start=2026-12-20&end=2026-12-21/);assert.match(root.innerHTML,/20\.12\.2026 – 21\.12\.2026/);assert.match(root.innerHTML,/Выбранный период/);
 await click({action:'analytics-period',id:'day'});assert.doesNotMatch(root.innerHTML,/Выбранный период/);
 await click({view:'report'});assert.match(root.innerHTML,/Дата закрытия/);assert.match(root.innerHTML,/№ 1 · 2026-12-23/);
 events.change({target:{id:'shift-date',value:'2026-12-22'}});
 assert.match(root.innerHTML,/Нет закрытых смен за выбранную дату/);
 await click({action:'shift-date-clear'});assert.match(root.innerHTML,/№ 1 · 2026-12-23/);
});
test('discount edits and removal use original price, tolerate unrelated changes, reject stale affected lines and paid items',()=>{
 const d=newDesk({useLegacyMenu:true}),act=(action,data={})=>d.apply({action,table:5,...data}),table=()=>d.snapshot().tables.find(t=>t.id===5);
 for(let i=0;i<5;i++)act('add',{dish:'pho'});act('send');
 const quote=items=>items.map(i=>({id:i.id,price:i.price,basePrice:i.basePrice??i.price,discountVersion:i.discount?.changeId??i.discount?.at??null,percent:i.discount?.percent??0}));
 const request=(items,percent,scope='selected')=>({scope,ids:items.map(i=>i.id),orderId:table().orderId,expectedVersion:d.snapshot().version,expectedLines:quote(items),percent,reason:percent?'Изменение скидки':'Отмена скидки'});
 act('discount-apply',request(table().items,15,'all'));
 assert.equal(table().items.reduce((n,i)=>n+i.price,0),250750);
 const old=table().items,edit=request(old,10,'all');
 act('add',{table:2,dish:'tea'}); // unrelated table revision
 act('discount-apply',edit);assert.equal(table().items.reduce((n,i)=>n+i.price,0),265500);
 assert.throws(()=>act('discount-apply',edit),/изменились/);
 const removal=request(table().items,0,'all');act('discount-apply',removal);
 assert.equal(table().items.reduce((n,i)=>n+i.price,0),295000);assert.ok(table().items.every(i=>!i.discount&&!i.basePrice));
 act('discount-apply',request(table().items,15,'all'));
 const first=table().items[0];act('cash-pay',{ids:[first.id],expectedAmount:50150,received:51000});
 const receipt=d.snapshot().receipts[0];
 assert.throws(()=>act('discount-apply',request([table().items[0]],0)),/оплачены/);
 act('discount-apply',request(table().items.slice(1),0));
 assert.equal(table().items[0].price,50150);assert.ok(table().items.slice(1).every(i=>i.price===59000));
 assert.deepEqual(d.snapshot().receipts[0],receipt);
});
test('cash UI can reopen discounted bill, change percentage, then explicitly remove selected discounts',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const d=newDesk({useLegacyMenu:true}),events={};
 for(let i=0;i<3;i++)d.apply({action:'add',table:5,dish:'pho'});d.apply({action:'send',table:5});
 let t=d.snapshot().tables.find(t=>t.id===5),ids=t.items.map(i=>i.id);
 d.apply({action:'discount-apply',table:5,orderId:t.orderId,scope:'all',expectedVersion:d.snapshot().version,ids,percent:15,preset:'student',reason:'Студент'});
 const root={innerHTML:'',querySelector:()=>null},connection={},toast={};
 const rows=ids.map(value=>({value,checked:false}));
 const dom={'#discount-saving':{},'#discount-net':{},'#discount-count':{},'#discount-current':{},'#discount-remove':{},'[type=submit]':{},'#admin-error':{}};
 const form={id:'discount-form',elements:{percent:{value:'15'},preset:{value:'custom'},reason:{value:'Студент'}},querySelector:k=>dom[k],querySelectorAll:k=>k.includes(':checked')?rows.filter(i=>i.checked):rows};
 const admin={_html:'',open:false,showModal(){this.open=true},close(){this.open=false},querySelector:k=>k==='#discount-form'?form:dom[k],set innerHTML(html){this._html=html;for(const row of rows)row.checked=new RegExp('name="discountUnit" value="'+row.value+'" checked').test(html);},get innerHTML(){return this._html;}};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#admin-dialog':admin}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 const globals={document,location:{hash:'#cash'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},
 fetch:async(path,options)=>({ok:true,json:async()=>options?.method==='POST'?d.apply(JSON.parse(options.body)):d.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset)=>{events.click({target:{closest:()=>({dataset,closest:()=>form})}});await tick();};
 assert.match(root.innerHTML,/Скидка применена/);assert.match(root.innerHTML,/Изменить \/ снять/);
 await click({action:'discount-open',id:'edit'});
 assert.match(admin.innerHTML,/Изменить скидку/);assert.match(admin.innerHTML,/value="15"/);assert.match(admin.innerHTML,/value="Студент"/);assert.equal(rows.filter(i=>i.checked).length,3);
 form.elements.percent.value='10';events.input({target:{id:'discount-percent',form}});
 assert.match(dom['#discount-net'].textContent,/1\s*593/);
 await events.submit({target:form,preventDefault(){}});assert.equal(admin.open,false);
 assert.ok(d.snapshot().tables.find(t=>t.id===5).items.every(i=>i.price===53100&&i.discount.percent===10));
 await click({action:'discount-open',id:'edit'});assert.match(admin.innerHTML,/value="10"/);
 await click({action:'discount-preset',id:'remove'});assert.equal(dom['[type=submit]'].textContent,'Подтвердить снятие скидки');assert.match(dom['#discount-net'].textContent,/1\s*770/);
 await events.submit({target:form,preventDefault(){}});
 assert.ok(d.snapshot().tables.find(t=>t.id===5).items.every(i=>i.price===59000&&!i.discount));
 assert.doesNotMatch(root.innerHTML,/Скидка применена/);
});
test('V10A workspace: mobile tabs, compact order panel, hall filters, and button keeps takeaway default for subsequent items',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const d=newDesk({useLegacyMenu:true}),events={},root={innerHTML:'',querySelector:()=>null},connection={},toast={},paper={innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}};
 const panel={scrollIntoView(){}};const grid={innerHTML:'',scrollTop:0};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#receipt':paper,'#order-panel':panel,'#menu-grid':grid}[s]),querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn};
 const globals={document,location:{hash:'#floor'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},
 fetch:async(path,options)=>({ok:true,json:async()=>options?.method==='POST'?d.apply(JSON.parse(options.body)):d.snapshot()})};
 runInNewContext(await readFile(new URL('./public/app.js',import.meta.url),'utf8'),globals);
 const tick=()=>new Promise(r=>setImmediate(r));await tick();
 const click=async(dataset)=>{events.click({target:{closest:()=>({dataset})}});await tick();};
 assert.match(root.innerHTML,/mobile-order-menu/);assert.match(root.innerHTML,/order-scroll/);assert.match(root.innerHTML,/order-footer-actions/);
 await click({action:'service-fast',id:'away'});await click({action:'add',id:'pho'});assert.equal(d.snapshot().tables.find(t=>t.id===5).items[0].service,'away');
 await click({action:'order-mobile-tab',id:'order'});assert.match(root.innerHTML,/mobile-order-order/);assert.match(root.innerHTML,/Новые блюда/);
 await click({action:'send'});assert.match(root.innerHTML,/Отправлено на кухню/);assert.match(paper.innerHTML,/С СОБОЙ/);
 await click({action:'dismiss'});await click({action:'go-cash'});assert.match(root.innerHTML,/mobile-cash-items/);
 await click({action:'select-all'});await click({action:'jump'});assert.match(root.innerHTML,/mobile-cash-pay/);assert.match(root.innerHTML,/Наличными/);assert.match(root.innerHTML,/% Скидка/);
 await click({action:'cash-mobile-tab',id:'items'});assert.match(root.innerHTML,/mobile-cash-items/);
 await click({view:'tables'});assert.match(root.innerHTML,/Свободные/);
 await click({action:'hall-filter',id:'free'});assert.doesNotMatch(root.innerHTML,/Стол 05/);assert.match(root.innerHTML,/Стол 01/);
 await click({action:'hall-filter',id:'open'});assert.match(root.innerHTML,/Стол 05/);assert.doesNotMatch(root.innerHTML,/Стол 01/);
});
test('V10A stylesheet served separately, print styling retained and key mobile controls exist', async t=>{
 const server=createServer(newDesk(),{unsafeTestOnly:true}).listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const page=await(await fetch(base+'/')).text();assert.match(page,/polish.css/);assert.match(page,/V11A/);
 const css=await(await fetch(base+'/polish.css')).text();
 assert.match(css,/@media screen and \(max-width:760px\)/);assert.match(css,/mobile-order-menu>\.order-side/);assert.match(css,/mobile-cash-pay>div\.panel/);
 assert.match(css,/order-scroll\{flex:1;overflow:auto/);assert.match(css,/\.cash-discount-shortcut\{display:none\}/);
 const printCSS=await(await fetch(base+'/style.css')).text();assert.match(printCSS,/@media print/);assert.match(printCSS,/print-unified/);
});
