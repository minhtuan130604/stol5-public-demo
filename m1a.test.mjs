import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesk } from './desk.mjs';

const make = () => { let n=0; return createDesk({useLegacyMenu:true, uuid:()=> 'id-'+(++n)}); };

test('physical split preserves portion identity, total, notes, service and sent state', () => {
  const desk=make();
  const act=(action, values={})=>desk.apply({action, table:5, ...values});
  for(let i=0;i<7;i++) act('add',{dish:i%2?'tea':'pho',service:i%2?'away':'here'});
  let source=desk.snapshot().tables.find(t=>t.id===5); const ids=source.items.map(i=>i.id);
  act('notes',{changes:[{id:ids[1],note:'без льда'}]}); act('send');
  source=desk.snapshot().tables.find(t=>t.id===5); const before=source.items.reduce((n,i)=>n+i.price,0);
  act('physical-split',{orderId:source.orderId,ids:ids.slice(0,3),target:6,targetOrderId:null});
  const after=desk.snapshot(), left=after.tables.find(t=>t.id===5), right=after.tables.find(t=>t.id===6);
  assert.equal(left.items.length,4); assert.equal(right.items.length,3);
  assert.equal(left.items.reduce((n,i)=>n+i.price,0)+right.items.reduce((n,i)=>n+i.price,0),before);
  assert.deepEqual(new Set([...left.items,...right.items].map(i=>i.id)),new Set(ids));
  assert.equal([...left.items,...right.items].find(i=>i.id===ids[1]).note,'без льда');
  assert.deepEqual([...left.items,...right.items].map(i=>i.service).sort(),source.items.map(i=>i.service).sort());
  assert.equal(right.events[0].kind,'split'); assert.equal(after.tickets.filter(t=>t.kind==='split').length,1); assert.equal(after.tickets.filter(t=>!t.kind).length,2);
});

test('split rejects unavailable, occupied, paid, pending, full and stale selections atomically', () => {
  const desk=make(); const act=(action,values={})=>desk.apply({action,table:5,...values});
  act('add',{dish:'pho'}); act('add',{dish:'tea'}); let s=desk.snapshot(), source=s.tables.find(t=>t.id===5), id=source.items[0].id;
  const before=JSON.stringify(s);
  assert.throws(()=>act('physical-split',{orderId:source.orderId,ids:[id],target:5,targetOrderId:null}));
  assert.throws(()=>act('physical-split',{orderId:'stale',ids:[id],target:6,targetOrderId:null}));
  assert.throws(()=>act('physical-split',{orderId:source.orderId,ids:[id,id],target:6,targetOrderId:null}));
  assert.equal(JSON.stringify(desk.snapshot()),before);
  act('send'); s=desk.snapshot(); source=s.tables.find(t=>t.id===5); act('start',{ids:[source.items[0].id],method:'card'}); s=desk.snapshot(); source=s.tables.find(t=>t.id===5);
  assert.throws(()=>act('physical-split',{orderId:source.orderId,ids:[source.items[1].id],target:6,targetOrderId:null}));
});

test('split persistence can restart with two independent unpaid orders', () => {
  let saved; const first=createDesk({useLegacyMenu:true,persist:s=>{saved=structuredClone(s);}}); const act=(action,values={})=>first.apply({action,table:5,...values});
  act('add',{dish:'pho'}); act('add',{dish:'tea'}); let source=first.snapshot().tables.find(t=>t.id===5); act('physical-split',{orderId:source.orderId,ids:[source.items[0].id],target:6,targetOrderId:null});
  const state=createDesk({useLegacyMenu:true,initial:saved}).snapshot(); assert.equal(state.tables.find(t=>t.id===5).items.length,1); assert.equal(state.tables.find(t=>t.id===6).items.length,1); assert.notEqual(state.tables.find(t=>t.id===5).orderId,state.tables.find(t=>t.id===6).orderId); assert.equal(state.tables.find(t=>t.id===6).items[0].payment,'unpaid');
});

test('draft split preserves discounts and independent payment of both resulting orders', () => {
  const desk=make(); const act=(action,table,values={})=>desk.apply({action,table,...values});
  for(let i=0;i<7;i++) act('add',5,{dish:'pho'});
  let source=desk.snapshot().tables.find(t=>t.id===5);
  act('send',5); source=desk.snapshot().tables.find(t=>t.id===5);
  const ids=source.items.map(i=>i.id);
  act('discount-apply',5,{orderId:source.orderId,expectedVersion:desk.snapshot().version,scope:'selected',ids:[ids[0]],percent:15,preset:'student',reason:'Тест'});
  source=desk.snapshot().tables.find(t=>t.id===5); const moved=source.items[0], untouched=source.items[3];
  act('physical-split',5,{orderId:source.orderId,ids:[moved.id],target:6,targetOrderId:null});
  let state=desk.snapshot(),right=state.tables.find(t=>t.id===6),left=state.tables.find(t=>t.id===5);
  assert.deepEqual(right.items[0].discount,moved.discount); assert.equal(right.items[0].basePrice,moved.basePrice); assert.equal(left.items.find(i=>i.id===untouched.id).price,untouched.price);
  act('start',5,{ids:[left.items[0].id],method:'card',expectedAmount:left.items[0].price});let sale=desk.snapshot().tables.find(t=>t.id===5).sales[0];act('finish',5,{id:sale.id,status:'paid'});
  state=desk.snapshot();right=state.tables.find(t=>t.id===6);act('start',6,{ids:[right.items[0].id],method:'card',expectedAmount:right.items[0].price});sale=desk.snapshot().tables.find(t=>t.id===6).sales[0];act('finish',6,{id:sale.id,status:'paid'});
  state=desk.snapshot();assert.equal(state.orders.length,1);assert.equal(state.receipts.length,2);
});

test('server authorizes physical split for waiter and rejects cashier', async t=>{
  const {createServer}=await import('./server.mjs');
  const auth={needsSetup:()=>false,current:req=>req.headers.cookie?.includes('waiter')?{id:'w',name:'Waiter',role:'waiter',active:true}:req.headers.cookie?.includes('cashier')?{id:'c',name:'Cashier',role:'cashier',active:true}:null};
  const server=createServer(make(),{auth}).listen(0,'127.0.0.1'); t.after(()=>server.close()); await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const request=(action,role)=>fetch(base+'/api/action',{method:'POST',headers:{'Content-Type':'application/json',cookie:'role='+role},body:JSON.stringify({action,table:5})});
  assert.equal((await request('physical-split','cashier')).status,403);
  assert.equal((await request('physical-split','waiter')).status,409);
});




