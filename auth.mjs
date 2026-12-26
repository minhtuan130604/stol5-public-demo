import {randomBytes,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
const fail=(msg,code=400)=>{const e=Error(msg);e.status=code;throw e;};
const publicUser=u=>({id:u.id,login:u.login,name:u.name,role:u.role,refund:!!u.refund,active:u.active});
const roles=['owner','manager','cashier','waiter'];
const knownActions=new Set([
 'attendance-save','attendance-start','attendance-end',
 'shift-open','shift-expense','shift-close',
 'discount-settings','discount-apply',
 'menu-save','menu-toggle',
 'delivery-add','delivery-ready',
 'table-add','table-remove','physical-split','table-transfer','table-merge','cancel-sent',
 'refund','add','remove','service-all','service-many','service','notes','send','start','cash-pay','finish'
]);
const loginKey=v=>typeof v==='string'?v.trim().toLowerCase():'';
function validateLogin(v){const l=loginKey(v);if(!/^[a-z0-9._-]{3,30}$/.test(l))fail('Логин: 3–30 латинских букв, цифр или ._-');return l;}
function validateName(v){if(typeof v!=='string'||!v.trim()||v.trim().length>60||/[\x00-\x1f]/.test(v))fail('Введите имя сотрудника');return v.trim();}
function hashPassword(p){if(typeof p!=='string'||p.length<8||p.length>128)fail('Пароль: от 8 до 128 символов');const salt=randomBytes(16).toString('hex');return {salt,hash:scryptSync(p,salt,64).toString('hex')};}
function validPassword(p,u){if(typeof p!=='string'||p.length>128||!u)return false;return timingSafeEqual(scryptSync(p,u.salt,64),Buffer.from(u.hash,'hex'));}
export function createAuth({file,now=Date.now}={}){
 let users=[];if(file)try{users=JSON.parse(readFileSync(file,'utf8'));if(!Array.isArray(users))throw Error('Invalid account file');}catch(e){if(e.code!=='ENOENT')throw e;}
 const sessions=new Map(), failures=new Map();
 function save(next){if(file){writeFileSync(file+'.tmp',JSON.stringify(next),'utf8');renameSync(file+'.tmp',file);}users=next;}
 function issue(u){const token=randomBytes(32).toString('hex');sessions.set(token,{id:u.id,until:now()+12*3600*1000});return {token,user:publicUser(u)};}
 function tokenOf(req){return /(?:^|;\s*)stol5_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];}
 return {
  needsSetup:()=>users.length===0,
  current(req){let token=tokenOf(req),s=sessions.get(token);if(!s||s.until<=now()){if(token)sessions.delete(token);return null;}const u=users.find(x=>x.id===s.id&&x.active);return u?publicUser(u):null;},
  signup(input,local){if(!local||users.length)fail('Первичная настройка доступна только на компьютере кассы',403);const u={id:randomUUID(),login:validateLogin(input.login),name:validateName(input.name),role:'owner',refund:true,active:true,...hashPassword(input.password)};save([u]);return issue(u);},
  login(input,ip){const key=loginKey(input.login),time=now(),bucket=failures.get(ip)||{count:0,until:time+60000};if(bucket.until<=time){bucket.count=0;bucket.until=time+60000;}if(bucket.count>=10)fail('Слишком много попыток. Попробуйте через минуту.',429);
   const u=users.find(x=>x.login===key&&x.active);if(!validPassword(input.password,u)){bucket.count++;failures.set(ip,bucket);fail('Неверный логин или пароль',401);}failures.delete(ip);return issue(u);},
  logout(req){sessions.delete(tokenOf(req));},
  demoLogin(mode){
   const user=mode==='admin'
    ?{id:'public-demo-admin',login:'public-admin',name:'Демо · Администратор',role:'owner',refund:true,active:true}
    :mode==='kassa'
     ?{id:'public-demo-kassa',login:'public-kassa',name:'Демо · Касса',role:'cashier',refund:true,active:true}
     :null;
   if(!user)fail('Неизвестный режим демо',400);
   if(!users.some(x=>x.id===user.id))users.push(user);
   return issue(user);
  },
  list(){return users.map(publicUser);},
  add(input){const login=validateLogin(input.login);if(users.some(u=>u.login===login))fail('Логин уже занят',409);if(!roles.includes(input.role)||input.role==='owner')fail('Неверная роль');const u={id:randomUUID(),login,name:validateName(input.name),role:input.role,refund:input.refund!==false,active:true,...hashPassword(input.password)};save([...users,u]);return publicUser(u);},
  update(input){const u=users.find(x=>x.id===input.id);if(!u||u.role==='owner')fail('Владельца нельзя изменить здесь',403);if(typeof input.active!=='boolean'||typeof input.refund!=='boolean')fail('Некорректные права');const next={...u,active:input.active,refund:input.refund,...(input.password?hashPassword(input.password):{})};save(users.map(x=>x.id===u.id?next:x));for(const [token,s] of sessions)if(s.id===u.id)sessions.delete(token);return publicUser(next);}
 };
}
export function allowed(actor,action){
 if(!actor||!knownActions.has(action))return false;
 if(action==='attendance-save')return actor.role==='owner';
 if(action==='attendance-start'||action==='attendance-end')return true;
 if(action.startsWith('shift-'))return ['owner','manager','cashier'].includes(actor.role);
 if(action==='discount-settings')return actor.role==='owner';
 if(action.startsWith('menu-'))return actor.role==='owner';
 if(action==='table-add'||action==='table-remove')return ['owner','manager'].includes(actor.role);
 if(action==='physical-split')return ['owner','manager','waiter'].includes(actor.role);
 if(action==='refund')return actor.role==='owner'||actor.refund===true;
 return true;
}
export const isKnownAction=action=>knownActions.has(action);
const publicKassaActions=new Set([
 'attendance-start','attendance-end','shift-open','shift-expense','shift-close',
 'delivery-add','delivery-ready','table-add','table-remove','physical-split','table-transfer','table-merge','cancel-sent',
 'refund','discount-apply','add','remove','service-all','service-many','service','notes','send','start','cash-pay','finish'
]);
export function publicAllowed(actor,action){
 if(!actor||!knownActions.has(action))return false;
 if(actor.role==='owner')return true;
 return actor.role==='cashier'&&publicKassaActions.has(action);
}
