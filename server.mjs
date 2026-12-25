import http from 'node:http';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { analyzeBusiness } from './analytics.mjs';
import { createDesk } from './desk.mjs';
import { createAuth, allowed } from './auth.mjs';
const assets={'/':['index.html','text/html'], '/style.css':['style.css','text/css'], '/polish.css':['polish.css','text/css'], '/app.js':['app.js','text/javascript']};
const testActor={id:'test',login:'test',name:'Test',role:'owner',refund:true,active:true};
const visibleState=(state,actor)=>{
 const attendance=(state.attendance||[]).filter(r=>actor.role==='owner'||r.personId===actor.id);
 if(actor.role==='waiter'){const {shifts,currentShiftId,...rest}=state;return {...rest,attendance,actor};}
 return {...state,attendance,actor,...(actor.role==='owner'?{analytics:analyzeBusiness(state)}:{})};
};
const cookie=token=>'stol5_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200';
export function createServer(desk=createDesk(),{auth=createAuth(),unsafeTestOnly=false}={}){
 return http.createServer(async(req,res)=>{
  const reply=(status,data,type='application/json',headers={})=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(type==='application/json'?JSON.stringify(data):data)};
  try{
   const url=new URL(req.url,'http://localhost'),path=url.pathname;
   if(req.method==='GET'&&Object.hasOwn(assets,path)){
    let [file,type]=assets[path];return reply(200,await readFile(new URL('./public/'+file,import.meta.url), 'utf8'),type);
   }
   if(!path.startsWith('/api/'))return reply(404,{error:'Страница не найдена'});
   const actor=unsafeTestOnly?testActor:auth.current(req);
   if(req.method==='GET'){
    if(path==='/api/version')return reply(200,{build:'V11A',apiRevision:25});
    if(path==='/api/session')return reply(200,{user:actor,needsSetup:!unsafeTestOnly&&auth.needsSetup()});
    if(!actor)return reply(401,{error:'Войдите в систему',needsSetup:auth.needsSetup()});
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
    if(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host&&req.headers.origin!=='https://'+req.headers.host)return reply(403,{error:'Недопустимый источник запроса'});
    if(req.headers['content-type']!=='application/json')return reply(415,{error:'Требуется JSON'});
    let body=''; for await(const part of req){body+=part;if(body.length>96000)return reply(413,{error:'Запрос слишком большой'});}
    let input;try{input=JSON.parse(body);}catch{return reply(400,{error:'Некорректный JSON'});}
    try{
     if(path==='/api/setup'||path==='/api/login'){
       const remote=req.socket.remoteAddress,local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote)&&/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host||'');
       const result=path==='/api/setup'?auth.signup(input,local):auth.login(input,remote);
       return reply(200,{user:result.user},'application/json',{'Set-Cookie':cookie(result.token)});
     }
     if(path==='/api/logout'){auth.logout(req);return reply(200,{ok:true},'application/json',{'Set-Cookie':'stol5_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
     if(!actor)return reply(401,{error:'Войдите в систему',needsSetup:auth.needsSetup()});
     if(path==='/api/action'){
       if(typeof input?.action!=='string'||!allowed(actor,input.action))return reply(403,{error:'Недостаточно прав'});
       if(input.action==='attendance-save'){delete input.subject;if(input.employeeId){const subject=auth.list().find(u=>u.id===input.employeeId);if(!subject)return reply(400,{error:'Сотрудник не найден'});input.subject=subject;}}
       return reply(200,visibleState(desk.apply(input,actor),actor));
     }
     if(path==='/api/users'){
       if(actor.role!=='owner')return reply(403,{error:'Только владелец'});
       if(input.action==='add')auth.add(input);else if(input.action==='update')auth.update(input);else return reply(400,{error:'Неизвестная операция'});
       return reply(200,{users:auth.list()});
     }
    }catch(e){return reply(e.status||409,{error:e.message});}
   }
   return reply(404,{error:'Страница не найдена'});
  }catch{reply(500,{error:'Ошибка сервера'});}
 });
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const host=process.env.HOST||'127.0.0.1'; const port=Number(process.env.PORT||3000);
 const file=resolve(process.env.STOL5_DATA||fileURLToPath(new URL('./stol5-data.json',import.meta.url)));
 const authFile=resolve(process.env.STOL5_USERS||fileURLToPath(new URL('./stol5-users.json',import.meta.url)));
 let initial;
 try{initial=JSON.parse(readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const desk=createDesk({initial,persist(state){
   try{const {menu,catalog,menuGroups,translations,...local}=state;writeFileSync(file+'.tmp',JSON.stringify(local),'utf8');renameSync(file+'.tmp',file);}
   catch(e){console.error(e);throw Error('Не удалось сохранить данные');}
 }});
 createServer(desk,{auth:createAuth({file:authFile})}).listen(port,host,()=>console.log('Стол 5: http://'+host+':'+port+'  |  V11A · ДЕМО'));
}
