import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createDesk } from './desk.mjs';
import { createAuth } from './auth.mjs';
import { catalog, skus } from './menu.mjs';
import { createSqliteStorage } from './storage.mjs';
import { migrateJsonToSqlite, backupSqlite, restoreBackup } from './recovery.mjs';
import { spawn } from 'node:child_process';
const owner={login:'recoveryowner',password:'synthetic-pass-1',name:'Recovery Owner'};
const temp=()=>mkdtemp(join(tmpdir(),'stol5-m2b2-'));
const table=(s,id)=>s.tables.find(t=>t.id===id);
const sha=b=>createHash('sha256').update(b).digest('hex');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(dir){
 const users=join(dir,'source-users.json');
 const actor=createAuth({file:users}).signup(owner,true).user;
 const desk=createDesk();
 const act=(action,table=5,extra={})=>desk.apply({action,table,...extra},actor);
 act('attendance-start');act('shift-open',5,{openingCash:50000});
 for(const dish of [skus[0].id,skus[1].id,skus[0].id])act('add',5,{dish});
 act('send');
 let s=desk.snapshot(),t=table(s,5);
 act('discount-apply',5,{orderId:t.orderId,expectedVersion:s.version,scope:'all',ids:t.items.map(i=>i.id),percent:15,preset:'student',reason:'synthetic'});
 t=table(desk.snapshot(),5);
 act('cash-pay',5,{ids:[t.items[0].id],received:t.items[0].price,expectedAmount:t.items[0].price});
 act('physical-split',5,{orderId:t.orderId,ids:[t.items[1].id,t.items[2].id],target:6,targetOrderId:null});
 s=desk.snapshot();
 act('refund',5,{id:s.orders[0].id,ids:[s.orders[0].lines[0].id],reason:'synthetic refund'});
 s=JSON.parse(JSON.stringify(desk.snapshot()));
 const source=join(dir,'source.json');await writeFile(source,JSON.stringify(s));
 return {source,users,state:s};
}
const migrate=(f,dest,extra={})=>migrateJsonToSqlite({source:f.source,users:f.users,destination:dest,offlineConfirmed:true,...extra});
const getState=file=>{const s=createSqliteStorage(file,{create:false});try{return s.load();}finally{s.close();}};
async function backupFixture(dir){
 const f=await fixture(dir),dest=join(dir,'migrated');const m=migrate(f,dest);
 const parent=join(dir,'backups');await mkdir(parent);
 const db=m.database,users=join(dest,'users.json');
 return {f,db,users,parent,backup:backupSqlite({database:db,users,destination:parent,offlineConfirmed:true})};
}
test('dry-run validates full source and creates no files; actual migration requires offline confirmation',async()=>{
 const dir=await temp();try{
  const f=await fixture(dir),before=await readdir(dir),target=join(dir,'out'),sourceBytes=await readFile(f.source);
  const out=migrate(f,target,{dryRun:true,offlineConfirmed:false});assert.equal(out.dryRun,true);
  assert.deepEqual(await readdir(dir),before);assert.deepEqual(await readFile(f.source),sourceBytes);
  assert.throws(()=>migrate(f,target,{offlineConfirmed:false}),/Offline confirmation/);
  assert.throws(()=>migrate(f,target,{dryRun:true,users:undefined}),/users file required/);
  assert.equal(existsSync(target),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('migration preserves complete financial snapshots, accounts and historical IDs exactly',async()=>{
 const dir=await temp();try{
  const f=await fixture(dir),src=await readFile(f.source),users=await readFile(f.users),target=join(dir,'out');
  const result=migrate(f,target);
  assert.deepEqual(getState(result.database),{state:f.state,revision:1});
  assert.deepEqual(await readFile(join(target,'users.json')),users);
  assert.deepEqual(await readFile(f.source),src);assert.deepEqual(await readFile(f.users),users);
  assert.throws(()=>migrate(f,target),/already exists/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('legacy absent optional catalog is explicitly normalized to bundled catalog; wrong types fail',async()=>{
 const dir=await temp();try{
  const f=await fixture(dir),legacy=structuredClone(f.state);delete legacy.managedCatalog;delete legacy.instance;
  await writeFile(f.source,JSON.stringify(legacy));const result=migrate(f,join(dir,'legacy'));
  assert.ok(result.normalized.some(k=>k.startsWith('managedCatalog')));assert.ok(result.normalized.includes('instance'));
  const state=getState(result.database).state;
  assert.deepEqual(state.managedCatalog,catalog);
  for(const [k,v] of Object.entries(legacy))assert.deepEqual(state[k],v);
  legacy.managedCatalog=null;await writeFile(f.source,JSON.stringify(legacy));
  assert.throws(()=>migrate(f,join(dir,'bad'),{dryRun:true}),/Некорректная структура/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('malformed/corrupt states and unsafe money fail dry-run and write without erasing any history',async()=>{
 const dir=await temp();try{
  const f=await fixture(dir),out=join(dir,'out');
  const bads=['{bad',JSON.stringify({...f.state,tables:null}),JSON.stringify({...f.state,receipts:{}}),JSON.stringify({...f.state,orders:null}),JSON.stringify({...f.state,shifts:null})];
  const badAmount=structuredClone(f.state);badAmount.receipts[0].amount+=1;bads.push(JSON.stringify(badAmount));
  const badPortion=structuredClone(f.state);table(badPortion,6).items[0].price=0.5;bads.push(JSON.stringify(badPortion));
  const badUsers=join(dir,'bad-users.json');await writeFile(badUsers,'[{"id":"wrong"}]');
  assert.throws(()=>migrate(f,out,{users:badUsers,dryRun:true}),/Invalid user/);
  for(const data of bads){
   await writeFile(f.source,data);
   for(const dryRun of [false,true])assert.throws(()=>migrate(f,out,{dryRun}));
   assert.equal(await readFile(f.source,'utf8'),data);assert.equal(existsSync(out),false);
  }
  assert.equal((await readdir(dir)).some(n=>n.startsWith('.stol5-stage-')),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('migration rejects pending payment rather than settling or discarding it',async()=>{
 const dir=await temp();try{
  const f=await fixture(dir),desk=createDesk({initial:f.state}),i=table(desk.snapshot(),6).items[0];
  const pending=desk.apply({action:'start',table:6,method:'card',ids:[i.id],expectedAmount:i.price});
  await writeFile(f.source,JSON.stringify(pending));const before=await readFile(f.source);
  assert.throws(()=>migrate(f,join(dir,'pending')),/Pending payments/);
  assert.deepEqual(await readFile(f.source),before);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('backup preserves source bytes, verifies manifest, supports independent backup IDs and exact restore',async()=>{
 const dir=await temp();try{
  const {f,db,users,parent,backup}=await backupFixture(dir);
  const before=await readFile(db),userBytes=await readFile(users);
  assert.throws(()=>backupSqlite({database:db,users,destination:parent}),/Offline confirmation/);
  const another=backupSqlite({database:db,users,destination:parent,offlineConfirmed:true});
  assert.notEqual(another.directory,backup.directory);assert.deepEqual(await readFile(db),before);assert.deepEqual(await readFile(users),userBytes);
  assert.equal(backup.manifest.files['desk.sqlite'].sha256,sha(before));assert.equal(backup.manifest.stateVersion,f.state.version);
  const target=join(dir,'restored');const restored=restoreBackup({backup:backup.directory,destination:target});
  assert.equal(restored.revision,1);assert.deepEqual(await readFile(join(target,'users.json')),userBytes);
  assert.deepEqual(getState(join(target,'desk.sqlite')).state,f.state);
  assert.throws(()=>restoreBackup({backup:backup.directory,destination:target}),/already exists/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('backup rejects sidecars and corrupt database without touching sources or publishing output',async()=>{
 const dir=await temp();try{
  const {db,users,parent}=await backupFixture(dir),before=await readdir(parent),bytes=await readFile(db);
  await writeFile(db+'-journal','synthetic journal');
  assert.throws(()=>backupSqlite({database:db,users,destination:parent,offlineConfirmed:true}),/journal file/);
  assert.deepEqual(await readFile(db),bytes);
  await rm(db+'-journal');await writeFile(db,'corrupt database');
  assert.throws(()=>backupSqlite({database:db,users,destination:parent,offlineConfirmed:true}));
  assert.equal(await readFile(db,'utf8'),'corrupt database');assert.deepEqual(await readdir(parent),before);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('restore rejects altered, missing, path-traversal and unsupported manifest files; never removes unrelated stage',async()=>{
 const dir=await temp();try{
  const {backup}=await backupFixture(dir),manifest=join(backup.directory,'manifest.json'),original=await readFile(manifest),m=JSON.parse(original),file=join(backup.directory,'desk.sqlite'),bytes=await readFile(file),dest=join(dir,'restore'),oldStage=dest+'.tmp';
  await mkdir(oldStage);await writeFile(join(oldStage,'keep.txt'),'keep');
  await writeFile(file,'bad');assert.throws(()=>restoreBackup({backup:backup.directory,destination:dest}),/checksum/);await writeFile(file,bytes);
  await rm(file);assert.throws(()=>restoreBackup({backup:backup.directory,destination:dest}));await writeFile(file,bytes);
  for(const name of ['../keep.txt','..\\keep.txt','/absolute','C:\\bad','extra.json']){
   await writeFile(manifest,JSON.stringify({...m,files:{...m.files,[name]:{size:0,sha256:'0'.repeat(64)}}}));
   assert.throws(()=>restoreBackup({backup:backup.directory,destination:dest}),/file list/);
  }
  await writeFile(manifest,JSON.stringify({...m,persistenceRevision:m.persistenceRevision+1}));
  assert.throws(()=>restoreBackup({backup:backup.directory,destination:dest}),/revision mismatch/);
  assert.equal(existsSync(dest),false);assert.equal(await readFile(join(oldStage,'keep.txt'),'utf8'),'keep');
  assert.equal((await readdir(dir)).some(n=>n.startsWith('.stol5-stage-')),false);
  await writeFile(manifest,original);
  assert.deepEqual(await readFile(file),bytes);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('restore refuses checksum-valid but invalid SQLite and missing user records',async()=>{
 const dir=await temp();try{
  const {backup}=await backupFixture(dir),manifest=join(backup.directory,'manifest.json'),file=join(backup.directory,'desk.sqlite'),m=JSON.parse(await readFile(manifest,'utf8'));
  const userPath=join(backup.directory,'users.json'),userBytes=await readFile(userPath),original=structuredClone(m);
  delete m.files['users.json'];await rm(userPath);await writeFile(manifest,JSON.stringify(m));
  assert.throws(()=>restoreBackup({backup:backup.directory,destination:join(dir,'no-users')}),/users file required/);
  await writeFile(userPath,userBytes);m.files=original.files;
  const raw=new DatabaseSync(file);try{raw.exec("UPDATE desk_snapshots SET state_json='{}'");}finally{raw.close();}
  const b=await readFile(file);m.files['desk.sqlite']={size:b.length,sha256:sha(b)};await writeFile(manifest,JSON.stringify(m));
  assert.throws(()=>restoreBackup({backup:backup.directory,destination:join(dir,'out')}));
  assert.equal(existsSync(join(dir,'out')),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
function launch(env,args=['server.mjs']){
 const clean={...process.env};for(const k of Object.keys(clean))if(['HOST','PORT','STOL5_DATA','STOL5_USERS','STOL5_STORAGE','STOL5_SQLITE_PATH'].includes(k.toUpperCase()))delete clean[k];
 const child=spawn(process.execPath,args,{cwd:new URL('.',import.meta.url),env:{...clean,...env},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
 const exited=new Promise(resolve=>{child.once('error',error=>resolve({error}));child.once('close',(code,signal)=>resolve({code,signal}));});
 const wait=async ms=>{let timer;try{return await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Child timeout: '+output)),ms);})]);}finally{clearTimeout(timer);}};
 return {async ready(){for(let i=0;i<100;i++){if(child.exitCode!==null||child.signalCode!==null)throw Error(output);const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(match){const base='http://127.0.0.1:'+match[1];try{if((await fetch(base+'/api/version',{signal:AbortSignal.timeout(300)})).ok)return base;}catch{}}await delay(40);}throw Error('Not ready: '+output);},
 async finish(){const result=await wait(5000);return {...result,output};},
 async stop(){if(child.exitCode===null&&child.signalCode===null)child.kill();try{await wait(2500);}catch{child.kill('SIGKILL');await wait(2500);}}};
}
test('actual CLI dry-run parses entrypoint and strict flags', {timeout:15000},async()=>{
 const dir=await temp();let child;try{
  const f=await fixture(dir),dest=join(dir,'out');const args=['recovery.mjs','migrate','--source='+f.source,'--users='+f.users,'--destination='+dest,'--dry-run'];
  child=launch({},args);const result=await child.finish();assert.equal(result.code,0,result.output);assert.match(result.output,/"dryRun": true/);assert.equal(existsSync(dest),false);
  child=launch({},[...args,'--unexpected']);assert.notEqual((await child.finish()).code,0);
 }finally{await child?.stop();await rm(dir,{recursive:true,force:true});}
});
test('real restored server authenticates and preserves orders, receipts, discounts, shifts, refunds and attendance across restart',{timeout:30000},async()=>{
 const dir=await temp();let child;try{
  const {f,backup}=await backupFixture(dir),dest=join(dir,'restored');restoreBackup({backup:backup.directory,destination:dest});
  const env={HOST:'127.0.0.1',PORT:'0',STOL5_STORAGE:'sqlite',STOL5_SQLITE_PATH:join(dest,'desk.sqlite'),STOL5_USERS:join(dest,'users.json')};
  for(let i=0;i<2;i++){
   child=launch(env);const base=await child.ready();
   const login=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(owner),signal:AbortSignal.timeout(3000)});assert.equal(login.status,200,await login.clone().text());
   const cookie=login.headers.get('set-cookie').split(';')[0];
   const response=await fetch(base+'/api/state',{headers:{cookie},signal:AbortSignal.timeout(3000)});assert.equal(response.status,200);
   const s=await response.json();for(const k of ['tables','receipts','orders','tickets','shifts','attendance','managedCatalog','dayCounters'])assert.deepEqual(s[k],f.state[k]);
   assert.equal(s.version,f.state.version);await child.stop();child=null;
  }
 }finally{await child?.stop();await rm(dir,{recursive:true,force:true});}
});
test('offline backup and restore retain pending payments rather than settling them',async()=>{
 const dir=await temp();try{
  const {f,db,users,parent}=await backupFixture(dir),desk=createDesk({initial:f.state}),i=table(desk.snapshot(),6).items[0];
  const pending=JSON.parse(JSON.stringify(desk.apply({action:'start',table:6,method:'transfer',ids:[i.id],expectedAmount:i.price,ref:'synthetic'})));
  const storage=createSqliteStorage(db);try{storage.save(pending,storage.load().revision);}finally{storage.close();}
  const b=backupSqlite({database:db,users,destination:parent,offlineConfirmed:true}),dest=join(dir,'pending-restore');
  restoreBackup({backup:b.directory,destination:dest});
  assert.deepEqual(getState(join(dest,'desk.sqlite')).state,pending);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('actual CLI migrate, backup and restore publish valid new directories',{timeout:20000},async()=>{
 const dir=await temp();let child;
 try{
  const f=await fixture(dir),dest=join(dir,'migrated'),parent=join(dir,'backups'),restored=join(dir,'restored');await mkdir(parent);
  const run=async args=>{child=launch({},['recovery.mjs',...args]);const r=await child.finish();assert.equal(r.code,0,r.output);
   const from=r.output.indexOf('{'),to=r.output.lastIndexOf('}');assert.ok(from>=0&&to>=from,r.output);return JSON.parse(r.output.slice(from,to+1));};
  await run(['migrate','--source='+f.source,'--users='+f.users,'--destination='+dest,'--offline-confirmed']);
  const b=await run(['backup','--database='+join(dest,'desk.sqlite'),'--users='+join(dest,'users.json'),'--destination='+parent,'--offline-confirmed']);
  await run(['restore','--backup='+b.directory,'--destination='+restored]);
  assert.deepEqual(getState(join(restored,'desk.sqlite')).state,f.state);
 }finally{await child?.stop();await rm(dir,{recursive:true,force:true});}
});
