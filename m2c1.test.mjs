import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createDesk } from './desk.mjs';
import { createServer } from './server.mjs';
import { createAuth } from './auth.mjs';
import { createSqliteStorage } from './storage.mjs';
import { backupSqlite, restoreBackup } from './recovery.mjs';
import { skus } from './menu.mjs';

const owner={login:'idemowner',name:'Idem Owner',password:'synthetic-pass-1'};
const staff={login:'idemstaff',name:'Idem Staff',password:'synthetic-pass-2',role:'cashier',refund:true};
const table=(s,id=5)=>s.tables.find(t=>t.id===id);
const envelope=(s,action,extra={},requestId=randomUUID())=>({action,table:5,...extra,mutation:{protocol:1,requestId,expectedVersion:s.version,expectedInstance:s.instance}});
const hasLedger=s=>Object.hasOwn(s,'_mutationLedger');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function client(base){
 let cookie='';
 return async(path,body,status=200)=>{
  const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',cookie},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(3000)});
  const data=await response.json();if(status!==null)assert.equal(response.status,status,path+': '+JSON.stringify(data.error??''));
  const next=response.headers.get('set-cookie');if(next)cookie=next.split(';')[0];
  return {status:response.status,data};
 };
}
async function memoryServer(desk,fn){
 const server=createServer(desk,{auth:createAuth()});
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base='http://127.0.0.1:'+server.address().port,req=client(base);
  await req('/api/setup',owner);await fn(req,base);
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));}
}
const state=async req=>(await req('/api/state')).data;
const act=async(req,payload,status=200)=>(await req('/api/action',payload,status)).data;
test('new mutation is atomic, canonical duplicate replays, changed payload/actor conflicts, ledger hidden',async()=>{
 const desk=createDesk();
 await memoryServer(desk,async(req,base)=>{
  const s=await state(req),p=envelope(s,'add',{dish:skus[0].id});
  const first=await act(req,p);assert.equal(first.version,s.version+1);assert.equal(first.mutationAck.replayed,false);
  const reordered={mutation:{expectedVersion:p.mutation.expectedVersion,requestId:p.mutation.requestId,expectedInstance:p.mutation.expectedInstance,protocol:1},dish:p.dish,table:5,action:'add'};
  const replay=await act(req,reordered);assert.equal(replay.mutationAck.replayed,true);assert.equal(replay.mutationAck.appliedVersion,first.version);assert.equal(replay.version,first.version);assert.equal(table(replay).items.length,1);
  assert.equal((await act(req,{...p,dish:skus[1].id},409)).code,'REQUEST_ID_CONFLICT');
  await req('/api/users',{action:'add',...staff});const second=client(base);await second('/api/login',staff);
  assert.equal((await act(second,p,409)).code,'REQUEST_ID_CONFLICT');
  assert.equal((await act(client(base),p,401)).code,undefined);
  assert.equal(hasLedger(first),false);assert.equal(hasLedger(replay),false);assert.equal(hasLedger(await state(req)),false);
  assert.equal(hasLedger(desk.snapshot()),true);assert.equal(desk.snapshot()._mutationLedger.length,1);
 });
});
test('stale version and instance conflicts reject without mutation; malformed envelopes fail closed; legacy works',async()=>{
 const desk=createDesk();
 await memoryServer(desk,async req=>{
  const s=await state(req),p=envelope(s,'add',{dish:skus[0].id});
  assert.equal((await act(req,{...p,mutation:{...p.mutation,expectedInstance:'stale-instance'}},409)).code,'STALE_STATE');
  for(const mutation of [null,{},[],{...p.mutation,requestId:'bad'},{...p.mutation,expectedVersion:-1},{...p.mutation,extra:1}]){
   assert.equal((await act(req,{...p,mutation},400)).code,'INVALID_MUTATION');
  }
  assert.equal((await act(req,{action:'add',table:5,dish:skus[0].id,requestId:randomUUID()},400)).code,'INVALID_MUTATION');
  const legacy=await act(req,{action:'add',table:5,dish:skus[0].id});assert.equal(legacy.version,s.version+1);
  const stale=await act(req,p,409);assert.equal(stale.code,'STALE_STATE');assert.equal(stale.version,legacy.version);assert.equal(stale.instance,legacy.instance);
  assert.equal(table(await state(req)).items.length,1);
 });
});
test('parallel conflicting requests only one succeeds; identical simultaneous requests replay',async()=>{
 const desk=createDesk();
 await memoryServer(desk,async(req,base)=>{
  const req2=client(base);await req2('/api/login',owner);
  const before=await state(req),a=envelope(before,'add',{dish:skus[0].id}),b=envelope(before,'add',{dish:skus[1].id});
  const results=await Promise.all([req('/api/action',a,null),req2('/api/action',b,null)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(results.find(r=>r.status===409).data.code,'STALE_STATE');
  const after=await state(req);assert.equal(table(after).items.length,1);
  const c=envelope(after,'add',{dish:skus[0].id});
  const dup=await Promise.all([act(req,c),act(req2,c)]);
  assert.deepEqual(dup.map(r=>r.mutationAck.replayed).sort(),[false,true]);assert.equal(table(await state(req)).items.length,2);
 });
});
test('duplicate kitchen, discounted payment and refund each execute exactly once; current permissions apply to replay',async()=>{
 const desk=createDesk();
 await memoryServer(desk,async(req,base)=>{
  const waiter=client(base);const user=(await req('/api/users',{action:'add',...staff})).data.users.find(u=>u.login===staff.login);await waiter('/api/login',staff);
  const added=await act(req,envelope(await state(req),'add',{dish:skus[0].id}));
  const send=envelope(added,'send');await act(req,send);await act(req,send);
  let s=await state(req),t=table(s);assert.equal(s.tickets.length,1);
  const discount=envelope(s,'discount-apply',{orderId:t.orderId,expectedVersion:s.version,scope:'all',ids:t.items.map(i=>i.id),percent:15,preset:'student',reason:'QA'});
  s=await act(req,discount);await act(req,discount);t=table(s);
  const paid=envelope(s,'cash-pay',{ids:[t.items[0].id],received:t.items[0].price,expectedAmount:t.items[0].price});
  s=await act(req,paid);const receipt=s.receipts[0];await act(req,paid);
  assert.equal(s.receipts.length,1);assert.equal(s.shifts[0].entries.filter(e=>e.type==='payment').length,1);
  const order=s.orders[0],refund=envelope(s,'refund',{id:order.id,ids:[order.lines[0].id],reason:'QA'});
  s=await act(waiter,refund);await act(waiter,refund);assert.equal(s.orders[0].refunds.length,1);assert.equal(s.shifts[0].entries.filter(e=>e.type==='refund').length,1);assert.equal(s.receipts[0].amount,receipt.amount);
  await req('/api/users',{action:'update',id:user.id,active:true,refund:false});
  await waiter('/api/login',staff);await act(waiter,refund,403);
  const final=await state(req);assert.equal(final.orders[0].refunds.length,1);assert.equal(final.version,s.version);
 });
});
test('failed persistence rolls back both mutation and ledger; capacity fails closed without evicting old IDs',async()=>{
 let fail=true;const desk=createDesk({mutationLimit:1,persist(){if(fail)throw Error('synthetic disk failure');}});
 await memoryServer(desk,async req=>{
  const before=await state(req),p=envelope(before,'add',{dish:skus[0].id});
  await act(req,p,409);assert.deepEqual(await state(req),before);assert.equal(hasLedger(desk.snapshot()),false);
  fail=false;const after=await act(req,p);
  const next=envelope(after,'add',{dish:skus[1].id});assert.equal((await act(req,next,503)).code,'MUTATION_LEDGER_FULL');
  assert.equal((await act(req,p)).mutationAck.replayed,true);assert.equal(table(await state(req)).items.length,1);
 });
});
function launch(env){
 const clean={...process.env};for(const k of Object.keys(clean))if(['HOST','PORT','STOL5_DATA','STOL5_USERS','STOL5_STORAGE','STOL5_SQLITE_PATH'].includes(k.toUpperCase()))delete clean[k];
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...clean,HOST:'127.0.0.1',PORT:'0',...env},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
 const exited=new Promise(resolve=>{child.once('error',error=>resolve({error}));child.once('close',(code,signal)=>resolve({code,signal}));});
 const wait=async ms=>{let timer;try{return await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Child timeout: '+output)),ms);})]);}finally{clearTimeout(timer);}};
 return {async ready(){for(let i=0;i<100;i++){if(child.exitCode!==null||child.signalCode!==null)throw Error(output);const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(match){const base='http://127.0.0.1:'+match[1];try{if((await fetch(base+'/api/version',{signal:AbortSignal.timeout(300)})).ok)return base;}catch{}}await delay(40);}throw Error('Not ready: '+output);},
 async stop(){if(child.exitCode===null&&child.signalCode===null)child.kill();try{await wait(2500);}catch{child.kill('SIGKILL');await wait(2500);}}};
}
test('real SQLite payment replay after restart and backup/restore preserves acknowledgment; new stale instance rejected',{timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'stol5-c1-'));let child,db;
 try{
  const data=join(dir,'database');await mkdir(data);
  const env={STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:join(data,'desk.sqlite'),STOL5_USERS:join(data,'users.json')};
  child=launch(env);let req=client(await child.ready());await req('/api/setup',owner);
  let s=await act(req,envelope(await state(req),'add',{dish:skus[0].id}));
  s=await act(req,envelope(s,'send'));const item=table(s).items[0],pay=envelope(s,'cash-pay',{ids:[item.id],received:item.price,expectedAmount:item.price});
  s=await act(req,pay);const original=s.mutationAck;await child.stop();child=null;
  db=createSqliteStorage(env.STOL5_SQLITE_PATH,{create:false});const stored=db.load();db.close();db=null;
  assert.equal(stored.state._mutationLedger.at(-1).appliedVersion,original.appliedVersion);
  // Restore exact snapshot including ledger, then run real server twice.
  const backupDir=join(dir,'backups');await mkdir(backupDir);
  const backup=backupSqlite({database:env.STOL5_SQLITE_PATH,users:env.STOL5_USERS,destination:backupDir,offlineConfirmed:true});
  const restored=join(dir,'restored');restoreBackup({backup:backup.directory,destination:restored});
  for(const target of [env,{STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:join(restored,'desk.sqlite'),STOL5_USERS:join(restored,'users.json')}]){
   child=launch(target);req=client(await child.ready());await req('/api/login',owner);
   const latest=await state(req);assert.notEqual(latest.instance,s.instance);assert.equal(hasLedger(latest),false);
   const replay=await act(req,pay);assert.equal(replay.mutationAck.replayed,true);assert.equal(replay.mutationAck.appliedVersion,original.appliedVersion);assert.equal(replay.receipts.length,1);
   const newRequest={...pay,mutation:{...pay.mutation,requestId:randomUUID()}};
   assert.equal((await act(req,newRequest,409)).code,'STALE_STATE');
   assert.equal((await state(req)).version,s.version);await child.stop();child=null;
  }
 }finally{db?.close();await child?.stop();await rm(dir,{recursive:true,force:true});}
});
test('JSON mode persists idempotency; invalid persisted ledger fails closed',{timeout:20000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'stol5-c1-'));let child;
 try{
  const env={STOL5_DATA:join(dir,'data.json'),STOL5_USERS:join(dir,'users.json')};
  child=launch(env);let req=client(await child.ready());await req('/api/setup',owner);
  const p=envelope(await state(req),'add',{dish:skus[0].id});await act(req,p);await child.stop();child=null;
  const disk=JSON.parse(await readFile(env.STOL5_DATA,'utf8'));assert.equal(disk._mutationLedger.length,1);
  assert.throws(()=>createDesk({initial:{...disk,_mutationLedger:[{broken:true}]}}),/журнал/);
  child=launch(env);req=client(await child.ready());await req('/api/login',owner);const s=await act(req,p);assert.equal(s.mutationAck.replayed,true);assert.equal(table(s).items.length,1);
 }finally{await child?.stop();await rm(dir,{recursive:true,force:true});}
});
test('physical split, shift expense and closing replay once with current state and original revision',async()=>{
 const desk=createDesk();
 await memoryServer(desk,async req=>{
  let s=await act(req,envelope(await state(req),'shift-open',{openingCash:50000}));
  for(let i=0;i<2;i++)s=await act(req,envelope(s,'add',{dish:skus[0].id}));
  s=await act(req,envelope(s,'send'));const t=table(s);
  const split=envelope(s,'physical-split',{orderId:t.orderId,ids:[t.items[1].id],target:6,targetOrderId:null});
  const moved=await act(req,split);const v=moved.version;
  const expense=envelope(moved,'shift-expense',{amount:1000,reason:'QA'});
  s=await act(req,expense);await act(req,expense);
  const replay=await act(req,split);assert.equal(replay.mutationAck.appliedVersion,v);assert.equal(replay.version,s.version);
  assert.equal(table(replay,6).items.length,1);assert.equal(replay.tickets.filter(t=>t.kind==='split').length,1);
  assert.equal(replay.shifts[0].entries.filter(e=>e.type==='expense').length,1);
  const close=envelope(s,'shift-close',{shiftId:s.currentShiftId,countedCash:49000,reason:''});
  const closed=await act(req,close);assert.equal((await act(req,close)).mutationAck.replayed,true);assert.equal(closed.currentShiftId,null);
 });
});
test('actual SQLite transaction failure rolls back ledger and state, same ID can retry after recovery',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'stol5-c1-'));let storage,raw;
 try{
  const path=join(dir,'desk.sqlite');storage=createSqliteStorage(path);let rev=0;
  const desk=createDesk({persist:s=>{rev=storage.save(s,rev);}});
  rev=storage.save(desk.snapshot(),0);
  const {DatabaseSync}=await import('node:sqlite');raw=new DatabaseSync(path);
  raw.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON desk_snapshots BEGIN SELECT RAISE(ABORT,'C1 synthetic failure'); END");
  await memoryServer(desk,async req=>{
   const before=await state(req),p=envelope(before,'add',{dish:skus[0].id});
   await act(req,p,409);assert.deepEqual(await state(req),before);
   const disk=storage.load();assert.equal(disk.revision,1);assert.equal(hasLedger(disk.state),false);
   raw.exec('DROP TRIGGER reject_update');
   const after=await act(req,p);assert.equal(after.mutationAck.replayed,false);
   assert.equal(storage.load().revision,2);assert.equal(storage.load().state._mutationLedger.length,1);
  });
 }finally{raw?.close();storage?.close();await rm(dir,{recursive:true,force:true});}
});
