import { catalog, groups, skus } from './menu.mjs';
import { applyAttendance } from './attendance.mjs';
import { randomUUID } from 'node:crypto';
import { MUTATION_LIMIT, parseMutation, mutationError, validateMutationLedger } from './mutation.mjs';
export const menu = [
 {id:'pho',name:'Фо бо',cat:'Горячее',price:59000,icon:'🍜',desc:'Бульон, говядина, рисовая лапша'},
 {id:'bun',name:'Бун бо',cat:'Горячее',price:64000,icon:'🥢',desc:'Лапша с говядиной и зеленью'},
 {id:'roll',name:'Нэм',cat:'Закуски',price:32000,icon:'🥟',desc:'Хрустящие рулетики'},
 {id:'salad',name:'Салат с манго',cat:'Закуски',price:39000,icon:'🥗',desc:'Манго, овощи и лайм'},
 {id:'tea',name:'Жасминовый чай',cat:'Напитки',price:18000,icon:'🍵',desc:'Чайник 400 мл'},
 {id:'coffee',name:'Кофе по-вьетнамски',cat:'Напитки',price:26000,icon:'☕',desc:'Кофе со сгущённым молоком'}
];
const expect=(v,msg)=>{if(!v)throw new Error(msg)};
export function createDesk({uuid=randomUUID, now=Date.now, initial, useLegacyMenu=false, persist=()=>{}, mutationLimit=MUTATION_LIMIT}={}) {
 let state=initial?{...structuredClone(initial),instance:uuid()}:{tables:[1,2,3,4,5,6].map(id=>({id,items:[],sales:[]})),tickets:[],receipts:[],orders:[],menu,instance:uuid(),version:0};
 validateMutationLedger(state);
 if(!Number.isSafeInteger(mutationLimit)||mutationLimit<1||mutationLimit>MUTATION_LIMIT)throw Error('Invalid mutation limit');
 state.apiRevision=25;
 delete state.mutationProtocol; // HTTP capability is advertised by the running server, never persisted.
 state.discountPresets??={student:15,birthday:10,employee:0};
 // Reconcile legacy tickets conservatively: the batch on an active portion is authoritative.
 for(const t of state.tables){
   if(t.items.length&&!t.orderId)t.orderId=uuid();
   for(const i of t.items)i.service??='here';
 }
 for(const ticket of state.tickets){
   if(!ticket.orderId){
     const owner=state.tables.find(t=>t.items.some(i=>i.batch===ticket.id));
     if(owner)ticket.orderId=owner.orderId;
     else ticket.legacyArchive=true;
   }
 }

 state.menu=useLegacyMenu?menu:[];
 state.managedCatalog=structuredClone(initial?.managedCatalog??catalog);
 function refreshCatalog(){
   state.catalog=useLegacyMenu?null:state.managedCatalog;
   state.menuGroups=useLegacyMenu?null:[...new Set([...groups,...state.managedCatalog.map(p=>p.cat)])];
   const pairs=state.managedCatalog.flatMap(p=>[[p.name,p.nameVi],...p.variants.map(v=>[p.name+(v.label?' · '+v.label:''),p.nameVi+(v.labelVi?' · '+v.labelVi:'')])]);
   state.translationHistory={...Object.fromEntries([...catalog.map(p=>[p.name,p.nameVi]),...skus.map(s=>[s.name,s.nameVi]),['Фо бо','Phở bò'],['Бун бо','Bún bò'],['Нэм','Nem'],['Салат с манго','Salad xoài'],['Жасминовый чай','Trà nhài'],['Кофе по-вьетнамски','Cà phê Việt Nam']]),...state.translationHistory,...Object.fromEntries(pairs.filter(x=>x[1]))};
   state.translations=state.translationHistory;
 }
 refreshCatalog();
 const clean=(v,max,required=false)=>{expect(typeof v==='string'&&v.trim().length<=max&&(!required||v.trim())&&!/[\x00-\x1f\x7f]/.test(v),'Проверьте текстовые поля');return v.trim();};
 state.dayCounters??={};
 const day=at=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
 const nextNumber=(kind,at)=>{
   const date=day(at),key=date+'|'+kind;
   const n=(state.dayCounters[key]||0)+1;state.dayCounters[key]=n;
   return {date,number:n};
 };
 state.attendance??=[];
 state.shifts??=[];
 state.currentShiftId??=null;
 const actorInfo=a=>a?{id:a.id,name:a.name,role:a.role}:{id:'demo',name:'Демо',role:'owner'};
 const currentShift=()=>state.shifts.find(s=>s.id===state.currentShiftId&&!s.closedAt);
 const methods=['cash','card','sbp','transfer'];
 const totalsFor=shift=>{
   const payments=Object.fromEntries(methods.map(m=>[m,0])),refunds={...payments};
   let expenses=0;
   for(const e of shift.entries){
     if(e.type==='payment')payments[e.method]=(payments[e.method]||0)+e.amount;
     else if(e.type==='refund')refunds[e.method]=(refunds[e.method]||0)+e.amount;
     else if(e.type==='expense')expenses+=e.amount;
   }
   const gross=Object.values(payments).reduce((a,b)=>a+b,0),returned=Object.values(refunds).reduce((a,b)=>a+b,0);
   return {payments,refunds,gross,returned,net:gross-returned,expenses,expectedCash:shift.openingCash+payments.cash-refunds.cash-expenses};
 };
 const pendingTransfers=()=>state.tables.flatMap(t=>t.sales.filter(x=>x.status==='pending'&&x.method==='transfer').map(x=>({table:t.id,id:x.id,amount:x.amount,at:x.createdAt,ref:x.ref||'',shiftId:x.shiftId,actor:x.actor})));
 const createShift=(openingCash,actor)=>{
   expect(Number.isSafeInteger(openingCash)&&openingCash>=0&&openingCash<=999999999,'Проверьте сумму в кассе');
   const at=now(),seq=nextNumber('shift',at),shift={id:uuid(),date:seq.date,number:seq.number,openedAt:at,openingCash,openedBy:actorInfo(actor),entries:[]};
   state.shifts.unshift(shift);state.currentShiftId=shift.id;return shift;
 };
 const requireShift=actor=>{
   // Preserve the initial demo flow; thereafter a closed shift must be opened explicitly.
   const shift=currentShift()||(!state.shifts.length?createShift(0,actor):null);
   expect(shift,'Смена закрыта. Откройте новую смену в отчёте.');return shift;
 };
 const logEntry=(shift,type,method,amount,actor,detail={})=>shift.entries.unshift({id:uuid(),type,method,amount,at:now(),actor:actorInfo(actor),...detail});
 const apply=(input,actor)=>{
 const a=input.action;
 if(a==='discount-settings'){
   expect(!actor||actor.role==='owner','Только владелец');
   const keys=['student','birthday','employee'],values=input.presets;
   expect(values&&keys.every(k=>Number.isInteger(values[k])&&values[k]>=0&&values[k]<=100),'Скидка должна быть от 0 до 100%');
   const next=Object.fromEntries(keys.map(k=>[k,values[k]]));
   (state.discountPresetChanges??=[]).unshift({at:now(),actor:actorInfo(actor),before:{...state.discountPresets},after:next});
   state.discountPresets=next;return;
 }

 if(a.startsWith('attendance-')){applyAttendance(state,input,actor,{now,uuid});return;}
 if(a==='shift-open'){
   expect(!currentShift(),'Смена уже открыта');createShift(input.openingCash,actor);return;
 }
 if(a==='shift-expense'){
   const shift=requireShift(actor),reason=clean(input.reason,120,true);
   expect(Number.isSafeInteger(input.amount)&&input.amount>0&&input.amount<=999999999,'Введите сумму расхода');
   expect(input.amount<=totalsFor(shift).expectedCash,'В кассе недостаточно наличных');
   logEntry(shift,'expense','cash',input.amount,actor,{reason});return;
 }
 if(a==='shift-close'){
   const shift=currentShift();expect(shift&&shift.id===input.shiftId,'Смена уже закрыта или изменилась');
   expect(!state.tables.some(t=>t.sales.some(x=>x.status==='pending'&&x.method!=='transfer')),'Завершите ожидающие оплаты картой или СБП');
   expect(Number.isSafeInteger(input.countedCash)&&input.countedCash>=0&&input.countedCash<=999999999,'Введите фактическую сумму наличных');
   const totals=totalsFor(shift),difference=input.countedCash-totals.expectedCash,reason=clean(input.reason??'',120);
   expect(!difference||reason,'Укажите причину расхождения');
   shift.closedAt=now();shift.closedBy=actorInfo(actor);shift.countedCash=input.countedCash;shift.difference=difference;shift.closeReason=reason;
   shift.summary={...totals,pendingTransfers:pendingTransfers().filter(x=>x.shiftId===shift.id).reduce((n,x)=>n+x.amount,0)};state.currentShiftId=null;return;
 }

 if(a==='menu-save'){
   expect(!useLegacyMenu,'Тестовое меню недоступно для редактирования');
   const old=input.id?state.managedCatalog.find(p=>p.id===input.id):null;
   expect(!input.id||old,'Блюдо не найдено');
   const title=clean(input.name,100,true),nameVi=clean(input.nameVi??'',100),cat=clean(input.cat,60,true),sub=clean(input.sub??'',60),desc=clean(input.desc??'',300);
   expect(Array.isArray(input.variants)&&input.variants.length>=1&&input.variants.length<=20,'Добавьте от 1 до 20 вариантов');
   const seen=new Set(),variants=input.variants.map(v=>{
     const prior=v.id?old?.variants.find(x=>x.id===v.id):null;
     expect(!v.id||prior&&!seen.has(v.id),'Неверный или повторный вариант');
     if(v.id)seen.add(v.id);
     expect(Number.isSafeInteger(v.price)&&v.price>=0&&v.price<=99999999,'Проверьте цену');
     return {id:prior?.id??uuid(),label:clean(v.label??'',100),labelVi:clean(v.labelVi??'',100),price:v.price,active:v.active!==false};
   });
   // Never silently remove existing SKUs; disabled options remain identifiable for history.
   for(const v of old?.variants??[])if(!seen.has(v.id))variants.push({...v,active:false});
   expect(variants.some(v=>v.active),'Нужен хотя бы один доступный вариант');
   const activeLabels=variants.filter(v=>v.active).map(v=>v.label);
   expect(new Set(activeLabels).size===activeLabels.length,'У вариантов должны быть разные названия');
   const product={id:old?.id??uuid(),name:title,nameVi,cat,sub,desc,variants,active:input.active!==false};
   if(old)state.managedCatalog=state.managedCatalog.map(p=>p.id===old.id?product:p);else state.managedCatalog.push(product);
   refreshCatalog();return;
 }
 if(a==='menu-toggle'){
   const p=state.managedCatalog.find(p=>p.id===input.id);expect(p&&typeof input.active==='boolean','Блюдо не найдено');
   p.active=input.active;refreshCatalog();return;
 }
 if(a==='delivery-add'){
   const ref=typeof input.ref==='string'?input.ref.trim():'';
   expect(ref.length>0&&ref.length<=40&&/^[\p{L}\p{N} _.-]+$/u.test(ref),'Введите номер заказа Яндекс (до 40 символов)');
   expect(!state.tables.some(t=>t.source==='yandex'&&t.ref===ref)&&!state.orders.some(o=>o.source==='yandex'&&o.ref===ref&&day(o.at)===day(now())),'Такой заказ уже записан сегодня');
   const id=Math.min(0,...state.tables.map(t=>t.id),...state.orders.map(t=>t.table))-1;
   state.tables.push({id,source:'yandex',ref,items:[],sales:[],orderId:uuid()});
   return;
 }
 if(a==='table-add'){
   const id=input.number;
   expect(Number.isInteger(id)&&id>=1&&id<=999,'Введите номер от 1 до 999');
   expect(!state.tables.some(t=>t.id===id),'Такой стол уже есть');
   state.tables.push({id,items:[],sales:[]});state.tables.sort((x,y)=>x.id-y.id);
   return;
 }
 if(a==='refund'){
   const order=state.orders.find(o=>o.id===input.id);expect(order,'Закрытый заказ не найден');expect(order.source!=='yandex','Возврат Яндекс оформляется через площадку');
   const ids=input.ids;
   expect(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Выберите порции для возврата');
   const reason=typeof input.reason==='string'?input.reason.trim():'';
   expect(reason.length>0&&reason.length<=120&&!/[\x00-\x1f\x7f]/.test(reason),'Укажите причину возврата (до 120 символов)');
   const rows=ids.map(id=>order.lines.find(i=>i.id===id));
   const previous=new Set(order.refunds.flatMap(r=>r.ids));
   expect(rows.every(i=>i&&!previous.has(i.id)),'Позиция уже возвращена или недоступна');
   expect(!rows.some(i=>i.method==='yandex'),'Возврат Яндекс оформляется через площадку');
   expect(rows.some(i=>i.price>0),'В выбранных позициях нет оплаченной суммы для возврата');
   const grouped=new Map();
   for(const i of rows){
    const row=grouped.get(i.receiptId)??{receiptId:i.receiptId,method:i.method,amount:0};
    row.amount+=i.price;grouped.set(i.receiptId,row);
   }
   const shift=requireShift(actor);for(const r of grouped.values())logEntry(shift,'refund',r.method,r.amount,actor,{orderId:order.id,receiptId:r.receiptId,reason});
   order.refunds.unshift({id:uuid(),shiftId:shift.id,at:now(),ids,reason,...(actor?{actor:{id:actor.id,name:actor.name,role:actor.role}}:{}),amount:rows.reduce((n,i)=>n+i.price,0),payments:[...grouped.values()]});
   return;
 }
 const t=state.tables.find(v=>v.id===input.table);expect(t,'Стол не найден');
 const get=(id)=>t.items.find(i=>i.id===id);
 const draft=()=>t.items.filter(i=>i.kitchen==='draft');
 const retain=(list,data)=>{list.unshift(data);};
 const origin={...(t.source==='yandex'?{source:t.source,ref:t.ref}:{}),orderId:t.orderId,...(t.orderNumber?{orderNumber:t.orderNumber,orderDate:t.orderDate}:{})};
 const discountFields=i=>i.discount?{basePrice:i.basePrice,discount:{...i.discount}}:{};
 const cashFields=s=>s.method==='cash'?{received:s.received,change:s.change}:{};
 const orderFields=['orderId','orderNumber','orderDate','defaultService','events'];
 const clearOrder=table=>{table.items=[];table.sales=[];for(const k of orderFields)delete table[k];};
 const closeIfSettled=at=>{
   if(!t.items.every(i=>i.payment==='paid')||!t.orderId||(!t.items.length&&!t.events?.length))return;
   const payments=t.sales.filter(x=>x.status==='paid').map(x=>({id:x.id,method:x.method,amount:x.amount,at:x.finishedAt,...cashFields(x)}));
   const paidBy=new Map(t.sales.filter(x=>x.status==='paid').flatMap(x=>x.items.map(id=>[id,x])));
   state.orders.unshift({id:t.orderId,table:t.id,...origin,at,amount:payments.reduce((n,p)=>n+p.amount,0),payments,
     lines:t.items.map(i=>({id:i.id,dish:i.dish,name:i.name,...(i.nameVi?{nameVi:i.nameVi}:{}),note:i.note,price:i.price,...discountFields(i),service:i.service,addedBy:i.addedBy,receiptId:paidBy.get(i.id).id,method:paidBy.get(i.id).method})),refunds:[],events:t.events||[],...(payments.length?{}:{status:'cancelled'})});
   clearOrder(t);if(t.source==='yandex')state.tables=state.tables.filter(x=>x!==t);
 };
 const recordPaid=sale=>{
   if(sale.status==='paid'){
    const shift=requireShift(actor);logEntry(shift,'payment',sale.method,sale.amount,actor,{receiptId:sale.id,orderId:t.orderId});
    retain(state.receipts,{id:sale.id,table:t.id,...origin,at:sale.finishedAt,actor:actorInfo(actor),shiftId:shift.id,method:sale.method,amount:sale.amount,...cashFields(sale),
      lines:sale.items.map(id=>{const i=get(id);return {id:i.id,dish:i.dish,name:i.name,...(i.nameVi?{nameVi:i.nameVi}:{}),price:i.price,...discountFields(i),note:i.note,service:i.service,addedBy:i.addedBy};})});
    closeIfSettled(sale.finishedAt);
   }
 };
 const makeNotice=(table,event,lines=[])=>{
   const at=event.at,seq=nextNumber('ticket',at),id=uuid();
   state.tickets.unshift({id,batchGroup:id,table:table.id,orderId:table.orderId,orderNumber:table.orderNumber,orderDate:table.orderDate,kind:event.kind,notice:event,service:'notice',ticketNumber:seq.number,ticketDate:seq.date,actor:actorInfo(actor),at,lines});
 };
 if(a==='discount-apply'){
   expect(t.id>0&&t.orderId===input.orderId&&t.items.length,'Заказ изменился');
   expect(!t.sales.some(s=>s.status==='pending'),'Сначала завершите ожидающие оплаты');
   expect(['all','selected'].includes(input.scope),'Выберите область скидки');
   const eligible=t.items.filter(i=>i.kitchen==='sent'&&i.payment==='unpaid');
   if(input.scope==='all')expect(eligible.length===t.items.length,'Скидка на весь заказ доступна до первой оплаты, после отправки всех блюд');
   const ids=input.ids;
   expect(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Выберите позиции');
   const items=eligible.filter(i=>ids.includes(i.id));
   expect(items.length===ids.length&&(input.scope!=='all'||items.length===t.items.length),'Позиции изменились или уже оплачены');
   // Compare the affected portions rather than unrelated activity at another table.
   // Legacy callers may still supply a whole-state revision.
   if(input.expectedLines!==undefined){
     const rows=input.expectedLines;
     expect(Array.isArray(rows)&&rows.length===ids.length&&new Set(rows.map(r=>r?.id)).size===ids.length,'Обновите список позиций');
     expect(items.every(i=>{const r=rows.find(x=>x?.id===i.id);return r&&r.price===i.price&&r.basePrice===(i.basePrice??i.price)&&r.discountVersion===(i.discount?.changeId??i.discount?.at??null)&&r.percent===(i.discount?.percent??0);}),
       'Скидка или цена изменились. Откройте скидку снова.');
   }else expect(input.expectedVersion===state.version,'Заказ или данные изменились. Откройте скидку снова.');
   const percent=input.percent;
   expect(Number.isInteger(percent)&&percent>=0&&percent<=100,'Скидка должна быть от 0 до 100%');
   const reason=clean(input.reason,120,true);
   const preset=input.preset??'custom';
   expect(['custom','student','birthday','employee'].includes(preset),'Неизвестный тип скидки');
   if(preset!=='custom')expect(percent>0&&state.discountPresets[preset]===percent,'Настройка скидки изменилась');
   // Allocate exact integer kopecks, largest remainder first; no compounding.
   const rows=items.map((i,index)=>{const base=i.basePrice??i.price;const raw=base*percent;return {i,index,base,amount:Math.floor(raw/100),rem:raw%100};});
   let left=Math.round(rows.reduce((n,r)=>n+r.base,0)*percent/100)-rows.reduce((n,r)=>n+r.amount,0);
   for(const r of [...rows].sort((a,b)=>b.rem-a.rem||a.index-b.index)){if(left<=0)break;r.amount++;left--;}
   const at=now(),event={id:uuid(),kind:'discount',scope:input.scope,percent,preset,reason,at,actor:actorInfo(actor),items:rows.map(r=>({id:r.i.id,name:r.i.name,basePrice:r.base,before:r.i.price,after:r.base-r.amount})),amount:rows.reduce((n,r)=>n+r.amount,0)};
   for(const r of rows){
     r.i.price=r.base-r.amount;
     if(percent){r.i.basePrice=r.base;r.i.discount={percent,amount:r.amount,preset,reason,at,changeId:event.id,actor:actorInfo(actor)};}
     else{delete r.i.basePrice;delete r.i.discount;}
   }
   (t.events??=[]).push(event);return;
 }
 if(a==='physical-split'){
   expect(t.id>0&&t.source!=='yandex'&&t.items.length&&t.orderId===input.orderId,'Заказ изменился, обновите стол');
   expect(!t.sales.some(x=>x.status==='pending')&&t.items.every(i=>['paid','unpaid'].includes(i.payment)),'Разделение недоступно при ожидающей оплате или неизвестном состоянии');
   expect(t.sales.every(x=>['paid','declined'].includes(x.status)),'Недопустимое состояние оплаты');
   const target=state.tables.find(v=>v.id===input.target);
   expect(target&&target.id>0&&target!==t,'Выберите другой стол');
   expect(target.source!=='yandex','Заказ Яндекс нельзя использовать как стол назначения');
   expect((target.orderId??null)===(input.targetOrderId??null),'Целевой стол изменился');
   const ids=input.ids;
   expect(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Выберите порции для разделения');
   const selected=ids.map(get);
   expect(selected.every(Boolean),'Одна из выбранных порций недоступна');
   expect(selected.every(i=>i.payment==='unpaid'),'Выберите только неоплаченные порции');
   const sourceHasPaid=t.items.some(i=>i.payment==='paid');
   expect(sourceHasPaid||ids.length<t.items.length,'Для всех порций используйте перенос заказа');
   const targetOccupied=target.items.length||target.sales.length||target.orderId;
   if(targetOccupied){
     expect(target.orderId&&target.items.length,'Целевой заказ изменился');
     expect(target.sales.every(x=>x.status==='declined'),'Целевой заказ уже оплачен или ожидает оплату');
     expect(target.items.every(i=>i.payment==='unpaid'),'Целевой заказ содержит недоступные финансовые состояния');
   }else expect(!target.items.length&&!target.sales.length&&!target.orderId,'Целевой стол занят или изменился');
   if(input.expectedSourceTotal!==undefined)expect(input.expectedSourceTotal===t.items.filter(i=>i.payment==='unpaid').reduce((n,i)=>n+i.price,0),'Сумма исходного заказа изменилась');
   if(input.expectedTargetTotal!==undefined)expect(input.expectedTargetTotal===target.items.reduce((n,i)=>n+i.price,0),'Сумма целевого заказа изменилась');
   if(input.expectedMovedTotal!==undefined)expect(input.expectedMovedTotal===selected.reduce((n,i)=>n+i.price,0),'Сумма выбранных порций изменилась');
   expect(target.items.length+selected.length<=200,'Слишком много позиций');
   expect(!target.items.some(i=>ids.includes(i.id)),'Порция уже находится в целевом заказе');
   const sourceOrder={id:t.orderId,number:t.orderNumber,date:t.orderDate,table:t.id};
   const destinationOrderId=targetOccupied?target.orderId:uuid(),destinationNumber=targetOccupied?{number:target.orderNumber,date:target.orderDate}:nextNumber('order',now());
   const event={id:uuid(),kind:'split',at:now(),actor:actorInfo(actor),from:t.id,to:target.id,sourceOrder,
     targetOrder:{id:destinationOrderId,number:destinationNumber.number,date:destinationNumber.date,table:target.id},ids:[...ids],joinedExisting:!!targetOccupied};
   const moved=new Set(ids);
   if(targetOccupied){target.items.push(...selected);(target.events??=[]).push(event);}
   else{target.items=selected;target.sales=[];target.orderId=destinationOrderId;target.orderNumber=destinationNumber.number;target.orderDate=destinationNumber.date;target.events=[event];}
   t.items=t.items.filter(i=>!moved.has(i.id));(t.events??=[]).push({...event,targetOrder:{...event.targetOrder}});
   const sent=selected.filter(i=>i.kitchen==='sent');
   if(sent.length)makeNotice(target,event,sent.map(i=>({name:i.name,nameVi:i.nameVi,note:i.note,service:i.service,qty:1,portionId:i.id})));
   if(sourceHasPaid&&t.items.length&&t.items.every(i=>i.payment==='paid'))closeIfSettled(event.at);
   return;
 }
 if(a==='table-transfer'||a==='table-merge'){
   expect(t.id>0&&t.items.length&&t.orderId===input.orderId,'Заказ изменился, обновите стол');
   const target=state.tables.find(v=>v.id===input.target);expect(target&&target.id>0&&target!==t,'Выберите другой стол');
   expect((target.orderId??null)===(input.targetOrderId??null),'Целевой стол изменился');
   expect(!t.sales.some(x=>x.status==='pending')&&!target.sales.some(x=>x.status==='pending'),'Сначала завершите ожидающие оплаты');
   const merging=a==='table-merge',sourceOrder={id:t.orderId,number:t.orderNumber,date:t.orderDate,table:t.id};
   if(merging){
     expect(target.items.length,'Для объединения выберите занятый стол');
     expect(!t.sales.some(x=>x.status==='paid')&&!target.sales.some(x=>x.status==='paid'),'Нельзя объединить заказы после оплаты');
     expect(t.items.length+target.items.length<=200,'Слишком много позиций');
   }else expect(!target.items.length,'Стол занят. Выберите свободный стол или объединение');
   const hadKitchen=t.items.some(i=>i.kitchen==='sent')||state.tickets.some(j=>j.orderId===t.orderId);
   if(merging){
     target.items.push(...t.items);target.events=[...(target.events||[]),...(t.events||[])];
   }else{
     clearOrder(target);target.items=t.items;target.sales=t.sales;
     for(const k of orderFields)if(t[k]!=null)target[k]=t[k];
   }
   for(const j of state.tickets.filter(j=>j.orderId===sourceOrder.id)){
     j.originalTable??=j.table;j.originalOrderId??=j.orderId;j.originalOrderNumber??=j.orderNumber;j.originalOrderDate??=j.orderDate;
     j.table=target.id;j.orderId=target.orderId;j.orderNumber=target.orderNumber;j.orderDate=target.orderDate;
   }
   // The original issued receipt remains unchanged even when a partly paid order moves.
   const event={id:uuid(),kind:merging?'merge':'move',at:now(),actor:actorInfo(actor),from:t.id,to:target.id,sourceOrder,targetOrder:{id:target.orderId,number:target.orderNumber,date:target.orderDate,table:target.id}};
   (target.events??=[]).push(event);clearOrder(t);
   if(hadKitchen)makeNotice(target,event);
   return;
 }
 if(a==='cancel-sent'){
   expect(t.id>0&&t.orderId===input.orderId,'Заказ изменился');
   expect(!t.sales.some(s=>s.status==='pending'),'Сначала завершите ожидающие оплаты');
   const ids=input.ids;expect(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Выберите позиции для отмены');
   const items=ids.map(get);expect(items.every(i=>i&&i.kitchen==='sent'&&i.payment==='unpaid'),'Отмена доступна только для неоплаченных отправленных порций');
   const reason=clean(input.reason,120,true),event={id:uuid(),kind:'cancel',at:now(),actor:actorInfo(actor),reason,items:items.map(i=>({...i}))};
   (t.events??=[]).push(event);
   const lines=[...Map.groupBy(items,i=>JSON.stringify([i.name,i.nameVi,i.note,i.service])).values()].map(g=>({name:g[0].name,nameVi:g[0].nameVi,note:g[0].note,service:g[0].service,qty:g.length}));
   makeNotice(t,event,lines);t.items=t.items.filter(i=>!ids.includes(i.id));closeIfSettled(event.at);return;
 }
 if(a==='table-remove'){
   expect(!t.items.length,'Нельзя удалить стол с открытым заказом');
   state.tables=state.tables.filter(x=>x!==t);
 }else if(a==='add'){
   const product=state.managedCatalog.find(p=>p.variants.some(v=>v.id===input.dish));
   const variant=product?.variants.find(v=>v.id===input.dish);
   if(!useLegacyMenu&&product)expect(product.active!==false&&variant.active!==false,'Блюдо или вариант недоступны');
   const m=useLegacyMenu?menu.find(x=>x.id===input.dish):variant?{name:product.name+(variant.label?' · '+variant.label:''),nameVi:product.nameVi+(variant.labelVi?' · '+variant.labelVi:''),price:variant.price}:t.items.find(i=>i.dish===input.dish&&i.kitchen==='draft');expect(m,'Блюдо не найдено');expect(t.items.length<200,'Достигнут лимит позиций стола');
   if(!t.orderId)t.orderId=uuid();
   if(!t.orderNumber){const n=nextNumber('order',now());t.orderNumber=n.number;t.orderDate=n.date;}
   const service=t.source==='yandex'?'away':(input.service??t.defaultService??'here');
   expect(['here','away'].includes(service),'Неверный тип подачи');
   t.items.push({id:uuid(),dish:input.dish,name:m.name,...(m.nameVi?{nameVi:m.nameVi}:{}),price:m.basePrice??m.price,kitchen:'draft',payment:'unpaid',note:'',service,addedBy:actorInfo(actor)});
 }else if(a==='remove'){
   let i=get(input.id);expect(i?.kitchen==='draft','Можно удалить только неотправленную позицию');t.items=t.items.filter(x=>x!==i);if(t.events?.length)closeIfSettled(now());
 }else if(a==='service-all'){
   expect(t.source!=='yandex'&&['here','away'].includes(input.service),'Неверный тип подачи');
   t.defaultService=input.service;
   for(const i of draft())i.service=input.service;
 }else if(a==='service-many'){
   expect(t.source!=='yandex'&&Array.isArray(input.changes)&&input.changes.length>0&&input.changes.length<=200,'Неверный список порций');
   const seen=new Set(),updates=[];
   for(const change of input.changes){
     const i=get(change.id);
     expect(i?.kitchen==='draft'&&!seen.has(i.id)&&['here','away'].includes(change.service),'Порция уже отправлена или недоступна');
     seen.add(i.id);updates.push([i,change.service]);
   }
   for(const [i,service] of updates)i.service=service;
 }else if(a==='service'){
   const i=get(input.id);expect(i?.kitchen==='draft','Нельзя изменить подачу отправленной позиции');
   expect(['here','away'].includes(input.service)&&!(t.source==='yandex'&&input.service!=='away'),'Неверный тип подачи');
   i.service=input.service;
 }else if(a==='notes'){
   const changes=input.changes;
   expect(Array.isArray(changes)&&changes.length>0&&changes.length<=200,'Нет позиций для изменения');
   const seen=new Set();
   const updates=changes.map(change=>{
     const i=get(change?.id);
     expect(i?.kitchen==='draft'&&!seen.has(i.id),'Можно изменить примечание только к неотправленной порции');
     expect(typeof change.note==='string'&&change.note.length<=120&&!/[\x00-\x1f\x7f]/.test(change.note),'Примечание: до 120 символов в одну строку');
     seen.add(i.id);return [i,change.note.trim()];
   });
   for(const [i,note] of updates)i.note=note;
 }else if(a==='send'){
   const batch=draft();expect(batch.length,'Нет новых блюд');
   const batchGroup=uuid(),at=now();
   for(const [service,items] of Map.groupBy(batch,i=>i.service||'here')){
     const id=uuid(),lines=new Map(),seq=nextNumber('ticket',at);
     for(const i of items){
       const k=JSON.stringify([i.dish,i.name,i.note]);
       const row=lines.get(k)??{name:i.name,qty:0,...(i.nameVi?{nameVi:i.nameVi}:{}),...(i.note?{note:i.note}:{})};row.qty++;lines.set(k,row);
       i.kitchen='sent';i.batch=id;i.sentAt=at;
     }
     retain(state.tickets,{id,batchGroup,table:t.id,...origin,service,ticketNumber:seq.number,ticketDate:seq.date,actor:actorInfo(actor),...(t.source==='yandex'?{source:t.source,ref:t.ref}:{}),at,lines:[...lines.values()]});
   }
 }else if(a==='delivery-ready'){
   expect(t.source==='yandex','Это не заказ Яндекс');
   expect(t.items.length&&t.items.every(i=>i.kitchen==='sent')&&!t.sales.some(x=>x.status==='pending'),'Сначала отправьте все блюда на кухню');
   state.orders.unshift({id:t.orderId,table:t.id,...origin,at:now(),fulfillment:'ready',externalPayment:'not_tracked',amount:0,listedAmount:t.items.reduce((n,i)=>n+i.price,0),payments:[],
     lines:t.items.map(i=>({id:i.id,dish:i.dish,name:i.name,note:i.note,service:i.service,price:i.price,method:'yandex'})),refunds:[]});
   state.tables=state.tables.filter(x=>x!==t);
 }else if(a==='start'||a==='cash-pay'){
   expect(t.source!=='yandex','Оплата Яндекс выполняется вне кассы');
   expect(!t.sales.some(x=>x.status==='pending'&&x.method!=='transfer'),'Сначала завершите текущую оплату');
   const ids=input.ids;expect(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Выберите блюда');
   const items=ids.map(get);expect(items.every(i=>i&&i.kitchen!=='draft'&&i.payment==='unpaid'),'Одна из позиций уже оплачена или недоступна');
   const amount=items.reduce((sum,i)=>sum+i.price,0);
   expect(input.expectedAmount===amount||input.expectedAmount===undefined&&!items.some(i=>i.discount),'Сумма изменилась. Проверьте сумму и повторите оплату');
   const shift=requireShift(actor);
   if(a==='cash-pay'){
     expect(Number.isSafeInteger(input.received)&&input.received>=amount&&input.received<=999999999,'Проверьте сумму наличных: она должна покрывать оплату');
     const at=now();
     const sale={id:uuid(),items:ids,amount,method:'cash',status:'paid',createdAt:at,finishedAt:at,received:input.received,change:input.received-amount};
     for(const i of items)i.payment='paid';
     t.sales.push(sale);recordPaid(sale);
   }else{
     expect(['card','sbp','transfer'].includes(input.method),'Выберите способ оплаты');
     expect(amount>0,'Нулевая сумма: завершите расчёт наличными без сдачи');
     const sale={id:uuid(),items:ids,amount,method:input.method,status:'pending',createdAt:now(),shiftId:shift.id,actor:actorInfo(actor),...(input.method==='transfer'?{ref:clean(input.ref??'',120)}:{})};
     for(const i of items)i.payment='pending';
     t.sales.push(sale);
   }
 }else if(a==='finish'){
   const sale=t.sales.find(x=>x.id===input.id);expect(sale?.status==='pending','Эта операция уже завершена');
   expect(['paid','declined'].includes(input.status),'Неизвестный результат');
   if(sale.method==='transfer')expect(!actor||actor.role==='owner','Перевод подтверждает владелец');
   if(input.status==='paid')requireShift(actor);
   sale.status=input.status;sale.finishedAt=now();
   for(const id of sale.items)get(id).payment=input.status==='paid'?'paid':'unpaid';
   recordPaid(sale);
 }else throw new Error('Неизвестная операция');
 };
 const applyLegacy=(input,actor)=>{
   const before=structuredClone(state);
   try{apply(input,actor);state.version++;persist(state);return structuredClone(state);}
   catch(e){state=before;throw e;}
 };
 const applyMutation=(input,actor,prepare=value=>value)=>{
   if(!actor||typeof actor.id!=='string'||!actor.id||actor.id.length>128)throw mutationError('UNAUTHENTICATED','Войдите в систему',401);
   const request=parseMutation(input);
   const rows=state._mutationLedger??[];
   const prior=rows.find(r=>r.requestId===request.requestId);
   if(prior){
     if(prior.actorId!==actor.id||prior.fingerprint!==request.fingerprint)throw mutationError('REQUEST_ID_CONFLICT','Идентификатор запроса уже использован');
     return {state:structuredClone(state),ack:{requestId:request.requestId,appliedVersion:prior.appliedVersion,replayed:true}};
   }
   if(request.expectedInstance!==state.instance||request.expectedVersion!==state.version)throw mutationError('STALE_STATE','Данные изменились. Обновите состояние');
   if(rows.length>=mutationLimit)throw mutationError('MUTATION_LEDGER_FULL','Журнал запросов заполнен; требуется обслуживание',503);
   if(!Number.isSafeInteger(state.version+1))throw mutationError('VERSION_EXHAUSTED','Ревизия состояния исчерпана',503);
   const before=structuredClone(state);
   try{
     const {mutation,...payload}=structuredClone(input);
     try{apply(prepare(payload),actor);}catch(e){throw mutationError('MUTATION_REJECTED',e.message,e.status||409);}
     state.version++;
     (state._mutationLedger??=[]).push({requestId:request.requestId,actorId:actor.id,fingerprint:request.fingerprint,appliedVersion:state.version});
     persist(state);
     return {state:structuredClone(state),ack:{requestId:request.requestId,appliedVersion:state.version,replayed:false}};
   }catch(e){state=before;throw e;}
 };
 return {snapshot:()=>structuredClone(state),apply:applyLegacy,applyMutation};
}
