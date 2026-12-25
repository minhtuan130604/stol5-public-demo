import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {createDesk} from './desk.mjs';
import {createServer} from './server.mjs';
import {createAuth} from './auth.mjs';
import {skus} from './menu.mjs';
import {JOURNAL_KEY,createMutationJournal} from './public/mutation-journal.mjs';
import {appSource,uiContext,memorySessionStorage,memoryLocks,mockDeskFetch,mockState,mockActor,response} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const legacyKey='stol5.pendingMutation.v1',oldKey='stol5.pendingMutation';
const dish=skus[0].id,add={action:'add',dish};
const tick=()=>new Promise(r=>setImmediate(r));
const wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI not ready');};
function deferred(){let release;const promise=new Promise(r=>release=r);return {promise,release};}
const origin=()=>({storage:memorySessionStorage(),locks:memoryLocks()});
function ui(fetch,{storage=memorySessionStorage(),locks=memoryLocks(),legacy=memorySessionStorage()}={}){
 const root={innerHTML:'',querySelector:()=>null},toast={},events={},windowEvents={};
 const modal=()=>({open:false,innerHTML:'',showModal(){this.open=true;},close(){this.open=false;},querySelector:()=>({focus(){}})});
 const nodes={'#app':root,'#toast':toast,'#connection':{}};
 for(const n of ['receipt','notes','table-dialog','history-dialog','cash-dialog','variant-dialog','service-dialog','delivery-dialog','admin-dialog'])nodes['#'+n]=modal();
 let prints=0;
 const env=uiContext({document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},
 window:{print(){prints++;},addEventListener:(k,fn)=>windowEvents[k]=fn},location:{hash:'#floor'},history:{replaceState(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch},{storage,locks,legacy});
 const c=createContext(env);
 runInContext(source+'\n;globalThis.hooks={op,refresh,retryPendingMutation,reconcilePending,logout,getState:()=>state,getPending:()=>pendingMutation,ready:()=>syncReady&&journalReady,armed:()=>reconcileArmed};',c);
 return {hooks:c.hooks,root,toast,events,windowEvents,storage,legacy,prints:()=>prints};
}
const table=s=>s.tables.find(t=>t.id===5);
function sentDesk(){const d=createDesk();d.apply({action:'add',table:5,dish});d.apply({action:'send',table:5});return d;}
function payment(d){const i=table(d.snapshot()).items[0];return {action:'cash-pay',ids:[i.id],received:i.price,expectedAmount:i.price};}
function record(d,actorId=mockActor.id,args=add){
 const s=d.snapshot();return {actorId,body:JSON.stringify({table:5,...args,mutation:{protocol:1,requestId:randomUUID(),expectedVersion:s.version,expectedInstance:s.instance}},null,1)};
}
function retain(o,r){return createMutationJournal({...o,randomId:randomUUID}).withExclusive(r.actorId,s=>s.retain(r));}
function replace(o,e,r){return createMutationJournal({...o,randomId:randomUUID}).withExclusive(e.actorId,s=>{s.clear(e);return s.retain(r);});}
test('new tab/session after lost cash response recovers exact durable body and never retries automatically',async()=>{
 const d=sentDesk(),o=origin(),calls=[];let lost=true;
 const net=async(p,x)=>{if(p!=='/api/action')return mockDeskFetch(d,p,x);calls.push(x.body);assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).body,x.body);assert.equal(x.headers['X-Stol5-Actor'],mockActor.id);const r=mockDeskFetch(d,p,x);if(lost){lost=false;throw Error('lost');}return r;};
 const a=ui(net,o);await wait(a.hooks.ready);assert.equal(await a.hooks.op(payment(d)),false);await tick();
 assert.equal(a.legacy.getItem(legacyKey),null);assert.equal(d.snapshot().receipts.length,1);
 const b=ui(net,o);await wait(b.hooks.ready);assert.equal(b.legacy.getItem(legacyKey),null);assert.equal(calls.length,1);
 assert.match(b.root.innerHTML,/Проверить повторно/);assert.equal(await b.hooks.retryPendingMutation(),true);
 assert.equal(calls.length,1);assert.equal(d.snapshot().receipts.length,1);assert.equal(b.prints(),0);assert.equal(o.storage.getItem(JOURNAL_KEY),null);
});
test('two tabs contend before acknowledgement; other tab cannot dispatch, logout or clear in-flight journal',async()=>{
 const d=createDesk(),o=origin(),gate=deferred(),entered=deferred();let posts=0,logouts=0;
 const net=async(p,x)=>{if(p==='/api/logout'){logouts++;return response({ok:true});}if(p!=='/api/action')return mockDeskFetch(d,p,x);posts++;entered.release();await gate.promise;return mockDeskFetch(d,p,x);};
 const a=ui(net,o);await wait(a.hooks.ready);const b=ui(net,o);await wait(b.hooks.ready);
 const pending=a.hooks.op(add);await entered.promise;
 try{
  assert.equal(await b.hooks.op(add),false);assert.equal(posts,1);assert.match(b.root.innerHTML,/Другая вкладка/);
  await b.hooks.logout();assert.equal(logouts,0);assert.ok(o.storage.getItem(JOURNAL_KEY));
 }finally{gate.release();assert.equal(await pending,true);}
 await b.hooks.refresh();await wait(b.hooks.ready);assert.equal(table(d.snapshot()).items.length,1);assert.equal(o.storage.getItem(JOURNAL_KEY),null);
});
test('storage event refreshes other tab without dispatch; foreign actor sees only generic warning',async()=>{
 const d=createDesk(),o=origin();let identity=mockActor,posts=0;
 const net=async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x,identity);};
 const a=ui(net,o);await wait(a.hooks.ready);
 const e=await retain(o,record(d));identity={...mockActor,id:'other-user'};
 a.windowEvents.storage({key:JOURNAL_KEY});await wait(()=>a.hooks.ready()&&a.hooks.getState().actor.id===identity.id);
 assert.equal(a.hooks.getPending(),null);assert.match(a.root.innerHTML,/другого сотрудника/);assert.doesNotMatch(a.root.innerHTML,/mutation-retry/);
 assert.equal(await a.hooks.op(add),false);assert.equal(await a.hooks.retryPendingMutation(),false);assert.equal(posts,0);
 identity=mockActor;await a.hooks.refresh();assert.equal(a.hooks.getPending().entryId,e.entryId);
});
test('valid legacy entry and identical interrupted migration retain exact body before deleting legacy',async()=>{
 for(const preexisting of [false,true]){
  const d=createDesk(),o=origin(),legacy=memorySessionStorage(),r=record(d);legacy.setItem(legacyKey,JSON.stringify(r));
  const e=preexisting?await retain(o,r):null;let posts=0;
  const u=ui(async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x);},{...o,legacy});
  await wait(u.hooks.ready);const saved=JSON.parse(o.storage.getItem(JOURNAL_KEY));
  assert.equal(saved.body,r.body);assert.equal(saved.actorId,r.actorId);if(e)assert.equal(saved.entryId,e.entryId);
  assert.equal(legacy.getItem(legacyKey),null);assert.equal(posts,0);assert.match(u.root.innerHTML,/Проверить повторно/);
 }
});
test('different legacy and durable requests, invalid legacy and unknown old format are preserved and block dispatch',async()=>{
 for(const mode of ['conflict','malformed','old-key']){
  const d=createDesk(),o=origin(),legacy=memorySessionStorage();
  if(mode==='conflict'){await retain(o,record(d));legacy.setItem(legacyKey,JSON.stringify(record(d)));}
  if(mode==='malformed')legacy.setItem(legacyKey,'{');
  if(mode==='old-key')legacy.setItem(oldKey,'unknown legacy');
  const before=[o.storage.getItem(JOURNAL_KEY),legacy.getItem(legacyKey),legacy.getItem(oldKey)];let posts=0;
  const u=ui(async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x);},{...o,legacy});
  await tick();assert.match(u.root.innerHTML,/Журнал операций недоступен/);
  assert.equal(await u.hooks.op(add),false);assert.equal(await u.hooks.retryPendingMutation(),false);
  assert.equal(posts,0);assert.deepEqual([o.storage.getItem(JOURNAL_KEY),legacy.getItem(legacyKey),legacy.getItem(oldKey)],before);
 }
});
test('foreign legacy cannot be discarded by another actor; original actor can migrate it',async()=>{
 const d=createDesk(),o=origin(),legacy=memorySessionStorage(),r=record(d);legacy.setItem(legacyKey,JSON.stringify(r));
 let identity={...mockActor,id:'other-user'},posts=0;
 const u=ui(async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x,identity);},{...o,legacy});
 await wait(u.hooks.ready);assert.equal(o.storage.getItem(JOURNAL_KEY),null);assert.ok(legacy.getItem(legacyKey));assert.equal(await u.hooks.op(add),false);
 identity=mockActor;await u.hooks.refresh();assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).body,r.body);assert.equal(legacy.getItem(legacyKey),null);assert.equal(posts,0);
});
test('migration write failure or legacy remove failure retains evidence and blocks actions',async()=>{
 for(const mode of ['write','remove']){
  const d=createDesk(),o=origin(),legacy=memorySessionStorage(),r=record(d);legacy.setItem(legacyKey,JSON.stringify(r));
  const old=legacy.getItem(legacyKey);
  const storage=mode==='write'?{...o.storage,setItem(){throw Error('quota');}}:o.storage;
  const session=mode==='remove'?{...legacy,removeItem(){throw Error('denied');}}:legacy;
  let posts=0;const u=ui(async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x);},{...o,storage,legacy:session});
  await tick();assert.equal(await u.hooks.op(add),false);assert.equal(posts,0);assert.equal(legacy.getItem(legacyKey),old);
  if(mode==='remove')assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).body,r.body);else assert.equal(o.storage.getItem(JOURNAL_KEY),null);
  const next=ui((p,x)=>mockDeskFetch(d,p,x),{...o,legacy});await wait(next.hooks.ready);assert.equal(legacy.getItem(legacyKey),null);assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).body,r.body);
 }
});
test('cached retry cannot dispatch a replacement record; stale confirmation cannot clear it',async()=>{
 const d=createDesk(),o=origin();let posts=0;
 const net=async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x);};
 const e=await retain(o,record(d));const u=ui(net,o);await wait(u.hooks.ready);
 await u.hooks.reconcilePending();assert.equal(u.hooks.armed().entryId,e.entryId);
 const next=await replace(o,e,record(d));
 await u.hooks.reconcilePending();assert.equal(u.hooks.armed(),false);assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).entryId,next.entryId);
 const newer=await replace(o,next,record(d));assert.equal(await u.hooks.retryPendingMutation(),false);assert.equal(posts,0);
 await wait(u.hooks.ready);assert.equal(JSON.parse(o.storage.getItem(JOURNAL_KEY)).entryId,newer.entryId);
 await u.hooks.reconcilePending();await u.hooks.reconcilePending();assert.equal(o.storage.getItem(JOURNAL_KEY),null);assert.equal(posts,0);
});
test('manual reconciliation refuses changed server actor or revision, preserves request',async()=>{
 for(const mode of ['actor','revision']){
  const d=createDesk(),o=origin();let identity=mockActor,posts=0;
  await retain(o,record(d));
  const u=ui(async(p,x)=>{if(p==='/api/action')posts++;return mockDeskFetch(d,p,x,identity);},o);
  await wait(u.hooks.ready);await u.hooks.reconcilePending();
  if(mode==='actor')identity={...mockActor,id:'other-user'};else d.apply({action:'add',table:6,dish});
  await u.hooks.reconcilePending();assert.ok(o.storage.getItem(JOURNAL_KEY));assert.equal(posts,0);assert.equal(u.hooks.armed(),false);
 }
});
test('no Web Locks or missing actor-binding capability blocks business requests',async()=>{
 for(const mode of ['locks','capability']){
  const d=createDesk(),o=origin();let posts=0;
  const u=ui(async(p,x)=>{if(p==='/api/action')posts++;if(mode==='capability'){const s=mockState(d);delete s.mutationActorBinding;return response(s);}return mockDeskFetch(d,p,x);},{...o,locks:mode==='locks'?null:o.locks});
  await tick();assert.equal(await u.hooks.op(add),false);assert.equal(posts,0);assert.equal(o.storage.getItem(JOURNAL_KEY),null);
 }
});
test('actual HTTP static module, actor capability and changed-cookie identity fence before first commit',async()=>{
 const d=createDesk(),server=createServer(d,{auth:createAuth()});const o=origin();
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base='http://127.0.0.1:'+server.address().port;let cookie='',swap=false;
  async function req(p,x={}){
   const r=await fetch(base+p,{...x,headers:{...x.headers,cookie}});const next=r.headers.get('set-cookie');if(next)cookie=next.split(';')[0];return r;
  }
  const login=(name,password)=>req('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:name,password})});
  const pw='synthetic-pass-1',pw2='synthetic-pass-2';
  assert.equal((await req('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:'qaowner',name:'QA',password:pw})})).status,200);
  assert.equal((await req('/api/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'add',role:'waiter',login:'qawaiter',name:'Waiter',password:pw2})})).status,200);
  const asset=await req('/mutation-journal.mjs');assert.equal(asset.status,200);assert.match(asset.headers.get('content-type'),/javascript/);assert.match(await asset.text(),/createMutationJournal/);
  const net=async(p,x)=>{if(p==='/api/action'&&swap){swap=false;assert.equal((await login('qawaiter',pw2)).status,200);}return req(p,x);};
  const u=ui(net,o);await wait(u.hooks.ready);const actor=u.hooks.getState().actor.id;assert.equal(u.hooks.getState().mutationActorBinding,1);
  swap=true;assert.equal(await u.hooks.op(add),false);assert.equal(table(d.snapshot()).items.length,0);
  const pending=JSON.parse(o.storage.getItem(JOURNAL_KEY));assert.equal(pending.actorId,actor);assert.doesNotMatch(JSON.stringify(pending),/synthetic-pass|stol5_session/);
  await wait(()=>u.hooks.ready()&&u.hooks.getState().actor.id!==actor);assert.equal(u.hooks.getPending(),null);
  assert.equal(await u.hooks.retryPendingMutation(),false);
  assert.equal((await login('qaowner',pw)).status,200);await u.hooks.refresh();assert.equal(await u.hooks.retryPendingMutation(),false);
  assert.equal(table(d.snapshot()).items.length,0);assert.ok(o.storage.getItem(JOURNAL_KEY));assert.equal(u.prints(),0);
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));}
});

test('M2-D2: wrong applied revision cannot clear a durable journal, even with authoritative state',async()=>{
 const d=createDesk(),o=origin(),r=record(d);await retain(o,r);d.applyMutation(JSON.parse(r.body),mockActor);
 let queries=0,posts=0;
 const u=ui(async(p,x)=>{
  if(p==='/api/action')posts++;
  if(p==='/api/mutation-status'){
   queries++;const real=await mockDeskFetch(d,p,x).json();
   return response({...real,appliedVersion:0});
  }
  return mockDeskFetch(d,p,x);
 },o);
 await wait(u.hooks.ready);
 const saved=o.storage.getItem(JOURNAL_KEY);
 assert.equal(await u.hooks.retryPendingMutation(),false);
 assert.equal(o.storage.getItem(JOURNAL_KEY),saved);assert.equal(queries,1);assert.equal(posts,0);
 assert.equal(u.prints(),0);
});
test('M2-D2: stale same-instance status and refresh cannot roll back cached revision or clear journal',async()=>{
 const d=createDesk(),o=origin(),r=record(d);await retain(o,r);d.applyMutation(JSON.parse(r.body),mockActor);
 const older=mockState(d);d.apply({action:'add',table:6,dish});
 let stale=false,posts=0;
 const u=ui(async(p,x)=>{
  if(p==='/api/action')posts++;
  if(stale&&p==='/api/state')return response(older);
  if(p==='/api/mutation-status')return response({status:'APPLIED',requestId:JSON.parse(r.body).mutation.requestId,appliedVersion:older.version,revision:older.version,instance:older.instance});
  return mockDeskFetch(d,p,x);
 },o);
 await wait(u.hooks.ready);const version=u.hooks.getState().version,saved=o.storage.getItem(JOURNAL_KEY);stale=true;
 assert.equal(await u.hooks.retryPendingMutation(),false);assert.equal(o.storage.getItem(JOURNAL_KEY),saved);
 assert.equal(u.hooks.getState().version,version);assert.equal(posts,0);assert.equal(u.prints(),0);
});
