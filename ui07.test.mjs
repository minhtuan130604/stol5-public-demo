import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {once} from 'node:events';
import {createDesk} from './desk.mjs';
import {createServer} from './server.mjs';
import {appSource,uiContext,mockState,mockActor,response} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));

async function session(id){
 const actor={...mockActor,id},desk=createDesk(),sent=[];
 const dialog={showModal(){this.open=true},close(){this.open=false}},root={querySelector:()=>null};
 const nodes={'#app':root,'#admin-dialog':dialog,'#connection':{},'#toast':{}};
 const users=[actor,{id:'k',name:'Demo',login:'test-k',role:'cashier',active:true}];
 const ctx=uiContext({document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener(){}},
  location:{hash:'#tables'},window:{scrollTo(){}},history:{replaceState(){}},setInterval:()=>0,setTimeout:()=>0,
  fetch:async(path,options)=>{
   if(path==='/api/state')return response(mockState(desk,actor));
   assert.equal(path,'/api/users');
   if(options.body)sent.push(JSON.parse(options.body));
   return response({users});
  }},{floor:false});
 runInNewContext(source+'\nglobalThis.ui={staffEditor,submitStaff,list:async()=>{adminTab="staff";await loadStaff();return adminPage()}};',ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const add=role=>ctx.ui.submitStaff({dataset:{id:''},elements:{role,name:{value:'Demo'},login:{value:'demo'},password:{value:'test-only'},refund:{checked:true}}});
 return {ui:ctx.ui,dialog,sent,add};
}
test('UI07 demo already signed in shows exact Admin and Kassa labels and submits cashier without a selector',async()=>{
 const {ui,dialog,sent,add}=await session('public-demo-admin');
 const list=await ui.list();
 assert.match(list,/role-owner">Администратор</);
 assert.match(list,/role-cashier">Касса</);
 ui.staffEditor('k');
 assert.match(dialog.innerHTML,/test-k · Касса/);
 ui.staffEditor();
 assert.match(dialog.innerHTML,/Роль · <strong>Касса/);
 assert.doesNotMatch(dialog.innerHTML,/name="role"|Официант|Менеджер/);
 await add();
 assert.equal(sent[0].role,'cashier');
});
test('UI07 internal owner retains staff role selector and chosen role',async()=>{
 const {ui,dialog,sent,add}=await session('private-owner');
 assert.match(await ui.list(),/role-owner">Владелец</);
 ui.staffEditor();
 for(const role of ['waiter','cashier','manager'])assert.ok(dialog.innerHTML.includes('option value="'+role+'"'));
 await add({value:'manager'});
 assert.equal(sent[0].role,'manager');
});
test('UI07 public API saves new staff as cashier even if a different role is requested',async t=>{
 const server=createServer(createDesk(),{publicDemo:true,requireOrigin:true}).listen(0,'127.0.0.1');
 t.after(()=>server.close());await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const post=(path,input,headers={})=>fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
 const login=await post('/api/demo-login',{mode:'admin'});
 assert.equal(login.status,200);
 const headers={cookie:login.headers.get('set-cookie').split(';')[0],'X-Stol5-Actor':'public-demo-admin'};
 for(const role of ['cashier','manager']){
  const name='demo'+role;
  const r=await post('/api/users',{action:'add',role,login:name,name,password:'synthetic-123'},headers);
  assert.equal(r.status,200);
  assert.equal((await r.json()).users.find(u=>u.login===name).role,'cashier');
 }
});
