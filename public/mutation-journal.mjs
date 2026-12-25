// M2-D1-A: browser-origin journal primitive. No network or UI side effects.
// Production integration must hold the same exclusive scope from retain
// through dispatch and acknowledgement, or from inspection through retry/clear.
export const JOURNAL_KEY='stol5.pendingMutation.durable.v1';
export const JOURNAL_LOCK='stol5.pendingMutation.durable.v1';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,expected)=>object(v)&&Object.keys(v).sort().join(',')===expected;
const identifier=v=>typeof v==='string'&&v.length>0&&v.length<=128;
const version=v=>Number.isSafeInteger(v)&&v>=0;
const sensitive=new Set(['password','passwd','passphrase','secret','token','accesstoken','refreshtoken','session','sessionid','sessiontoken','authorization','cookie','setcookie','apikey','credential','credentials','pin','cvv','cvc']);
export class JournalError extends Error{
 constructor(code,message){super(message);this.name='JournalError';this.code=code;}
}
const fail=(code,message)=>{throw new JournalError(code,message);};
const invalid=()=>fail('JOURNAL_INVALID','Некорректная запись журнала операций');
function noCredentials(v,depth=0){
 if(depth>40)invalid();
 if(Array.isArray(v)){for(const x of v)noCredentials(x,depth+1);return;}
 if(object(v))for(const [k,x] of Object.entries(v)){
  if(sensitive.has(k.replace(/[^a-z0-9]/gi,'').toLowerCase()))invalid();
  noCredentials(x,depth+1);
 }
}
function checkBody(body){
 if(typeof body!=='string'||!body.length||body.length>96000)invalid();
 let p;try{p=JSON.parse(body);}catch{invalid();}
 if(!object(p)||typeof p.action!=='string'||!p.action.length||p.action.length>80)invalid();
 // Account/session APIs are intentionally outside the business journal.
 if(['login','logout','setup','signup','register','users','user-add','user-update'].includes(p.action.toLowerCase()))invalid();
 const m=p.mutation;
 if(!keys(m,'expectedInstance,expectedVersion,protocol,requestId')||m.protocol!==1||typeof m.requestId!=='string'||!uuid.test(m.requestId)||!identifier(m.expectedInstance)||!version(m.expectedVersion))invalid();
 noCredentials(p);
}
function inputRecord(record){
 if(!keys(record,'actorId,body')||!identifier(record.actorId))invalid();
 checkBody(record.body);
 return {actorId:record.actorId,body:record.body};
}
function storedRecord(record){
 if(!keys(record,'actorId,body,entryId')||typeof record.entryId!=='string'||!uuid.test(record.entryId))invalid();
 const value=inputRecord({actorId:record.actorId,body:record.body});
 return Object.freeze({...value,entryId:record.entryId});
}
const equals=(a,b)=>a!==null&&b!==null&&a.actorId===b.actorId&&a.body===b.body&&a.entryId===b.entryId;
// Injection is for deterministic tests; no non-atomic fallback in the browser.
export function createMutationJournal(options={}){
 // Auth transitions share the same lock but never access the journal or
 // store credentials. On browsers without Web Locks, allow read-only login
 // and logout; business mutation acquisition still fails closed.
 async function coordinated(work,{allowMissing=false}={}){
  let locks;
  try{locks=options.locks===undefined?globalThis.navigator?.locks:options.locks;}catch{fail('JOURNAL_UNAVAILABLE','Блокировка журнала недоступна');}
  if(typeof locks?.request!=='function'){
   if(allowMissing)return await work();
   fail('JOURNAL_UNAVAILABLE','Блокировка журнала недоступна');
  }
  let entered=false;
  try{
   const result=await locks.request(JOURNAL_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
    entered=true;
    if(!lock)fail('JOURNAL_BUSY','Другая вкладка обрабатывает операцию');
    if(lock.name!==JOURNAL_LOCK||lock.mode!=='exclusive')fail('JOURNAL_UNAVAILABLE','Блокировка журнала недоступна');
    return await work();
   });
   if(!entered)fail('JOURNAL_UNAVAILABLE','Блокировка журнала недоступна');
   return result;
  }catch(e){
   if(entered||e instanceof JournalError)throw e;
   fail('JOURNAL_UNAVAILABLE','Блокировка журнала недоступна');
  }
 }
 async function withExclusive(actorId,work){
  if(!identifier(actorId)||typeof work!=='function')invalid();
  return await coordinated(async()=>{
    let storage;
    try{storage=options.storage===undefined?globalThis.localStorage:options.storage;}catch{fail('JOURNAL_STORAGE','Хранилище журнала недоступно');}
    if(!storage||['getItem','setItem','removeItem'].some(k=>typeof storage[k]!=='function'))fail('JOURNAL_STORAGE','Хранилище журнала недоступно');
    let active=true,poisoned=false;
    const guarded=fn=>{
     if(!active)fail('JOURNAL_SCOPE','Область блокировки уже закрыта');
     if(poisoned)fail('JOURNAL_STORAGE','Журнал недоступен до повторной проверки');
     try{return fn();}catch(e){if(!(e instanceof JournalError)||['JOURNAL_STORAGE','JOURNAL_INVALID'].includes(e.code))poisoned=true;if(e instanceof JournalError)throw e;fail('JOURNAL_STORAGE','Ошибка хранилища журнала');}
    };
    const read=()=>{
     const raw=storage.getItem(JOURNAL_KEY);
     if(raw===null)return null;
     if(typeof raw!=='string'||raw.length>600000)invalid();
     let parsed;try{parsed=JSON.parse(raw);}catch{invalid();}
     return storedRecord(parsed);
    };
    const inspect=()=>guarded(()=>{
     const entry=read();
     if(!entry)return Object.freeze({status:'empty'});
     return entry.actorId===actorId?Object.freeze({status:'owned',entry}):Object.freeze({status:'foreign'});
    });
    const retain=record=>guarded(()=>{
     const next=inputRecord(record);
     if(next.actorId!==actorId)fail('JOURNAL_ACTOR','Операция принадлежит другой учётной записи');
     if(read()!==null)fail('JOURNAL_OCCUPIED','Сначала проверьте незавершённую операцию');
     const newId=options.randomId??(()=>globalThis.crypto.randomUUID());
     let entryId;try{entryId=newId();}catch{fail('JOURNAL_UNAVAILABLE','Генератор идентификаторов недоступен');}
     const entry=storedRecord({...next,entryId});
     storage.setItem(JOURNAL_KEY,JSON.stringify(entry));
     if(!equals(read(),entry))fail('JOURNAL_STORAGE','Не удалось подтвердить сохранение запроса');
     return entry;
    });
    const clear=expected=>guarded(()=>{
     const requested=storedRecord(expected);
     if(requested.actorId!==actorId)fail('JOURNAL_ACTOR','Операция принадлежит другой учётной записи');
     const current=read();
     if(!equals(current,requested))fail('JOURNAL_CHANGED','Запись журнала изменилась');
     storage.removeItem(JOURNAL_KEY);
     if(read()!==null)fail('JOURNAL_STORAGE','Не удалось подтвердить удаление записи');
     return true;
    });
    try{return await work(Object.freeze({inspect,retain,clear}));}
    finally{active=false;}
   });
 }
 return Object.freeze({withExclusive,withSessionTransition:work=>coordinated(work,{allowMissing:true})});
}
