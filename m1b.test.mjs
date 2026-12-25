import {appSource,uiContext,mockDeskFetch} from './ui-test-helpers.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDesk} from './desk.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';
import {skus} from './menu.mjs';
const table=(s,id)=>s.tables.find(t=>t.id===id);
const total=items=>items.reduce((n,i)=>n+i.price,0);
const act=(d,action,table,extra={})=>d.apply({action,table,...extra});
const split=(d,ids,target=6,extra={})=>{const s=d.snapshot();return act(d,'physical-split',5,{orderId:table(s,5).orderId,ids,target,targetOrderId:table(s,target).orderId??null,...extra});};
const add=(d,number,dish='pho')=>act(d,'add',number,{dish});
const pay=(d,number,items)=>act(d,'cash-pay',number,{ids:items.map(i=>i.id),received:total(items),expectedAmount:total(items)});

test('M1B: partial source, occupied target, immutable receipts and exact discounts; last unpaid closes source',()=>{
 const d=createDesk({useLegacyMenu:true});
 add(d,5);add(d,5);add(d,5,'tea');add(d,6,'tea');
 act(d,'send',5);act(d,'send',6);
 let s=d.snapshot(),a=table(s,5),b=table(s,6);
 act(d,'discount-apply',5,{orderId:a.orderId,expectedVersion:s.version,scope:'all',ids:a.items.map(i=>i.id),percent:15,preset:'student',reason:'QA'});
 s=d.snapshot();b=table(s,6);act(d,'discount-apply',6,{orderId:b.orderId,expectedVersion:s.version,scope:'all',ids:b.items.map(i=>i.id),percent:10,preset:'birthday',reason:'QA'});
 a=table(d.snapshot(),5);pay(d,5,[a.items[0]]);
 s=d.snapshot();a=table(s,5);b=table(s,6);
 const paid=a.items[0],moved=a.items.slice(1),beforeReceipts=s.receipts,beforeShift=s.shifts,beforeTickets=s.tickets,oldTarget=b.items;
 assert.throws(()=>split(d,[paid.id]));
 assert.deepEqual(d.snapshot(),s);
 split(d,moved.map(i=>i.id));
 const out=d.snapshot(),target=table(out,6);
 assert.equal(table(out,5).items.length,0);
 assert.equal(target.orderId,b.orderId);assert.deepEqual(target.items,[...oldTarget,...moved]);
 assert.equal(total(target.items),total(oldTarget)+total(moved));
 assert.deepEqual(out.receipts,beforeReceipts);assert.deepEqual(out.shifts,beforeShift);
 assert.deepEqual(out.tickets.filter(t=>t.kind!=='split'),beforeTickets);
 const closed=out.orders.find(o=>o.id===a.orderId);assert.equal(closed.amount,paid.price);assert.deepEqual(closed.lines.map(i=>i.id),[paid.id]);assert.equal(closed.events.at(-1).kind,'split');assert.equal(target.events.at(-1).joinedExisting,true);
 // Removing one moved discount uses its own original price, not target allocation.
 act(d,'discount-apply',6,{orderId:target.orderId,expectedVersion:out.version,scope:'selected',ids:[moved[0].id],percent:0,reason:'QA'});
 const now=table(d.snapshot(),6);assert.deepEqual(now.items[0],oldTarget[0]);assert.equal(now.items.find(i=>i.id===moved[0].id).price,moved[0].basePrice);
 pay(d,6,now.items);assert.equal(table(d.snapshot(),6).items.length,0);assert.equal(d.snapshot().receipts.length,2);
});
test('M1B: mixed draft/sent movement, no draft in notice, destination cancel/re-send and original ticket preserved',()=>{
 const d=createDesk({useLegacyMenu:true});
 add(d,5);add(d,5);act(d,'send',5);add(d,5,'tea');add(d,6,'tea');
 const s=d.snapshot(),a=table(s,5),sent=a.items[0],draft=a.items[2];
 split(d,[sent.id,draft.id]);
 let out=d.snapshot(),b=table(out,6),notice=out.tickets[0];
 assert.equal(notice.kind,'split');assert.deepEqual(notice.lines.map(i=>i.portionId),[sent.id]);
 assert.deepEqual(out.tickets.slice(1),s.tickets);
 act(d,'cancel-sent',6,{orderId:b.orderId,ids:[sent.id],reason:'QA'});
 act(d,'send',6);out=d.snapshot();
 assert.equal(out.tickets[0].lines.reduce((n,i)=>n+i.qty,0),2);
 assert.equal(out.tickets[1].kind,'cancel');
 assert.deepEqual(out.tickets.find(t=>t.id===s.tickets[0].id),s.tickets[0]);
 assert.equal(table(out,6).items.find(i=>i.id===draft.id).kitchen,'sent');
});
test('M1B: source partial remains open, target identity/price stale and pending/paid targets rejected atomically',()=>{
 const d=createDesk({useLegacyMenu:true});
 for(let i=0;i<3;i++)add(d,5);add(d,6);add(d,6);
 act(d,'send',5);act(d,'send',6);
 pay(d,5,[table(d.snapshot(),5).items[0]]);
 let s=d.snapshot(),id=table(s,5).items[1].id;
 for(const extra of [{targetOrderId:null},{expectedTargetTotal:1},{expectedMovedTotal:1},{expectedSourceTotal:1}]){
  assert.throws(()=>split(d,[id],6,extra));assert.deepEqual(d.snapshot(),s);
 }
 act(d,'start',6,{method:'card',ids:[table(s,6).items[0].id]});
 s=d.snapshot();assert.throws(()=>split(d,[id]));assert.deepEqual(d.snapshot(),s);
 act(d,'finish',6,{id:table(s,6).sales[0].id,status:'paid'});
 s=d.snapshot();assert.throws(()=>split(d,[id]));assert.deepEqual(d.snapshot(),s);
 split(d,[id],4);const out=d.snapshot();assert.equal(table(out,5).items.length,2);assert.equal(table(out,4).items[0].id,id);assert.deepEqual(out.receipts,s.receipts);
});
test('M1B: destination capacity and failed persistence leave state unchanged',()=>{
 let fail=false;const d=createDesk({useLegacyMenu:true,persist(){if(fail)throw Error('synthetic disk failure');}});
 add(d,5);add(d,5);add(d,5);add(d,6);
 let s=d.snapshot(),ids=table(s,5).items.map(i=>i.id);
 fail=true;assert.throws(()=>split(d,[ids[0]]),/synthetic disk/);assert.deepEqual(d.snapshot(),s);fail=false;
 const full=structuredClone(s);const b=table(full,6);b.items=Array.from({length:199},(_,i)=>({...b.items[0],id:'capacity-'+i}));
 const limited=createDesk({useLegacyMenu:true,initial:full});const before=limited.snapshot();
 assert.throws(()=>split(limited,ids.slice(0,2)),/Слишком много/);assert.deepEqual(limited.snapshot(),before);
});
test('M1B: actual HTTP authorization, JSON persistence and process restart', {timeout:20000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'stol5-m1b-'));let child;
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}child=null;}
 t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
 const sock=net.createServer().listen(0,'127.0.0.1');await once(sock,'listening');const port=sock.address().port;await new Promise(r=>sock.close(r));
 const base='http://127.0.0.1:'+port,env={...process.env,PORT:String(port),HOST:'127.0.0.1',STOL5_DATA:join(dir,'data.json'),STOL5_USERS:join(dir,'users.json')};
 async function start(){child=spawn(process.execPath,['server.mjs'],{env,cwd:new URL('.',import.meta.url),stdio:['ignore','pipe','pipe']});let err='';child.stderr.on('data',v=>err+=v);child.stdout.resume();for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(err);try{const r=await fetch(base+'/api/version');if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}throw Error('server not ready '+err);}
 let cookie='';
 async function req(path,body,status=200,session=cookie){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',cookie:session},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();assert.equal(r.status,status,data.error);return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 const api=async(action,table,extra={},status=200,session=cookie)=>(await req('/api/action',{action,table,...extra},status,session)).data;
 await start();
 const owner={login:'qaowner',name:'QA Owner',password:'synthetic-pass-1'};cookie=(await req('/api/setup',owner)).cookie;
 for(const role of ['waiter','cashier'])await req('/api/users',{action:'add',role,login:'qa'+role,name:'QA '+role,password:'synthetic-pass-2'});
 for(const id of [5,5,5,6])await api('add',id,{dish:skus[0].id});
 await api('send',5);let s=(await req('/api/state')).data;let a=table(s,5),b=table(s,6);
 await api('cash-pay',5,{ids:[a.items[0].id],received:a.items[0].price,expectedAmount:a.items[0].price});
 const payload={orderId:a.orderId,target:6,targetOrderId:b.orderId,ids:[a.items[1].id]};
 const cashier=await req('/api/login',{login:'qacashier',password:'synthetic-pass-2'},200,'');
 await api('physical-split',5,payload,403,cashier.cookie);await api('physical-split',5,payload,401,'');
 const waiter=await req('/api/login',{login:'qawaiter',password:'synthetic-pass-2'},200,'');
 await api('physical-split',5,payload,200,waiter.cookie);
 s=(await req('/api/state')).data;const disk=JSON.parse(await readFile(env.STOL5_DATA,'utf8'));
 assert.deepEqual(disk.tables,s.tables);assert.deepEqual(disk.receipts,s.receipts);
 await stop();await start();cookie=(await req('/api/login',owner,200,'')).cookie;
 const restored=(await req('/api/state')).data;
 for(const key of ['tables','receipts','tickets','orders','shifts'])assert.deepEqual(restored[key],s[key]);
 assert.notEqual(restored.instance,s.instance);assert.equal(table(restored,6).items.at(-1).id,a.items[1].id);
});

test('M1B: UI handlers lock paid portions, preview destination and submit captured order identity',async()=>{
 const {runInNewContext}=await import('node:vm');const d=createDesk({useLegacyMenu:true});
 for(let i=0;i<3;i++)add(d,5);add(d,6,'tea');act(d,'send',5);
 pay(d,5,[table(d.snapshot(),5).items[0]]);
 const events={},root={innerHTML:'',querySelector:()=>null},modal=()=>({innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false},querySelector:()=>null});
 const admin=modal(),paper=modal(),historyDialog=modal(),nodes={'#app':root,'#connection':{},'#toast':{},'#admin-dialog':admin,'#receipt':paper,'#history-dialog':historyDialog};
 const requests=[];
 const globals={document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener:(k,fn)=>events[k]=fn},location:{hash:'#floor'},history:{replaceState(){}},window:{print(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:async(path,options)=>{if(options?.method==='POST')requests.push(JSON.parse(options.body));return mockDeskFetch(d,path,options);}};
 runInNewContext(appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8')),uiContext(globals));
 await new Promise(r=>setImmediate(r));
 events.click({target:{closest:()=>({dataset:{action:'order-actions'}})}});assert.match(admin.innerHTML,/data-id="split"\s*>Разделить заказ/);
 events.click({target:{closest:()=>({dataset:{action:'order-op',id:'split'}})}});assert.match(admin.innerHTML,/name="lockedUnit"[^>]+disabled/);assert.match(admin.innerHTML,/Занят/);assert.match(admin.innerHTML,/Свободен/);
 const s=d.snapshot(),a=table(s,5),b=table(s,6),unpaid=a.items.filter(i=>i.payment==='unpaid'),boxes=unpaid.map((i,n)=>({value:i.id,dataset:{price:String(i.price)},checked:n===0,disabled:false}));
 const labels=Object.fromEntries(['#split-count','#split-total','#split-source-total','#split-target-total','#split-target-info','[type=submit]'].map(k=>[k,{}]));
 const target={value:'6',dataset:{order:b.orderId,total:String(total(b.items)),count:String(b.items.length)}};
 const form={id:'order-operation',dataset:{mode:'split',table:'5',order:a.orderId,sourceTotal:String(total(unpaid)),sourcePaid:'yes'},elements:{target:{value:'6',selectedOptions:[target]}},querySelectorAll:s=>s.includes(':checked')?boxes.filter(i=>i.checked):boxes,querySelector:s=>labels[s]};
 events.change({target:{name:'target',form}});assert.equal(labels['[type=submit]'].disabled,false);assert.match(labels['#split-target-info'].textContent,/существующий заказ/);
 await events.submit({target:form,preventDefault(){}});
 assert.equal(requests.at(-1).targetOrderId,b.orderId);assert.equal(requests.at(-1).expectedMovedTotal,unpaid[0].price);assert.equal(table(d.snapshot(),6).items.length,2);
 const after=d.snapshot(),notice=after.tickets.find(t=>t.kind==='split');
 assert.match(paper.innerHTML,/Не готовить повторно/);
 events.click({target:{closest:()=>({dataset:{action:'ticket-group',id:notice.id}})}});
 assert.match(paper.innerHTML,/КОПИЯ/);assert.match(paper.innerHTML,/Не готовить повторно/);
 assert.deepEqual(d.snapshot(),after);
});
