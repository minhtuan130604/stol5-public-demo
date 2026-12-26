import http from 'node:http';
import { readFileSync, writeFileSync, renameSync, realpathSync, lstatSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve, dirname, basename, join, relative, isAbsolute, sep } from 'node:path';
import { analyzeBusiness } from './analytics.mjs';
import { createDesk } from './desk.mjs';
import { createAuth, allowed, publicAllowed } from './auth.mjs';
import { parseMutation } from './mutation.mjs';
const assets={'/':['index.html','text/html'], '/style.css':['style.css','text/css'], '/polish.css':['polish.css','text/css'], '/app.js':['app.js','text/javascript'], '/mutation-journal.mjs':['mutation-journal.mjs','text/javascript']};
const testActor={id:'test',login:'test',name:'Test',role:'owner',refund:true,active:true};
const visibleState=({ _mutationLedger, mutationProtocol, ...state },actor)=>{
 const attendance=(state.attendance||[]).filter(r=>actor.role==='owner'||r.personId===actor.id);
 if(actor.role==='waiter'){const {shifts,currentShiftId,...rest}=state;return {...rest,attendance,actor,mutationProtocol:1,mutationActorBinding:1,mutationReconciliation:1};}
 return {...state,attendance,actor,mutationProtocol:1,mutationActorBinding:1,mutationReconciliation:1,...(actor.role==='owner'?{analytics:analyzeBusiness(state)}:{})};
};
const cookie=(token,secure)=>'stol5_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200'+(secure?'; Secure':'');
export function createServer(desk=createDesk(),{auth=createAuth(),unsafeTestOnly=false,requireKeyedMutations=false,requireOrigin=false,secureCookies=false,publicDemo=false}={}){
 return http.createServer(async(req,res)=>{
  const reply=(status,data,type='application/json',headers={})=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Cross-Origin-Resource-Policy':'same-origin',...headers});res.end(type==='application/json'?JSON.stringify(data):data)};
  try{
   const url=new URL(req.url,'http://localhost'),path=url.pathname;
   if(req.method==='GET'&&Object.hasOwn(assets,path)){
    let [file,type]=assets[path];return reply(200,await readFile(new URL('./public/'+file,import.meta.url), 'utf8'),type);
   }
   if(!path.startsWith('/api/'))return reply(404,{error:'Страница не найдена'});
   let actor=unsafeTestOnly?testActor:auth.current(req);
   if(req.method==='GET'){
    if(path==='/api/version')return reply(200,{build:'V11A',apiRevision:25});
    if(path==='/api/session')return reply(200,{user:actor,needsSetup:!unsafeTestOnly&&!publicDemo&&auth.needsSetup(),publicDemo});
    if(!actor)return reply(401,{error:'Войдите в систему',needsSetup:!publicDemo&&auth.needsSetup(),publicDemo});
    if(path==='/api/analytics'){
     if(actor.role!=='owner')return reply(403,{error:'Только владелец'});
     const snapshot=desk.snapshot();
     try{const analytics=analyzeBusiness(snapshot,Date.now(),{start:url.searchParams.get('start'),end:url.searchParams.get('end')});return reply(200,{...analytics.periods.custom,version:snapshot.version,instance:snapshot.instance,today:analytics.today});}
     catch(e){return reply(400,{error:e.message});}
    }
    if(path==='/api/state')return reply(200,visibleState(desk.snapshot(),actor));
    if(path==='/api/users')return actor.role==='owner'?reply(200,{users:auth.list()}):reply(403,{error:'Только владелец'});
   }
   if(req.method==='POST'){
    const sameOrigin=req.headers.origin==='http://'+req.headers.host||req.headers.origin==='https://'+req.headers.host;
    if(req.headers.origin&&!sameOrigin)return reply(403,{error:'Недопустимый источник запроса'});
    if(requireOrigin&&actor&&path!=='/api/login'&&path!=='/api/setup'&&!sameOrigin)return reply(403,{error:'Требуется подтверждённый источник запроса',code:'ORIGIN_REQUIRED'});
    if(req.headers['content-type']!=='application/json')return reply(415,{error:'Требуется JSON'});
    let body=''; for await(const part of req){body+=part;if(body.length>96000)return reply(413,{error:'Запрос слишком большой'});}
    let input;try{input=JSON.parse(body);}catch{return reply(400,{error:'Некорректный JSON'});}
    // Account revocation or permission change can happen while the body streams.
    actor=unsafeTestOnly?testActor:auth.current(req);
    try{
      if(publicDemo&&path==='/api/demo-login'){
       const result=auth.demoLogin(input.mode);
       return reply(200,{user:result.user,publicDemo},'application/json',{'Set-Cookie':cookie(result.token,secureCookies)});
      }
      if(path==='/api/setup'||path==='/api/login'){
       const remote=req.socket.remoteAddress,local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote)&&/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host||'');
       const result=path==='/api/setup'?auth.signup(input,local):auth.login(input,remote);
       return reply(200,{user:result.user},'application/json',{'Set-Cookie':cookie(result.token,secureCookies)});
     }
     if(path==='/api/logout'){auth.logout(req);return reply(200,{ok:true},'application/json',{'Set-Cookie':'stol5_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
      if(!actor)return reply(401,{error:'Войдите в систему',needsSetup:!publicDemo&&auth.needsSetup(),publicDemo});
     if(path==='/api/mutation-status'){
       if(req.headers['x-stol5-actor']!==actor.id)return reply(409,{status:'CONFLICT',error:'Учётная запись изменилась. Войдите заново.',code:'ACTOR_CHANGED'});
       let request;try{request=parseMutation(input);}catch(e){return reply(e.status||400,{error:e.message,code:e.code||'INVALID_MUTATION'});}
       if(!(publicDemo?publicAllowed(actor,input.action):allowed(actor,input.action)))return reply(403,{error:'Недостаточно прав'});
       const current=desk.snapshot(),rows=current._mutationLedger??[],matches=rows.filter(row=>row.requestId===request.requestId);
       const response={instance:current.instance,revision:current.version};
       if(!matches.length)return reply(200,{status:'UNKNOWN',...response});
       const row=matches[0];
       // A request ID owned by another actor is indistinguishable from an
       // unknown request. This prevents the status endpoint from becoming a
       // cross-account ledger enumeration oracle.
       if(row.actorId!==actor.id)return reply(200,{status:'UNKNOWN',...response});
       if(row.fingerprint!==request.fingerprint)return reply(200,{status:'CONFLICT',...response});
       return reply(200,{status:'APPLIED',requestId:row.requestId,appliedVersion:row.appliedVersion,...response});
     }
     // Optional identity fence for the upgraded browser. Never impersonate
     // the supplied identity: compare with the current authenticated session.
     if((path==='/api/action'||path==='/api/users')&&req.headers['x-stol5-actor']!==undefined&&req.headers['x-stol5-actor']!==actor.id)
      return reply(409,{error:'Учётная запись изменилась. Войдите заново.',code:'ACTOR_CHANGED'});
     if(path==='/api/action'){
       if(typeof input?.action!=='string'||!(publicDemo?publicAllowed(actor,input.action):allowed(actor,input.action)))return reply(403,{error:'Недостаточно прав'});
       if(requireKeyedMutations&&!Object.hasOwn(input,'mutation'))return reply(428,{error:'Требуется ключевой запрос',code:'KEYED_MUTATION_REQUIRED'});
       const prepare=payload=>{
        if(payload.action==='attendance-save'){
         delete payload.subject;
         if(payload.employeeId){const subject=auth.list().find(u=>u.id===payload.employeeId);if(!subject){const e=Error('Сотрудник не найден');e.status=400;throw e;}payload.subject=subject;}
        }
        return payload;
       };
       if(Object.hasOwn(input,'mutation')){
        const result=desk.applyMutation(input,actor,prepare);
        return reply(200,{...visibleState(result.state,actor),mutationAck:result.ack});
       }
       // No ambiguous new-protocol fields on unkeyed legacy requests.
       if(Object.hasOwn(input,'requestId')||Object.hasOwn(input,'expectedInstance'))return reply(400,{error:'Некорректный протокол изменения',code:'INVALID_MUTATION'});
       return reply(200,visibleState(desk.apply(prepare(input),actor),actor));
     }
     if(path==='/api/users'){
       if(actor.role!=='owner')return reply(403,{error:'Только владелец'});
       if(publicDemo&&input.action==='add')auth.add({...input,role:'cashier'});
       else if(input.action==='add')auth.add(input);
       else if(input.action==='update')auth.update(input);
       else return reply(400,{error:'Неизвестная операция'});
       return reply(200,{users:auth.list()});
     }
    }catch(e){
     if(path==='/api/action'&&['INVALID_MUTATION','STALE_STATE','REQUEST_ID_CONFLICT','MUTATION_LEDGER_FULL','VERSION_EXHAUSTED','MUTATION_REJECTED'].includes(e.code)){
      const current=desk.snapshot();return reply(e.status||409,{error:e.message,code:e.code,version:current.version,instance:current.instance});
     }
     return reply(e.status||409,{error:e.message});
    }
   }
   return reply(404,{error:'Страница не найдена'});
  }catch{reply(500,{error:'Ошибка сервера'});}
 });
}

// Experimental storage uses a dedicated directory outside the source tree.
// No existing JSON dataset is an implicit input or migration source.
function sqlitePaths(env) {
 const explicit=(value,label)=>{if(!value?.trim())throw Error(label+' обязателен для SQLite');return resolve(value);};
 const db=explicit(env.STOL5_SQLITE_PATH,'STOL5_SQLITE_PATH'),users=explicit(env.STOL5_USERS,'STOL5_USERS');
 const root=realpathSync(fileURLToPath(new URL('.',import.meta.url)));
 const dir=realpathSync(dirname(db));
 const userDir=realpathSync(dirname(users));
 const key=p=>process.platform==='win32'?p.toLowerCase():p;
 const rel=relative(key(root),key(dir));
 if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw Error('SQLite требует отдельный каталог вне проекта');
 if(key(dir)!==key(userDir))throw Error('SQLite и STOL5_USERS должны быть в одном отдельном каталоге');
 const dbPath=join(dir,basename(db)),userPath=join(dir,basename(users));
 if(!/\.sqlite$/i.test(dbPath)||!/\.json$/i.test(userPath))throw Error('Требуются файлы .sqlite и .json');
 const names=[basename(dbPath),basename(userPath),basename(userPath)+'.tmp',basename(dbPath)+'-journal'];
 if(new Set(names.map(key)).size!==names.length)throw Error('Конфликт путей SQLite');
 const entries=readdirSync(dir);
 if(entries.some(name=>!names.map(key).includes(key(name))))throw Error('SQLite требует выделенный каталог');
 const present=path=>{try{const st=lstatSync(path);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error('Недопустимый путь SQLite: '+path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 const existed=present(dbPath),hasUsers=present(userPath);
 present(userPath+'.tmp');present(dbPath+'-journal');
 if(!existed&&entries.length)throw Error('Новая база SQLite требует пустой каталог');
 if(env.STOL5_DATA?.trim())throw Error('STOL5_DATA не используется в SQLite; удалите переменную');
 return {dbPath,userPath,existed,hasUsers};
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const host=process.env.HOST||'127.0.0.1'; const port=Number(process.env.PORT||3000);
 const mode=process.env.STOL5_STORAGE??'json';
 if(!['json','sqlite'].includes(mode))throw Error('Неизвестный STOL5_STORAGE');
 const sqliteMode=mode==='sqlite';
 const flag=name=>['1','true','yes'].includes(String(process.env[name]??'').toLowerCase());
 let storage,revision=0;
 try{
  let initial,authFile;
  const file=resolve(process.env.STOL5_DATA||fileURLToPath(new URL('./stol5-data.json',import.meta.url)));
  if(sqliteMode){
   if(host!=='127.0.0.1')throw Error('SQLite экспериментальный режим: только 127.0.0.1');
   const paths=sqlitePaths(process.env);
   const {createSqliteStorage}=await import('./storage.mjs');
   storage=createSqliteStorage(paths.dbPath,{create:!paths.existed});
   ({state:initial,revision}=storage.load());
   authFile=paths.userPath;
   if(initial?.version>0&&!paths.hasUsers)throw Error('Для существующей базы SQLite отсутствует файл пользователей');
  }else{
   authFile=resolve(process.env.STOL5_USERS||fileURLToPath(new URL('./stol5-users.json',import.meta.url)));
   try{initial=JSON.parse(readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
   if(!initial&&flag('STOL5_DEMO_SEED')){
    initial=JSON.parse(readFileSync(fileURLToPath(new URL('./stol5-data.demo.json',import.meta.url)),'utf8'));
    authFile=fileURLToPath(new URL('./stol5-users.demo.json',import.meta.url));
   }
  }
  const desk=createDesk({initial,persist(state){
   const {menu,catalog,menuGroups,translations,...local}=state;
   if(storage){revision=storage.save(local,revision);return;}
   try{writeFileSync(file+'.tmp',JSON.stringify(local),'utf8');renameSync(file+'.tmp',file);}
   catch(e){console.error(e);throw Error('Не удалось сохранить данные');}
  }});
  const auth=createAuth({file:authFile});
  if(storage&&!initial){const {menu,catalog,menuGroups,translations,...local}=desk.snapshot();revision=storage.save(local,revision);}
   const running=createServer(desk,{auth,publicDemo:flag('STOL5_PUBLIC_DEMO'),requireKeyedMutations:flag('STOL5_REQUIRE_KEYED_MUTATIONS'),requireOrigin:flag('STOL5_REQUIRE_ORIGIN'),secureCookies:flag('STOL5_SECURE_COOKIES')});
  running.once('error',error=>{storage?.close();console.error(error);process.exitCode=1;});
  running.listen(port,host,()=>console.log('Стол 5: http://'+host+':'+running.address().port+'  |  V11A · ДЕМО'));
  if(storage){
   let closing=false;
   const close=()=>{if(closing)return;closing=true;running.close(()=>storage.close());};
   process.once('SIGINT',close);process.once('SIGTERM',close);
  }
 }catch(error){storage?.close();throw error;}
}
