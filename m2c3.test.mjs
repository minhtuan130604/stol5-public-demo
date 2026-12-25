import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { appSource,uiContext, response } from './ui-test-helpers.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from './server.mjs';
import { createAuth } from './auth.mjs';
import { skus } from './menu.mjs';

const owner={login:'m3owner',name:'M3 Owner',password:'synthetic-pass-1'};
const waiter={login:'m3waiter',name:'M3 Waiter',password:'synthetic-pass-2',role:'waiter',refund:true};
const cashierA={login:'m3cashier-a',name:'M3 Cashier A',password:'synthetic-pass-3',role:'cashier',refund:true};
const cashierB={login:'m3cashier-b',name:'M3 Cashier B',password:'synthetic-pass-4',role:'cashier',refund:true};
const waiterB={login:'m3waiter-b',name:'M3 Waiter B',password:'synthetic-pass-5',role:'waiter',refund:true};
const noRefund={login:'m3no-refund',name:'M3 No Refund',password:'synthetic-pass-6',role:'cashier',refund:false};
const dish=skus[0].id;
const table=(s,id=5)=>s.tables.find(t=>t.id===id);
const mutation=(s,action,extra={})=>({action,table:5,...extra,mutation:{protocol:1,requestId:randomUUID(),expectedVersion:s.version,expectedInstance:s.instance}});

function client(base){
  let cookie='';
  return async(path,body,expected=null)=>{
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',cookie},signal:AbortSignal.timeout(5000),...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await response.json();
    const next=response.headers.get('set-cookie');if(next)cookie=next.split(';')[0];
    if(expected!==null)assert.equal(response.status,expected,path+': '+JSON.stringify(data));
    return {status:response.status,data};
  };
}
async function harness(fn){
  const server=createServer(undefined,{auth:createAuth()});
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const base='http://127.0.0.1:'+server.address().port;
    const request=client(base);await request('/api/setup',owner,200);await fn({base,request});
  }finally{server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));}
}
async function addUsers(request){for(const user of [waiter,waiterB,cashierA,cashierB,noRefund])await request('/api/users',{action:'add',...user},200);}
async function login(base,user){const c=client(base);await c('/api/login',user,200);return c;}
const state=async c=>(await c('/api/state',undefined,200)).data;
const act=async(c,p,expected=200)=>(await c('/api/action',p,expected)).data;

test('independent waiters have one winner for the same order revision and preserve portion IDs',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const a=await login(base,waiter),b=await login(base,waiterB);
    const before=await state(a),p1=mutation(before,'add',{dish}),p2=mutation(before,'add',{dish:skus[1].id});
    const results=await Promise.all([a('/api/action',p1),b('/api/action',p2)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    const latest=await state(a);assert.equal(table(latest).items.length,1);
    assert.equal(results.find(x=>x.status===409).data.code,'STALE_STATE');
    const item=table(latest).items[0];assert.match(item.id,/^[a-f0-9-]{36}$/);
    const won=results.findIndex(x=>x.status===200),winner=[a,b][won],loser=[b,a][won],payload=[p1,p2][won];
    assert.equal(item.dish,payload.dish);
    const replay=await winner('/api/action',payload,200);assert.equal(replay.data.mutationAck.replayed,true);assert.equal(table(replay.data).items[0].id,item.id);
    const wrongActor=await loser('/api/action',payload,409);assert.equal(wrongActor.data.code,'REQUEST_ID_CONFLICT');
    assert.equal((await state(a)).version,latest.version);
  });
});

test('waiter changes invalidate an older cashier selection, refreshed payment has exact total',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const waiterClient=await login(base,waiter),cashier=await login(base,cashierA);
    let s=await act(waiterClient,mutation(await state(waiterClient),'add',{dish}));s=await act(waiterClient,mutation(s,'send'));
    const oldCashier=await state(cashier),item=table(oldCashier).items[0];
    s=await act(waiterClient,mutation(s,'add',{dish:skus[1].id}));s=await act(waiterClient,mutation(s,'send'));
    const stalePay=mutation(oldCashier,'cash-pay',{ids:[item.id],received:item.price,expectedAmount:item.price});
    const rejected=await cashier('/api/action',stalePay);assert.equal(rejected.status,409);assert.equal(rejected.data.code,'STALE_STATE');
    const fresh=await state(cashier),freshItem=table(fresh).items.find(x=>x.id===item.id);
    const paid=await act(cashier,mutation(fresh,'cash-pay',{ids:[freshItem.id],received:freshItem.price,expectedAmount:freshItem.price}));
    assert.equal(paid.receipts.length,1);assert.equal(paid.receipts[0].amount,freshItem.price);assert.deepEqual(paid.receipts[0].lines.map(x=>x.id),[freshItem.id]);
  });
});

test('two independent cashiers compete for the same portion without duplicate receipts',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const waiterClient=await login(base,waiter),a=await login(base,cashierA),b=await login(base,cashierB);
    let s=await act(waiterClient,mutation(await state(waiterClient),'add',{dish}));s=await act(waiterClient,mutation(s,'send'));
    const before=await state(a),item=table(before).items[0];
    const payA=mutation(before,'cash-pay',{ids:[item.id],received:item.price,expectedAmount:item.price});
    const payB={...payA,mutation:{...payA.mutation,requestId:randomUUID()}};
    const pays=await Promise.all([a('/api/action',payA),b('/api/action',payB)]);
    assert.deepEqual(pays.map(x=>x.status).sort(),[200,409]);
    const paid=pays.find(x=>x.status===200).data;assert.equal(paid.receipts.length,1);assert.equal(paid.receipts[0].lines.length,1);
    const fresh=await state(a);const discount=mutation(fresh,'discount-apply',{orderId:table(fresh).orderId,expectedVersion:fresh.version,scope:'all',ids:[item.id],percent:10,preset:'custom',reason:'QA'});
    const rejectedDiscount=await b('/api/action',discount);assert.equal(rejectedDiscount.status,409);assert.equal(rejectedDiscount.data.code,'MUTATION_REJECTED');
    const final=await state(a);assert.equal(final.receipts.length,1);assert.equal(final.receipts[0].amount,item.price);
  });
});

test('concurrent physical split and order change has one winner and no duplicate kitchen ticket',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const waiterClient=await login(base,waiter),other=await login(base,waiterB);
    let s=await act(waiterClient,mutation(await state(waiterClient),'add',{dish}));s=await act(waiterClient,mutation(s,'add',{dish}));s=await act(waiterClient,mutation(s,'send'));
    const before=await state(waiterClient),source=table(before),ids=source.items.map(x=>x.id);
    const split=mutation(before,'physical-split',{orderId:source.orderId,ids:[ids[0]],target:6,targetOrderId:null,expectedSourceTotal:source.items.reduce((n,x)=>n+x.price,0),expectedTargetTotal:0,expectedMovedTotal:source.items[0].price});
    const move={...mutation(before,'table-transfer',{orderId:source.orderId,target:6,targetOrderId:null}),mutation:{...split.mutation,requestId:randomUUID()}};
    const results=await Promise.all([waiterClient('/api/action',split),other('/api/action',move)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    assert.equal(results.find(x=>x.status===409).data.code,'STALE_STATE');
    const latest=await state(waiterClient);assert.equal(latest.tickets.filter(x=>x.kind==='split'||x.kind==='move').length,1);
    const allIds=latest.tables.flatMap(t=>t.items.map(x=>x.id));assert.deepEqual(allIds.sort(),ids.sort());
  });
});

test('discount and payment from separate cashier sessions race against the same revision',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const a=await login(base,cashierA),b=await login(base,cashierB);
    let s=await act(request,mutation(await state(request),'add',{dish}));s=await act(request,mutation(s,'send'));
    const before=await state(a),item=table(before).items[0];
    const discount=mutation(before,'discount-apply',{orderId:table(before).orderId,expectedVersion:before.version,scope:'all',ids:[item.id],percent:15,preset:'custom',reason:'QA'});
    const pay=mutation(before,'cash-pay',{ids:[item.id],received:item.price,expectedAmount:item.price});
    const results=await Promise.all([a('/api/action',discount),b('/api/action',pay)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    assert.equal(results.find(x=>x.status===409).data.code,'STALE_STATE');
    let fresh=await state(b);assert.equal(fresh.version,before.version+1);
    const amount=item.price-Math.round(item.price*15/100);
    if(results[0].status===200){
      assert.equal(fresh.receipts.length,0);assert.equal(table(fresh).items[0].id,item.id);
      assert.equal(table(fresh).items[0].price,amount);
      fresh=await act(b,mutation(fresh,'cash-pay',{ids:[item.id],received:amount,expectedAmount:amount}));
    }
    assert.equal(fresh.receipts.length,1);assert.equal(fresh.receipts[0].amount,results[0].status===200?amount:item.price);
    assert.deepEqual(fresh.receipts[0].lines.map(x=>x.id),[item.id]);
  });
});

test('simultaneous refunds settle one time and preserve immutable receipt totals and permissions',async()=>{
  await harness(async({base,request})=>{
    await addUsers(request);const a=await login(base,waiter),b=await login(base,cashierA),denied=await login(base,noRefund);
    let s=await act(request,mutation(await state(request),'add',{dish}));s=await act(request,mutation(s,'add',{dish}));s=await act(request,mutation(s,'send'));
    const items=table(s).items,amount=items.reduce((n,x)=>n+x.price,0);
    s=await act(request,mutation(s,'cash-pay',{ids:items.map(x=>x.id),received:amount,expectedAmount:amount}));
    const originalReceipt=structuredClone(s.receipts[0]),order=s.orders[0],line=order.lines[0],other=order.lines[1],before=await state(a);
    const r1=mutation(before,'refund',{id:order.id,ids:[line.id],reason:'QA'}),r2={...r1,mutation:{...r1.mutation,requestId:randomUUID()}};
    const results=await Promise.all([a('/api/action',r1),b('/api/action',r2)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    assert.equal(results.find(x=>x.status===409).data.code,'STALE_STATE');
    const final=await state(request);assert.equal(final.orders[0].refunds.length,1);assert.deepEqual(final.receipts[0],originalReceipt);
    // Check an eligible, not-yet-refunded portion so domain rejection cannot hide missing authorization.
    assert.equal((await state(denied)).actor.refund,false);
    const forbidden=await denied('/api/action',mutation(final,'refund',{id:order.id,ids:[other.id],reason:'QA denied'}));
    assert.equal(forbidden.status,403);
    const unchanged=await state(request);assert.equal(unchanged.version,final.version);assert.equal(unchanged.orders[0].refunds.length,1);
    const allowed=await act(b,mutation(unchanged,'refund',{id:order.id,ids:[other.id],reason:'QA allowed'}));
    assert.equal(allowed.orders[0].refunds.length,2);assert.deepEqual(allowed.receipts[0],originalReceipt);
  });
});

async function persistedServer(dir,mode){
  const env={...process.env,HOST:'127.0.0.1',PORT:'0',STOL5_STORAGE:mode,STOL5_USERS:join(dir,'users.json')};
  delete env.STOL5_DATA;delete env.STOL5_SQLITE_PATH;
  if(mode==='sqlite')env.STOL5_SQLITE_PATH=join(dir,'desk.sqlite');else env.STOL5_DATA=join(dir,'desk.json');
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>output+=x);
  const exited=new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject);});
  // Attach a rejection handler immediately even when readiness is still polling.
  void exited.catch(()=>{});
  async function stop(){
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    let timer;try{await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Child exit timeout')),5000);})]);}finally{clearTimeout(timer);}
  }
  try{
    for(let i=0;i<200;i++){
      if(child.exitCode!==null||child.signalCode!==null)throw Error('Server exited: '+output);
      const m=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if(m){const base='http://127.0.0.1:'+m[1];const r=await fetch(base+'/api/version',{signal:AbortSignal.timeout(3000)});if(r.ok){await r.text();return {base,stop};}}
      await new Promise(r=>setTimeout(r,30));
    }
    throw Error(output||'Server did not start');
  }catch(e){await stop();throw e;}
}
for(const mode of ['json','sqlite'])test(mode+' persistence: two cashier race, discarded acknowledgement, disconnect and replay after process restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'stol5-m2c3-'));let running;
  try{
    running=await persistedServer(dir,mode);let base=running.base,ownerClient=client(base);
    await ownerClient('/api/setup',owner,200);await addUsers(ownerClient);
    const w=await login(base,waiter),a=await login(base,cashierA),b=await login(base,cashierB);
    let s=await act(w,mutation(await state(w),'add',{dish}));s=await act(w,mutation(s,'send'));
    const item=table(s).items[0],before=await state(a);
    const pay=mutation(before,'cash-pay',{ids:[item.id],received:item.price,expectedAmount:item.price}),pay2={...pay,mutation:{...pay.mutation,requestId:randomUUID()}};
    const results=await Promise.all([a('/api/action',pay),b('/api/action',pay2)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    assert.equal(results.find(x=>x.status===409).data.code,'STALE_STATE');
    const winner=results.findIndex(x=>x.status===200),payload=[pay,pay2][winner],actor=[cashierA,cashierB][winner];
    // Simulate the client discarding the successful HTTP response; read authoritative state independently.
    const committed=await state(ownerClient),originalReceipt=structuredClone(committed.receipts[0]);
    assert.equal(committed.receipts.length,1);assert.equal(originalReceipt.amount,item.price);
    assert.deepEqual(originalReceipt.lines.map(x=>x.id),[item.id]);assert.equal(committed.tickets.length,s.tickets.length);
    await running.stop();running=null;
    await assert.rejects(a('/api/state'),/fetch|network|socket/i);
    running=await persistedServer(dir,mode);base=running.base;
    const recovered=await login(base,actor),fresh=await state(recovered);
    assert.notEqual(fresh.instance,before.instance);assert.equal(fresh.version,committed.version);
    const replay=await recovered('/api/action',payload,200);
    assert.equal(replay.data.mutationAck.replayed,true);assert.equal(replay.data.version,committed.version);
    assert.equal(replay.data.receipts.length,1);assert.deepEqual(replay.data.receipts[0],originalReceipt);
    assert.equal(replay.data.tickets.length,s.tickets.length);
    const wrong=await login(base,[cashierB,cashierA][winner]);
    assert.equal((await wrong('/api/action',payload,409)).data.code,'REQUEST_ID_CONFLICT');
    assert.equal((await state(recovered)).version,committed.version);
  }finally{if(running)await running.stop();await rm(dir,{recursive:true,force:true});}
});

// Two independent UI script contexts connected to real authenticated HTTP sessions.
// The DOM is synthetic; this tests fencing, not rendered visuals.
const uiSource=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
function scriptClient(transport){
 const root={innerHTML:'',querySelector:()=>null},nodes={'#app':root,'#toast':{},'#connection':{}};
 const modal=()=>({open:false,innerHTML:'',showModal(){this.open=true;},close(){this.open=false;},querySelector:()=>({focus(){}})});
 for(const name of ['receipt','notes','table-dialog','history-dialog','cash-dialog','variant-dialog','service-dialog','delivery-dialog','admin-dialog'])nodes['#'+name]=modal();
 const c=createContext(uiContext({document:{querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener(){}},
  window:{print(){}},location:{hash:'#floor'},history:{replaceState(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:transport}));
 runInContext(uiSource+'\n;globalThis.hooks={op,refresh,openDialog,ready:()=>syncReady,getState:()=>state};',c);
 return {hooks:c.hooks,nodes};
}
async function waitFor(fn){
 for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}
 throw Error('UI did not reach expected state');
}
test('independent HTTP-connected UI contexts fence a delayed poll and refresh after stale mutation',async()=>{
 await harness(async({base,request})=>{
  await addUsers(request);const a=await login(base,waiter),b=await login(base,waiterB);
  let hold=false,captured=false,release;
  const gate=new Promise(r=>release=r);
  const transport=(c,delay=false)=>async(p,o={})=>{
   const result=await c(p,o.body===undefined?undefined:JSON.parse(o.body));
   if(delay&&hold&&p==='/api/state'){hold=false;captured=true;await gate;}
   return response(result.data,result.status);
  };
  const ua=scriptClient(transport(a,true)),ub=scriptClient(transport(b));
  await waitFor(()=>ua.hooks.ready()&&ub.hooks.ready());
  ua.hooks.openDialog(ua.nodes['#cash-dialog']);
  hold=true;const old=ua.hooks.refresh();
  try{
   await waitFor(()=>captured);
   assert.equal(await ub.hooks.op({action:'add',dish}),true);
   assert.equal(await ua.hooks.op({action:'add',dish}),false);
   assert.equal(ua.nodes['#cash-dialog'].open,false);
   assert.equal(ua.hooks.ready(),false);
  }finally{release();await old;}
  await waitFor(()=>ua.hooks.ready()&&ua.hooks.getState().version===ub.hooks.getState().version);
  assert.equal(table(ua.hooks.getState()).items.length,1);
  assert.equal(await ua.hooks.op({action:'add',dish}),true);
  await ub.hooks.refresh();assert.equal(ub.hooks.getState().version,ua.hooks.getState().version);
  const latest=await state(request);assert.equal(table(latest).items.length,2);
  assert.equal(new Set(table(latest).items.map(x=>x.id)).size,2);
 });
});
