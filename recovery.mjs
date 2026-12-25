import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { basename, dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createSqliteStorage, validateState } from './storage.mjs';
import { catalog } from './menu.mjs';

const BUILD = 'V11A', SCHEMA = 1;
const fail = message => { throw Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const metadata = bytes => ({size:bytes.length,sha256:hash(bytes)});
const integer = value => Number.isSafeInteger(value) && value >= 0;
const id = value => typeof value === 'string' && value.trim().length > 0;
const explicit = (value,label) => {
  if(typeof value !== 'string'||!value.trim())fail('Explicit path required: '+label);
  return resolve(value);
};
function stat(path) { try{return lstatSync(path);}catch(e){if(e.code==='ENOENT')return null;throw e;} }
function readRegular(path) {
  const s=stat(path);
  if(!s?.isFile()||s.isSymbolicLink()||s.nlink!==1)fail('Expected regular file (no links): '+basename(path));
  return readFileSync(path);
}
function directory(path,label) {
  const p=explicit(path,label),s=stat(p);
  if(!s?.isDirectory()||s.isSymbolicLink())fail('Existing directory required: '+label);
  return realpathSync(p);
}
const root=realpathSync(fileURLToPath(new URL('.',import.meta.url)));
const key = p => process.platform==='win32'?p.toLowerCase():p;
const within = (base,p) => {const rel=relative(key(base),key(p));return !rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));};
function newDestination(path) {
  const p=explicit(path,'destination'),parent=directory(dirname(p),'destination parent'),out=join(parent,basename(p));
  if(within(root,out))fail('Destination must be outside source project');
  if(stat(out))fail('Destination already exists');
  return out;
}
function json(bytes,label) {
  try{return JSON.parse(bytes.toString('utf8'));}catch{fail('Invalid JSON: '+label);}
}
function checkOffline(ok) { if(ok!==true)fail('Offline confirmation required: stop the source server first'); }
function unique(rows,label) {
  if(!Array.isArray(rows)||!rows.every(r=>object(r)&&id(r.id))||new Set(rows.map(r=>r.id)).size!==rows.length)fail('Invalid or duplicate IDs: '+label);
}
function amount(v,label) {if(!integer(v))fail('Invalid integer kopeck amount: '+label);}
function validateBusiness(state) {
  validateState(state);
  // Reject malformed financial records instead of coercing or recalculating them.
  const walk=(value,k='')=>{
    if(typeof value==='number'&&!Number.isSafeInteger(value))fail('Unsafe numeric value: '+k);
    if(['price','basePrice','amount','received','change','listedAmount','openingCash','countedCash'].includes(k))amount(value,k);
    if(Array.isArray(value))for(const v of value)walk(v);
    else if(object(value))for(const [name,v] of Object.entries(value))walk(v,name);
  };
  walk(state);
  const portions=new Set(),orders=new Set();
  for(const t of state.tables){
    if(t.id===0||t.id<0&&t.source!=='yandex')fail('Invalid table ID');
    unique(t.items,'active portions');unique(t.sales,'sales');
    if(t.items.length||t.sales.length||t.orderId!==undefined){
      if(!id(t.orderId)||orders.has(t.orderId))fail('Invalid or duplicate active order ID');
      orders.add(t.orderId);
    }
    for(const i of t.items){
      if(portions.has(i.id)||!id(i.dish)||!id(i.name)||!['draft','sent'].includes(i.kitchen)||!['unpaid','pending','paid'].includes(i.payment))fail('Invalid active portion');
      portions.add(i.id);amount(i.price,'portion');
      if(i.discount){amount(i.basePrice,'discount base');amount(i.discount.amount,'discount amount');if(i.basePrice-i.discount.amount!==i.price)fail('Invalid discount allocation');}
    }
    for(const s of t.sales){
      amount(s.amount,'sale');
      if(!['paid','declined','pending'].includes(s.status)||!Array.isArray(s.items)||!s.items.length||!s.items.every(id)||new Set(s.items).size!==s.items.length)fail('Invalid sale');
      if(s.status!=='declined'){
        const items=s.items.map(i=>t.items.find(p=>p.id===i));
        if(items.some(i=>!i||i.payment!==s.status)||items.reduce((n,i)=>n+i.price,0)!==s.amount)fail('Invalid sale/portion association');
      }
    }
    for(const i of t.items.filter(i=>i.payment!=='unpaid'))if(t.sales.filter(s=>s.status===i.payment&&s.items.includes(i.id)).length!==1)fail('Missing or duplicate sale for portion');
  }
  for(const name of ['tickets','receipts','orders','shifts','attendance','managedCatalog'])unique(state[name],name);
  for(const r of state.receipts){amount(r.amount,'receipt');unique(r.lines,'receipt lines');for(const i of r.lines)amount(i.price,'receipt line');if(r.lines.reduce((n,i)=>n+i.price,0)!==r.amount)fail('Receipt total mismatch');}
  for(const o of state.orders){
    if(orders.has(o.id))fail('Duplicate active/closed order');
    amount(o.amount,'order');unique(o.lines,'order lines');unique(o.refunds,'refunds');unique(o.payments,'payments');
    for(const i of o.lines)amount(i.price,'order line');
    for(const p of o.payments)amount(p.amount,'order payment');
    if(o.payments.reduce((n,p)=>n+p.amount,0)!==o.amount)fail('Order payment total mismatch');
    for(const r of o.refunds)amount(r.amount,'refund');
  }
  for(const t of state.tickets)if(!Array.isArray(t.lines)||!t.lines.every(object))fail('Invalid ticket lines');
  for(const s of state.shifts){amount(s.openingCash,'shift');unique(s.entries,'shift entries');for(const e of s.entries)amount(e.amount,'shift entry');}
  const open=state.shifts.filter(s=>!s.closedAt);
  if(open.length>1||(open.length===1&&state.currentShiftId!==open[0].id)||(!open.length&&state.currentShiftId!=null))fail('Invalid current shift reference');
  for(const p of state.managedCatalog){unique(p.variants,'menu variants');for(const v of p.variants)amount(v.price,'variant price');}
  if(state.dayCounters!==undefined&&(!object(state.dayCounters)||!Object.values(state.dayCounters).every(integer)))fail('Invalid day counters');
  return state;
}
function normalizedState(source) {
  if(!object(source)||!integer(source.version))fail('Invalid JSON snapshot/revision');
  const state=structuredClone(source),normalized=[];
  // Only documented optional legacy fields may be absent. Null/wrong types
  // are corruption, not an instruction to erase history.
  for(const k of ['tables','tickets','receipts','orders'])if(!Array.isArray(state[k]))fail('Missing or invalid required field: '+k);
  for(const k of ['shifts','attendance'])if(!Object.hasOwn(state,k)){state[k]=[];normalized.push(k);}
  if(!Object.hasOwn(state,'managedCatalog')){
    if(state.catalog!=null&&!Array.isArray(state.catalog))fail('Invalid legacy catalog');
    state.managedCatalog=structuredClone(state.catalog??catalog);
    normalized.push(state.catalog?'managedCatalog (legacy catalog)':'managedCatalog (current menu default, not historical prices)');
  }
  if(!Object.hasOwn(state,'instance')){state.instance='migrated-'+hash(Buffer.from(JSON.stringify(source))).slice(0,16);normalized.push('instance');}
  if(!Object.hasOwn(state,'dayCounters')&&[...state.tables,...state.orders,...state.tickets,...(Array.isArray(state.shifts)?state.shifts:[])].some(r=>r.orderNumber||r.ticketNumber||r.number))fail('Missing day counters for numbered records');
  validateBusiness(state);
  return {state,normalized};
}
function validAccounts(bytes,required) {
  if(!bytes){if(required)fail('Explicit users file required for nonempty state');return;}
  const rows=json(bytes,'users');unique(rows,'users');
  const logins=new Set();
  for(const u of rows){
    if(typeof u.login!=='string'||!/^[a-z0-9._-]{3,30}$/.test(u.login)||logins.has(u.login)||!id(u.name)||!['owner','manager','cashier','waiter'].includes(u.role)||typeof u.active!=='boolean'||typeof u.refund!=='boolean'||typeof u.salt!=='string'||!/^[a-f0-9]{32}$/i.test(u.salt)||typeof u.hash!=='string'||!/^[a-f0-9]{128}$/i.test(u.hash))fail('Invalid user record');
    logins.add(u.login);
  }
  if((required||rows.length)&&rows.filter(u=>u.role==='owner'&&u.active).length!==1)fail('Exactly one active owner required');
}
function accountsRequired(s){return s.version>0||s.tables.some(t=>t.items.length||t.sales.length)||['receipts','orders','tickets','shifts','attendance'].some(k=>s[k].length);}
function pendingCount(s){return s.tables.reduce((n,t)=>n+t.sales.filter(s=>s.status==='pending').length,0);}
function noSidecars(file,extra=[]){for(const suffix of ['-journal','-wal','-shm','.tmp',...extra])if(stat(file+suffix))fail('Temporary/journal file present; stop server and recover source first');}
function inputFile(path,label){
  const p=explicit(path,label);noSidecars(p);
  const bytes=readRegular(p);return {p,bytes,sha:hash(bytes)};
}
function unchanged(input){if(!input)return;noSidecars(input.p);if(hash(readRegular(input.p))!==input.sha)fail('Source changed during operation');}
function writePrivate(path,bytes){
 const fd=openSync(path,'wx',0o600);
 try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
function inspectDb(file) {
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete')fail('Only offline DELETE journal databases supported');
    const result=db.prepare('PRAGMA integrity_check').all();
    if(result.length!==1||result[0].integrity_check!=='ok')fail('SQLite integrity check failed');
    if(db.prepare('SELECT value FROM schema_meta WHERE key=?').get('schema_version')?.value!==String(SCHEMA))fail('Unsupported SQLite schema');
    const rows=db.prepare('SELECT id,persistence_revision,state_json FROM desk_snapshots').all();
    if(rows.length!==1||rows[0].id!==1||!integer(rows[0].persistence_revision)||rows[0].persistence_revision===0)fail('Invalid SQLite revision/snapshot');
    return {state:validateBusiness(json(Buffer.from(rows[0].state_json),'snapshot')),revision:rows[0].persistence_revision};
  }finally{db.close();}
}
function staged(destination,work){
  // Unique stage owned by this invocation; never delete existing user paths.
  const dir=newDestination(destination),stage=mkdtempSync(join(dirname(dir),'.stol5-stage-'));
  let published=false;
  try{
    const result=work(stage);
    if(stat(dir))fail('Destination already exists');
    renameSync(stage,dir);published=true;return result;
  }finally{if(!published)rmSync(stage,{recursive:true,force:true});}
}
export function migrateJsonToSqlite({source,users,destination,dryRun=false,offlineConfirmed=false}){
  if(!dryRun)checkOffline(offlineConfirmed);
  const src=inputFile(source,'source'),user=users===undefined?null:inputFile(users,'users');
  const dest=newDestination(destination),{state,normalized}=normalizedState(json(src.bytes,'source'));
  validAccounts(user?.bytes,accountsRequired(state));
  const pending=pendingCount(state);
  // Migration is blocked until unresolved payments are reconciled in source.
  if(pending)fail('Pending payments must be resolved before migration');
  const result={dryRun:Boolean(dryRun),normalized,version:state.version,tables:state.tables.length,orders:state.orders.length,pendingPayments:pending};
  if(dryRun){unchanged(src);unchanged(user);return result;}
  staged(dest,stage=>{
    const file=join(stage,'desk.sqlite');let storage;
    try{storage=createSqliteStorage(file);storage.save(state,0);}finally{storage?.close();}
    const loaded=inspectDb(file);
    if(loaded.revision!==1||!isDeepStrictEqual(loaded.state,state))fail('Migrated snapshot mismatch');
    if(user)writePrivate(join(stage,'users.json'),user.bytes);
    unchanged(src);unchanged(user);
  });
  return {...result,database:join(dest,'desk.sqlite'),hasUsers:Boolean(user)};
}
export function backupSqlite({database,users,destination,offlineConfirmed=false}){
  checkOffline(offlineConfirmed);
  const src=inputFile(database,'database'),user=users===undefined?null:inputFile(users,'users');
  const parent=directory(destination,'backup parent');
  if(within(root,parent))fail('Backup must be outside source project');
  const createdAt=new Date().toISOString(),backupId='stol5-backup-'+createdAt.replace(/[-:.TZ]/g,'')+'-'+randomUUID();
  const final=join(parent,backupId);
  const manifest=staged(final,stage=>{
    writePrivate(join(stage,'desk.sqlite'),src.bytes);
    const loaded=inspectDb(join(stage,'desk.sqlite'));
    validAccounts(user?.bytes,accountsRequired(loaded.state));
    if(user)writePrivate(join(stage,'users.json'),user.bytes);
    const files={'desk.sqlite':metadata(src.bytes),...(user?{'users.json':metadata(user.bytes)}:{})};
    const m={format:1,build:BUILD,schemaVersion:SCHEMA,backupId,persistenceRevision:loaded.revision,stateVersion:loaded.state.version,createdAt,files};
    writePrivate(join(stage,'manifest.json'),Buffer.from(JSON.stringify(m,null,2)));
    for(const [name,meta] of Object.entries(files))if(!isDeepStrictEqual(metadata(readRegular(join(stage,name))),meta))fail('Staged backup checksum mismatch');
    unchanged(src);unchanged(user);return m;
  });
  return {directory:final,manifest};
}
function verifiedBackup(backup){
  const source=directory(backup,'backup'),manifest=json(readRegular(join(source,'manifest.json')),'manifest');
  if(!object(manifest)||manifest.format!==1||manifest.build!==BUILD||manifest.schemaVersion!==SCHEMA||!id(manifest.backupId)||!integer(manifest.persistenceRevision)||manifest.persistenceRevision===0||!integer(manifest.stateVersion)||typeof manifest.createdAt!=='string'||!Number.isFinite(Date.parse(manifest.createdAt))||!object(manifest.files))fail('Invalid/incompatible manifest');
  const names=Object.keys(manifest.files);
  if(!names.includes('desk.sqlite')||names.some(n=>!['desk.sqlite','users.json'].includes(n)))fail('Invalid manifest file list');
  if(!isDeepStrictEqual(readdirSync(source).sort(),['manifest.json',...names].sort()))fail('Unexpected backup directory contents');
  const bytes={};
  for(const name of names){
    const meta=manifest.files[name];
    if(!object(meta)||!integer(meta.size)||!/^[a-f0-9]{64}$/.test(meta.sha256??''))fail('Invalid manifest checksum metadata');
    bytes[name]=readRegular(join(source,name));
    if(!isDeepStrictEqual(metadata(bytes[name]),{size:meta.size,sha256:meta.sha256}))fail('Backup checksum mismatch');
  }
  return {manifest,bytes};
}
export function restoreBackup({backup,destination}){
  const dest=newDestination(destination),{manifest,bytes}=verifiedBackup(backup);
  const result=staged(dest,stage=>{
    for(const [name,data] of Object.entries(bytes))writePrivate(join(stage,name),data);
    const loaded=inspectDb(join(stage,'desk.sqlite'));
    if(loaded.revision!==manifest.persistenceRevision||loaded.state.version!==manifest.stateVersion)fail('Backup revision mismatch');
    validAccounts(bytes['users.json'],accountsRequired(loaded.state));
    for(const [name,data] of Object.entries(bytes))if(hash(readRegular(join(stage,name)))!==hash(data))fail('Restored file checksum mismatch');
    return {revision:loaded.revision,stateVersion:loaded.state.version,hasUsers:Boolean(bytes['users.json'])};
  });
  return {directory:dest,...result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const [command,...args]=process.argv.slice(2);
    const allowed={migrate:['source','users','destination','dry-run','offline-confirmed'],backup:['database','users','destination','offline-confirmed'],restore:['backup','destination']};
    if(!Object.hasOwn(allowed,command))fail('Command: migrate, backup or restore');
    const options=new Map();
    for(const arg of args){
      const m=/^--([^=]+)(?:=(.*))?$/.exec(arg);
      if(!m||!allowed[command].includes(m[1])||options.has(m[1]))fail('Unknown/duplicate option');
      const flag=['dry-run','offline-confirmed'].includes(m[1]);
      if(flag?m[2]!==undefined:!m[2])fail('Invalid option format');
      options.set(m[1],flag?true:m[2]);
    }
    const value=k=>options.get(k),destination=value('destination');
    const result=command==='migrate'?migrateJsonToSqlite({source:value('source'),users:value('users'),destination,dryRun:value('dry-run'),offlineConfirmed:value('offline-confirmed')}):command==='backup'?backupSqlite({database:value('database'),users:value('users'),destination,offlineConfirmed:value('offline-confirmed')}):restoreBackup({backup:value('backup'),destination});
    console.log(JSON.stringify(result,null,2));
  }catch(error){console.error('Recovery failed: '+error.message);process.exitCode=1;}
}
