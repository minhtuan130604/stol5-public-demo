import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { createDesk } from './desk.mjs';
import { createServer } from './server.mjs';
import { createAuth } from './auth.mjs';
import { skus } from './menu.mjs';
import { appSource,uiContext,mockDeskFetch,mockState,memorySessionStorage,mockActor,response } from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const key='stol5.pendingMutation.durable.v1';
const dish=skus[0].id;
const table=s=>s.tables.find(t=>t.id===5);
const tick=()=>new Promise(r=>setImmediate(r));
const wait=async cond=>{for(let i=0;i<100;i++){if(cond())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not reach expected state');};
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function ui(fetch,{storage=memorySessionStorage(),hash='#floor'}={}){
 const root={innerHTML:'',querySelector:()=>null},toast={},connection={},events={};
 const modal=()=>({open:false,innerHTML:'',showModal(){this.open=true;},close(){this.open=false;},querySelector:()=>({focus(){}})});
 const nodes={'#app':root,'#toast':toast,'#connection':connection};
 for(const n of ['receipt','notes','table-dialog','history-dialog','cash-dialog','variant-dialog','service-dialog','delivery-dialog','admin-dialog'])nodes['#'+n]=modal();
 let prints=0;
 const env=uiContext({document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},window:{print(){prints++;}},location:{hash},history:{replaceState(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch},{storage});
 const c=createContext(env);
 runInContext(source+'\n;globalThis.testHooks={op,refresh,retryPendingMutation,reconcilePending,openDialog,staleDialog,logout,getState:()=>state,getPending:()=>pendingMutation,ready:()=>syncReady};',c);
 return {hooks:c.testHooks,root,toast,nodes,events,storage,prints:()=>prints};
}
const add={action:'add',dish};
function sentDesk(){const d=createDesk();d.apply({action:'add',table:5,dish});d.apply({action:'send',table:5});return d;}
function payment(d){const i=table(d.snapshot()).items[0];return {action:'cash-pay',ids:[i.id],received:i.price,expectedAmount:i.price};}
test('upgraded client sends strict protocol, saves before dispatch, double clicks do not duplicate',async()=>{
 const d=createDesk(),storage=memorySessionStorage(),gate=deferred(),calls=[];
 const u=ui(async(p,o)=>{
  if(p==='/api/action'){
   calls.push(o.body);assert.equal(JSON.parse(storage.getItem(key)).body,o.body);
   await gate.promise;
  }
  return mockDeskFetch(d,p,o);
 },{storage});
 await tick();const first=u.hooks.op(add),second=u.hooks.op(add);assert.equal(await second,false);
 assert.equal(calls.length,1);const req=JSON.parse(calls[0]);assert.match(req.mutation.requestId,/^[a-f0-9-]{36}$/);assert.equal(req.mutation.expectedVersion,0);assert.equal(req.mutation.protocol,1);
 gate.resolve();assert.equal(await first,true);assert.equal(table(d.snapshot()).items.length,1);assert.equal(storage.getItem(key),null);
});
test('unsupported capability or unavailable recovery storage prevents POST',async()=>{
 const d=createDesk();let posts=0;
 const u=ui(async(p,o)=>{if(o?.method==='POST')posts++;const s=mockState(d);delete s.mutationProtocol;return response(s);});
 await tick();assert.equal(await u.hooks.op(add),false);assert.equal(posts,0);assert.match(u.root.innerHTML,/не поддерживает безопасные операции/);
 const broken=ui(async(p,o)=>{if(o?.method==='POST')posts++;return mockDeskFetch(d,p,o);},{storage:{getItem(){return null;},setItem(){throw Error('quota');},removeItem(){}}});
 await tick();assert.equal(await broken.hooks.op(add),false);assert.equal(posts,0);assert.match(broken.root.innerHTML,/Журнал операций недоступен/);
});
test('malformed success ack or generic HTTP error preserves request rather than guessing',async()=>{
 for(const mode of ['wrong-id','wrong-version','generic-409','5xx','bad-json','timeout']){
  const d=createDesk(),st=memorySessionStorage();
  const u=ui(async(p,o)=>{
   if(p!=='/api/action')return mockDeskFetch(d,p,o);
   const r=mockDeskFetch(d,p,o),s=await r.json();
   if(mode==='wrong-id')s.mutationAck.requestId='wrong';
   if(mode==='wrong-version')s.mutationAck.appliedVersion++;
   if(mode==='generic-409')return response({error:'unknown after commit'},409);
   if(mode==='5xx')return response({error:'unknown'},500);
   if(mode==='bad-json')return {ok:true,status:200,json:async()=>{throw SyntaxError();}};
   if(mode==='timeout')throw new DOMException('timeout','TimeoutError');
   return response(s);
  },{storage:st});
  await tick();assert.equal(await u.hooks.op(add),false);await tick();
  assert.ok(st.getItem(key),mode);assert.equal(table(d.snapshot()).items.length,1,mode);assert.match(u.root.innerHTML,/Результат операции не подтверждён/);
  assert.equal(await u.hooks.op(add),false);assert.equal(table(d.snapshot()).items.length,1);
 }
});
test('lost payment acknowledgement survives reload, manually retries identical body, no second receipt',async()=>{
 const d=sentDesk(),storage=memorySessionStorage(),calls=[];let lost=true;
 const network=async(p,o)=>{
  if(p==='/api/action'){calls.push(o.body);const r=mockDeskFetch(d,p,o);if(lost){lost=false;throw TypeError('lost response');}return r;}
  return mockDeskFetch(d,p,o);
 };
 const u=ui(network,{storage});await tick();assert.equal(await u.hooks.op(payment(d)),false);await tick();
 assert.equal(d.snapshot().receipts.length,1);
 const resumed=ui(network,{storage});await tick();assert.match(resumed.root.innerHTML,/Проверить повторно/);
 assert.equal(await resumed.hooks.retryPendingMutation(),true);assert.equal(calls.length,2);assert.equal(calls[0],calls[1]);assert.equal(d.snapshot().receipts.length,1);assert.equal(storage.getItem(key),null);assert.equal(resumed.prints(),0);
});
test('replayed kitchen action does not print, normal first send still prints',async()=>{
 const d=createDesk();d.apply({action:'add',table:5,dish});
 let drop=true;const u=ui(async(p,o)=>{const r=mockDeskFetch(d,p,o);if(p==='/api/action'&&drop){drop=false;throw Error('lost');}return r;});
 await tick();assert.equal(await u.hooks.op({action:'send'}),false);await wait(u.hooks.ready);
 assert.equal(await u.hooks.retryPendingMutation(),true);assert.equal(u.prints(),0);assert.equal(d.snapshot().tickets.length,1);
 assert.equal(await u.hooks.op(add),true);assert.equal(await u.hooks.op({action:'send'}),true);assert.equal(u.prints(),1);
});
test('polling single flight and mutation fence prevent old state from overwriting latest',async()=>{
 const d=createDesk(),hold=deferred();let deferredPoll=false,gets=0;
 const u=ui(async(p,o)=>{
  if(p==='/api/state'){gets++;if(deferredPoll){deferredPoll=false;const old=mockState(d);await hold.promise;return response(old);}}
  return mockDeskFetch(d,p,o);
 });
 await tick();deferredPoll=true;
 const old=u.hooks.refresh(),overlap=u.hooks.refresh();await overlap;assert.equal(gets,2);
 assert.equal(await u.hooks.op(add),true);const v=u.hooks.getState().version;
 hold.resolve();await old;assert.equal(u.hooks.getState().version,v);assert.equal(table(u.hooks.getState()).items.length,1);
});
test('stale conflict refreshes authoritative state and closes old financial dialog',async()=>{
 const d=sentDesk(),u=ui(async(p,o)=>mockDeskFetch(d,p,o));await tick();
 u.hooks.openDialog(u.nodes['#cash-dialog']);assert.equal(u.nodes['#cash-dialog'].open,true);
 d.apply({action:'add',table:6,dish});
 assert.equal(await u.hooks.op(payment(d)),false);await wait(u.hooks.ready);
 assert.equal(d.snapshot().receipts.length,0);assert.equal(u.nodes['#cash-dialog'].open,false);assert.equal(u.storage.getItem(key),null);
 assert.equal(u.hooks.getState().version,d.snapshot().version);
});
test('remote revision invalidates opened dialog and ignores older same-instance state',async()=>{
 const d=sentDesk();let old;
 const u=ui(async(p,o)=>old&&p==='/api/state'?response(old):mockDeskFetch(d,p,o));await tick();
 const popup=u.nodes['#cash-dialog'];u.hooks.openDialog(popup);
 const fakeForm={closest:()=>popup};assert.equal(u.hooks.staleDialog(fakeForm),false);
 const before=mockState(d);d.apply({action:'add',table:6,dish});await u.hooks.refresh();
 assert.equal(popup.open,false);assert.equal(u.hooks.staleDialog(fakeForm),true);
 old=before;await u.hooks.refresh();assert.equal(u.hooks.getState().version,d.snapshot().version);
});
test('different actor cannot view details or replay saved operation; original actor can recover',async()=>{
 const d=sentDesk(),storage=memorySessionStorage();let actor=mockActor,posts=0,drop=true;
 const net=async(p,o)=>{if(p==='/api/action'){posts++;const r=mockDeskFetch(d,p,o,actor);if(drop){drop=false;throw Error('lost');}return r;}return mockDeskFetch(d,p,o,actor);};
 const u=ui(net,{storage});await tick();await u.hooks.op(payment(d));await tick();
 actor={...mockActor,id:'other-user',name:'Other'};await u.hooks.refresh();
 assert.match(u.root.innerHTML,/другого сотрудника/);assert.doesNotMatch(u.root.innerHTML,/mutation-retry/);
 assert.equal(await u.hooks.retryPendingMutation(),false);assert.equal(await u.hooks.op(add),false);assert.equal(posts,1);
 actor=mockActor;await u.hooks.refresh();assert.equal(await u.hooks.retryPendingMutation(),true);assert.equal(posts,2);
});
test('restart replay succeeds; missing acknowledgement after older restore stays blocked until explicit reconciliation',async()=>{
 let d=sentDesk();const backup=d.snapshot(),storage=memorySessionStorage();let drop=true;
 const net=async(p,o)=>{const r=mockDeskFetch(d,p,o);if(p==='/api/action'&&drop){drop=false;throw Error('lost');}return r;};
 const u=ui(net,{storage});await tick();await u.hooks.op(payment(d));await tick();
 d=createDesk({initial:d.snapshot()});await u.hooks.refresh();assert.equal(await u.hooks.retryPendingMutation(),true);assert.equal(d.snapshot().receipts.length,1);
 d=sentDesk();await u.hooks.refresh();drop=true;await u.hooks.op(payment(d));await tick();
 d=createDesk({initial:backup});await u.hooks.refresh();assert.equal(await u.hooks.retryPendingMutation(),false);await wait(u.hooks.ready);
 assert.ok(storage.getItem(key));assert.equal(await u.hooks.op(add),false);assert.equal(d.snapshot().receipts.length,0);
 await u.hooks.reconcilePending();assert.ok(storage.getItem(key));await u.hooks.reconcilePending();assert.equal(storage.getItem(key),null);assert.equal(d.snapshot().receipts.length,0);
});
test('real HTTP frontend gateway authenticates, role capability available, lost response replays without new payment',async()=>{
 const d=createDesk(),server=createServer(d,{auth:createAuth()});
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base='http://127.0.0.1:'+server.address().port;
  let cookie='',drop=false,posts=[];
  const request=async(p,o={})=>{
   const r=await fetch(base+p,{...o,headers:{...o.headers,cookie}});const next=r.headers.get('set-cookie');if(next)cookie=next.split(';')[0];
   if(p==='/api/action'){posts.push(o.body);if(drop){drop=false;await r.text();throw TypeError('lost after server response');}}
   return r;
  };
  await request('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'qaowner',name:'QA',password:'synthetic-pass-1'})});
  const u=ui(request);await wait(u.hooks.ready);
  assert.equal(await u.hooks.op(add),true);assert.equal(await u.hooks.op({action:'send'}),true);
  drop=true;assert.equal(await u.hooks.op(payment(d)),false);await wait(u.hooks.ready);
  assert.equal(await u.hooks.retryPendingMutation(),true);assert.equal(posts.at(-2),posts.at(-1));assert.equal(d.snapshot().receipts.length,1);
  await request('/api/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'add',role:'waiter',login:'qawaiter',name:'QA Waiter',password:'synthetic-pass-2'})});
  await request('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'qawaiter',password:'synthetic-pass-2'})});
  await u.hooks.refresh();assert.equal(u.hooks.getState().actor.role,'waiter');assert.equal(u.hooks.getState().mutationProtocol,1);assert.equal(await u.hooks.op(add),true);
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));}
});
