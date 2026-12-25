import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteStorage } from './storage.mjs';
import { createDesk } from './desk.mjs';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { skus } from './menu.mjs';

const fixture = () => createDesk({ useLegacyMenu: true }).snapshot();
const temp = () => mkdtemp(join(tmpdir(), 'stol5-m2b1-'));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const table = (s,id) => s.tables.find(t=>t.id===id);
const owner = { login:'sqliteowner',name:'SQLite Owner',password:'synthetic-pass-1' };
function childEnv(extra) {
 const env={...process.env};
 for(const k of Object.keys(env))if(['HOST','PORT','STOL5_DATA','STOL5_USERS','STOL5_STORAGE','STOL5_SQLITE_PATH'].includes(k.toUpperCase()))delete env[k];
 return {...env,HOST:'127.0.0.1',PORT:'0',...extra};
}
function launch(env) {
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:childEnv(env),stdio:['ignore','pipe','pipe']});
 let output='';
 child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
 const exited=new Promise(resolve=>{
  child.once('error',error=>resolve({error}));
  child.once('close',(code,signal)=>resolve({code,signal}));
 });
 const waitExit=async ms=>{
  let timer;
  try{return await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Child exit timeout: '+output)),ms);})]);}
  finally{clearTimeout(timer);}
 };
 return {
  async ready(){
   const until=Date.now()+5000;
   while(Date.now()<until){
    if(child.exitCode!==null||child.signalCode!==null)throw Error('Child exited: '+output);
    const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if(match){const base='http://127.0.0.1:'+match[1];try{const r=await fetch(base+'/api/version',{signal:AbortSignal.timeout(300)});if(r.ok)return base;}catch{}}
    await delay(30);
   }
   throw Error('Server not ready: '+output);
  },
  async rejectStartup(pattern){const result=await waitExit(5000);assert.notEqual(result.code,0,output);assert.match(output,pattern);},
  async stop(){
   if(child.exitCode===null&&child.signalCode===null)child.kill();
   try{await waitExit(2500);}catch{child.kill('SIGKILL');await waitExit(2500);}
  }
 };
}
function requester(base) {
 let cookie='';
 return async (path,body,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',cookie},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(3000)});
  const data=await response.json();
  assert.equal(response.status,status,path+': '+JSON.stringify(data.error??''));
  cookie=response.headers.get('set-cookie')?.split(';')[0]??cookie;
  return data;
 };
}
test('SQLite initializes, persists a snapshot, and reloads stable IDs', async () => {
 const dir=await temp();let first,second,raw;
 try{
  const file=join(dir,'desk.sqlite'),state=fixture();
  first=createSqliteStorage(file);assert.equal(first.load().state,null);
  assert.equal(first.save(state,0),1);first.close();
  second=createSqliteStorage(file);assert.deepEqual(second.load(),{state,revision:1});second.close();
  raw=new DatabaseSync(file);assert.equal(raw.prepare('PRAGMA journal_mode').get().journal_mode,'delete');
 }finally{raw?.close();first?.close();second?.close();await rm(dir,{recursive:true,force:true});}
});
test('SQLite rejects stale writes and rolls back actual failed SQL transaction',async()=>{
 const dir=await temp();let a,b,raw;
 try{
  const file=join(dir,'desk.sqlite'),state=fixture();
  a=createSqliteStorage(file);a.save(state,0);b=createSqliteStorage(file);
  const stale=b.load();a.save({...state,version:1},1);
  assert.throws(()=>b.save({...stale.state,version:1},stale.revision),/Устаревшая/);
  assert.throws(()=>a.save(state),/ревизия/);
  assert.throws(()=>a.save({...state,tables:null},2),/Некорректная структура/);
  raw=new DatabaseSync(file);raw.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON desk_snapshots BEGIN SELECT RAISE(ABORT,'synthetic SQL failure'); END");
  assert.throws(()=>a.save({...state,version:2},2),/synthetic SQL failure/);
  assert.equal(a.load().revision,2);assert.equal(a.load().state.version,1);
  raw.exec('DROP TRIGGER reject_update');assert.equal(a.save({...state,version:2},2),3);
 }finally{raw?.close();a?.close();b?.close();await rm(dir,{recursive:true,force:true});}
});
test('SQLite fails closed on bad file, missing schema, malformed snapshot or missing row',async()=>{
 const dir=await temp();let raw,storage;
 try{
  const file=join(dir,'desk.sqlite');await writeFile(file,'not a database');
  assert.throws(()=>createSqliteStorage(file),/Не удалось открыть/);
  await rm(file);raw=new DatabaseSync(file);raw.exec('CREATE TABLE unrelated(x)');raw.close();raw=null;
  assert.throws(()=>createSqliteStorage(file),/Не удалось открыть/);
  await rm(file);storage=createSqliteStorage(file);storage.save(fixture(),0);storage.close();storage=null;
  raw=new DatabaseSync(file);raw.prepare('UPDATE desk_snapshots SET state_json=?').run('{bad');raw.close();raw=null;
  storage=createSqliteStorage(file);assert.throws(()=>storage.load(),/Повреждённый/);storage.close();storage=null;
  raw=new DatabaseSync(file);raw.exec('DELETE FROM desk_snapshots');raw.close();raw=null;
  storage=createSqliteStorage(file);assert.throws(()=>storage.load(),/Отсутствует снимок/);
 }finally{raw?.close();storage?.close();await rm(dir,{recursive:true,force:true});}
});
test('JSON default writes JSON; SQLite requires explicit isolated configuration', {timeout:30000}, async()=>{
 const dir=await temp();let child;
 try{
  const isolated=join(dir,'sqlite');await mkdir(isolated);
  const db=join(isolated,'desk.sqlite'),users=join(isolated,'users.json');
  for(const [env,match] of [
   [{STOL5_STORAGE:'bad'},/Неизвестный STOL5_STORAGE/],
   [{STOL5_STORAGE:'sqlite'},/STOL5_SQLITE_PATH/],
   [{STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db},/STOL5_USERS/],
   [{STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db,STOL5_USERS:join(dir,'users.json')},/одном отдельном каталоге/],
   [{STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db,STOL5_USERS:users,STOL5_DATA:join(dir,'data.json')},/STOL5_DATA/],
   [{STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db,STOL5_USERS:users,HOST:'0.0.0.0'},/только 127/]
  ]){child=launch(env);await child.rejectStartup(match);await child.stop();}
  await writeFile(users,'[{"synthetic":true}]');
  child=launch({STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db,STOL5_USERS:users});
  await child.rejectStartup(/пустой каталог/);await child.stop();
  assert.equal(await readFile(users,'utf8'),'[{"synthetic":true}]');
  assert.deepEqual(await readdir(isolated),['users.json']);
  const data=join(dir,'data.json');
  child=launch({STOL5_DATA:data,STOL5_USERS:join(dir,'json-users.json')});
  const req=requester(await child.ready());await req('/api/setup',owner);
  const s=await req('/api/action',{action:'add',table:5,dish:skus[0].id});
  assert.deepEqual(JSON.parse(await readFile(data,'utf8')).tables,s.tables);
 }finally{await child?.stop();await rm(dir,{recursive:true,force:true});}
});
test('SQLite HTTP workflow preserves a partial payment and split across restart', {timeout:30000}, async()=>{
 const dir=await temp();let child,raw;
 try{
  const db=join(dir,'desk.sqlite'),users=join(dir,'isolated-users.json');
  const env={STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:db,STOL5_USERS:users};
  child=launch(env);let req=requester(await child.ready());await req('/api/setup',owner);
  const api=(action,table,extra={})=>req('/api/action',{action,table,...extra});
  for(const dish of [skus[0].id,skus[1].id,skus[0].id])await api('add',5,{dish});
  await api('add',6,{dish:skus[1].id});
  await api('send',5);
  let s=await req('/api/state'),a=table(s,5),b=table(s,6);
  await api('discount-apply',5,{orderId:a.orderId,expectedVersion:s.version,scope:'all',ids:a.items.map(i=>i.id),percent:15,preset:'student',reason:'QA'});
  a=table(await req('/api/state'),5);
  const [paid,moved,remaining]=a.items;
  await api('cash-pay',5,{ids:[paid.id],received:paid.price,expectedAmount:paid.price});
  s=await api('physical-split',5,{orderId:a.orderId,target:6,targetOrderId:b.orderId,ids:[moved.id]});
  assert.equal(table(s,5).items.length,2);assert.deepEqual(table(s,6).items.at(-1),moved);assert.equal(table(s,5).items.find(i=>i.id===remaining.id).payment,'unpaid');
  assert.equal(s.receipts.length,1);assert.equal(s.receipts[0].amount,paid.price);
  await child.stop();
  raw=createSqliteStorage(db);const disk=raw.load();raw.close();raw=null;
  for(const key of ['tables','receipts','tickets','orders','shifts'])assert.deepEqual(disk.state[key],s[key]);
  child=launch(env);req=requester(await child.ready());await req('/api/login',owner);
  const restored=await req('/api/state');
  for(const key of ['tables','receipts','tickets','orders','shifts'])assert.deepEqual(restored[key],s[key]);
  assert.equal(restored.version,s.version);assert.notEqual(restored.instance,s.instance);
  // Change persisted revision through a separate connection; the running
  // server must reject its stale in-memory write and roll back its desk.
  raw=createSqliteStorage(db);raw.save(disk.state,disk.revision);raw.close();raw=null;
  await req('/api/action',{action:'add',table:5,dish:skus[0].id},409);
  const after=await req('/api/state');assert.deepEqual(after.tables,restored.tables);assert.equal(after.version,restored.version);
  assert.deepEqual((await readdir(dir)).sort(),['desk.sqlite','isolated-users.json']);
 }finally{raw?.close();await child?.stop();await rm(dir,{recursive:true,force:true});}
});
