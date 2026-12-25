import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createMutationJournal,JOURNAL_KEY,JOURNAL_LOCK,JournalError} from './public/mutation-journal.mjs';
import {parseMutation} from './mutation.mjs';

const actor='synthetic-owner',other='synthetic-cashier';
const makeRecord=(actorId=actor,extra={})=>({actorId,body:JSON.stringify({action:'cash-pay',table:5,ids:['p1'],received:65000,expectedAmount:65000,...extra,mutation:{protocol:1,requestId:randomUUID(),expectedVersion:7,expectedInstance:'qa-instance'}},null,1)});
function fixture(){
 const map=new Map();const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};
 let locked=false,calls=0;
 const locks={async request(name,opts,fn){
  assert.equal(name,JOURNAL_LOCK);assert.deepEqual(opts,{mode:'exclusive',ifAvailable:true});calls++;
  if(locked)return fn(null);
  locked=true;try{return await fn({name,mode:'exclusive'});}finally{locked=false;}
 }};
 const journal=(opts={})=>createMutationJournal({storage,locks,randomId:randomUUID,...opts});
 return {storage,locks,journal,map,calls:()=>calls};
}
const rejects=(p,code)=>assert.rejects(p,e=>e instanceof JournalError&&e.code===code);
const throws=(f,code)=>assert.throws(f,e=>e instanceof JournalError&&e.code===code);

test('durable storage preserves exact M2-C2 body before caller can dispatch; new context recovers',async()=>{
 const f=fixture(),original=makeRecord();let entry;
 await f.journal().withExclusive(actor,async scope=>{
  assert.deepEqual(scope.inspect(),{status:'empty'});
  entry=scope.retain(original);
  assert.equal(JSON.parse(f.storage.getItem(JOURNAL_KEY)).body,original.body);
  assert.equal(parseMutation(JSON.parse(entry.body)).requestId,JSON.parse(original.body).mutation.requestId);
  assert.equal(scope.inspect().entry.body,original.body);
 });
 await f.journal().withExclusive(actor,scope=>{
  assert.deepEqual(scope.inspect(),{status:'owned',entry});
  assert.equal(scope.clear(entry),true);assert.deepEqual(scope.inspect(),{status:'empty'});
 });
 assert.equal(f.storage.getItem(JOURNAL_KEY),null);
});
test('independent tabs cannot mutate or clear while another scope holds the lock',async()=>{
 const f=fixture(),a=f.journal(),b=f.journal();let release,ready;
 const hold=new Promise(r=>release=r),entered=new Promise(r=>ready=r);
 let entry;
 const active=a.withExclusive(actor,async scope=>{entry=scope.retain(makeRecord());ready();await hold;});
 try{
  await entered;
  await rejects(b.withExclusive(actor,scope=>scope.inspect()),'JOURNAL_BUSY');
  await rejects(b.withExclusive(other,scope=>scope.retain(makeRecord(other))),'JOURNAL_BUSY');
  assert.equal(JSON.parse(f.storage.getItem(JOURNAL_KEY)).entryId,entry.entryId);
 }finally{release();await active;}
 await b.withExclusive(actor,scope=>{
  assert.deepEqual(scope.inspect(),{status:'owned',entry});
  throws(()=>scope.retain(makeRecord()),'JOURNAL_OCCUPIED');
  assert.equal(scope.clear(entry),true);
 });
});
test('at most one pending record; same actor and same exact request cannot overwrite it',async()=>{
 const f=fixture(),r=makeRecord(),a=f.journal(),b=f.journal();
 const e=await a.withExclusive(actor,s=>s.retain(r)),before=f.storage.getItem(JOURNAL_KEY);
 await rejects(b.withExclusive(actor,s=>s.retain(r)),'JOURNAL_OCCUPIED');
 await rejects(b.withExclusive(actor,s=>s.retain(makeRecord())),'JOURNAL_OCCUPIED');
 assert.equal(f.storage.getItem(JOURNAL_KEY),before);
 await a.withExclusive(actor,s=>assert.deepEqual(s.inspect().entry,e));
});
test('stale comparison cannot clear a newer record, including same-body re-creation',async()=>{
 const f=fixture(),r=makeRecord(),a=f.journal();
 const old=await a.withExclusive(actor,s=>s.retain(r));
 const next=await a.withExclusive(actor,s=>{s.clear(old);return s.retain(r);});
 assert.notEqual(old.entryId,next.entryId);
 await rejects(a.withExclusive(actor,s=>s.clear(old)),'JOURNAL_CHANGED');
 await rejects(a.withExclusive(actor,s=>s.clear({...next,body:makeRecord().body})),'JOURNAL_CHANGED');
 assert.deepEqual(await a.withExclusive(actor,s=>s.inspect()),{status:'owned',entry:next});
});
test('foreign actor receives no payload, identifier or actor details and cannot clear or overwrite',async()=>{
 const f=fixture(),a=f.journal(),entry=await a.withExclusive(actor,s=>s.retain(makeRecord()));
 const foreign=await f.journal().withExclusive(other,s=>s.inspect());
 assert.deepEqual(foreign,{status:'foreign'});
 await rejects(a.withExclusive(other,s=>s.clear(entry)),'JOURNAL_ACTOR');
 await rejects(a.withExclusive(other,s=>s.retain(makeRecord(other))),'JOURNAL_OCCUPIED');
 await rejects(a.withExclusive(actor,s=>s.retain(makeRecord(other))),'JOURNAL_ACTOR');
 assert.deepEqual(await a.withExclusive(actor,s=>s.inspect()),{status:'owned',entry});
});
test('invalid input, credential fields and account payloads never write',async()=>{
 const f=fixture(),j=f.journal();
 for(const r of [
  {...makeRecord(),password:'fake'},
  {...makeRecord(),body:'{'},
  makeRecord(actor,{action:'login'}),
  makeRecord(actor,{accessToken:'fake'}),
  makeRecord(actor,{nested:[{session_token:'fake'}]}),
  makeRecord(actor,{headers:{Authorization:'fake'}}),
  {...makeRecord(),body:JSON.stringify({action:'add',mutation:{protocol:1,requestId:'bad',expectedVersion:7,expectedInstance:'qa'}})},
  {...makeRecord(),body:JSON.stringify({action:'add',mutation:{protocol:1,requestId:randomUUID(),expectedVersion:-1,expectedInstance:'qa'}})},
  {...makeRecord(),body:JSON.stringify({action:'add',mutation:{protocol:1,requestId:randomUUID(),expectedVersion:7,expectedInstance:'qa',extra:true}})}
 ]){await rejects(j.withExclusive(actor,s=>s.retain(r)),'JOURNAL_INVALID');assert.equal(f.storage.getItem(JOURNAL_KEY),null);}
});
test('corrupt persisted data remains untouched and blocks inspect, retain and clear',async()=>{
 const f=fixture(),j=f.journal(),old=await j.withExclusive(actor,s=>s.retain(makeRecord()));
 for(const raw of ['{','null','[]',JSON.stringify({...old,entryId:'bad'}),JSON.stringify({...old,body:'invalid'}),JSON.stringify({...old,extra:true})]){
  f.storage.setItem(JOURNAL_KEY,raw);
  await rejects(j.withExclusive(actor,s=>s.inspect()),'JOURNAL_INVALID');
  await rejects(j.withExclusive(actor,s=>s.retain(makeRecord())),'JOURNAL_INVALID');
  await rejects(j.withExclusive(actor,s=>s.clear(old)),'JOURNAL_INVALID');
  assert.equal(f.storage.getItem(JOURNAL_KEY),raw);
 }
});
test('missing or rejected locks do not touch storage or execute the caller',async()=>{
 const f=fixture();let calls=0;
 const storage={getItem(){calls++;return null;},setItem(){calls++;},removeItem(){calls++;}};
 for(const locks of [null,{}, {request(){throw Error('denied');}}, {async request(){throw Error('denied');}}, {async request(){return undefined;}}, {async request(name,opts,cb){return cb({name,mode:'shared'});}}]){
  await rejects(f.journal({storage,locks}).withExclusive(actor,()=>{calls++;}),'JOURNAL_UNAVAILABLE');
 }
 assert.equal(calls,0);
});
test('unavailable storage and read exceptions block callers from dispatching',async()=>{
 const f=fixture();let dispatched=0;
 await rejects(f.journal({storage:null}).withExclusive(actor,()=>{dispatched++;}),'JOURNAL_STORAGE');
 const j=f.journal({storage:{...f.storage,getItem(){throw Error('denied');}}});
 await rejects(j.withExclusive(actor,s=>{s.retain(makeRecord());dispatched++;}),'JOURNAL_STORAGE');
 assert.equal(dispatched,0);
});
test('failed write or silent write failure prevents dispatch; partial writes are retained',async()=>{
 const f=fixture();let dispatched=0;
 for(const setItem of [()=>{throw Error('quota');},()=>{},(k,v)=>{f.storage.setItem(k,v);throw Error('partial');}]){
  f.storage.removeItem(JOURNAL_KEY);
  await rejects(f.journal({storage:{...f.storage,setItem}}).withExclusive(actor,s=>{s.retain(makeRecord());dispatched++;}),'JOURNAL_STORAGE');
 }
 assert.equal(dispatched,0);
 assert.equal(JSON.parse(f.storage.getItem(JOURNAL_KEY)).actorId,actor);
});
test('clear failure leaves unresolved record and poisoned scope cannot perform other writes',async()=>{
 const f=fixture(),r=await f.journal().withExclusive(actor,s=>s.retain(makeRecord()));
 for(const removeItem of [()=>{throw Error('denied');},()=>{}]){
  await f.journal({storage:{...f.storage,removeItem}}).withExclusive(actor,s=>{
   throws(()=>s.clear(r),'JOURNAL_STORAGE');
   throws(()=>s.retain(makeRecord()),'JOURNAL_STORAGE');
  });
  assert.deepEqual(await f.journal().withExclusive(actor,s=>s.inspect()),{status:'owned',entry:r});
 }
});
test('work throwing after dispatch leaves record for manual recovery and releases coordination',async()=>{
 const f=fixture();const r=makeRecord();let sent=0,escaped;
 await assert.rejects(f.journal().withExclusive(actor,s=>{escaped=s;s.retain(r);sent++;throw Error('ambiguous transport');}),/ambiguous transport/);
 throws(()=>escaped.inspect(),'JOURNAL_SCOPE');
 throws(()=>escaped.clear({}),'JOURNAL_SCOPE');
 await f.journal().withExclusive(actor,s=>assert.equal(s.inspect().entry.body,r.body));
 assert.equal(sent,1);
});
test('invalid actor and unavailable secure ID generator do not write',async()=>{
 const f=fixture();await rejects(f.journal().withExclusive('',()=>assert.fail()),'JOURNAL_INVALID');
 await rejects(f.journal({randomId:()=>{throw Error('missing');}}).withExclusive(actor,s=>s.retain(makeRecord())),'JOURNAL_UNAVAILABLE');
 assert.equal(f.storage.getItem(JOURNAL_KEY),null);
});
