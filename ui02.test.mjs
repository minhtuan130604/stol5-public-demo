import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createDesk} from './desk.mjs';
import {appSource,uiContext,mockDeskFetch,mockActor} from './ui-test-helpers.mjs';
const source=appSource(await readFile(new URL('./public/app.js',import.meta.url),'utf8'));
const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
const css=await readFile(new URL('./public/polish.css',import.meta.url),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
async function harness(role='owner',hash='#tables'){
 const desk=createDesk(),events={},root={innerHTML:'',querySelector:()=>null};
 const actor={...mockActor,id:role==='owner'?'public-demo-admin':role==='cashier'?'public-demo-kassa':'ui-test-waiter',role};
 const nav=['tables','kitchen','cash','more'].map(view=>({dataset:{view},setAttribute(key,value){this[key]=value;}}));
 const connection={},toast={},title={},badge={};
 const location={hash};
 const document={querySelector:s=>({'#app':root,'#connection':connection,'#toast':toast,'#workspace-name':title,'#actor-badge':badge}[s]),querySelectorAll:s=>s==='[data-view]'?nav:[],addEventListener:(k,fn)=>events[k]=fn};
 const env={document,location,history:{replaceState(a,b,v){location.hash=v}},window:{scrollTo(){}},requestAnimationFrame:cb=>cb(),setInterval:()=>0,setTimeout:()=>0,clearTimeout(){},fetch:async(path,options)=>mockDeskFetch(desk,path,options,actor)};
 runInNewContext(source,uiContext(env,{floor:false}));
 await tick();
 const click=async dataset=>{await events.click({target:{closest:()=>({dataset})}});await tick();};
 return {desk,root,nav,click,location,badge,active:()=>nav.filter(n=>n['aria-pressed']==='true').map(n=>n.dataset.view)};
}

test('UI-02 prioritizes physical hall cards; empty tables have no placeholder amount',async()=>{
 const h=await harness('cashier');
 const markup=h.root.innerHTML;
 assert.ok(markup.indexOf('class="hall-grid"')<markup.indexOf('class="hall-delivery"'));
 assert.match(markup,/hall-delivery-add[^>]*data-action="delivery-new"/);
 assert.doesNotMatch(markup,/<b>—<\/b>/);
 assert.doesNotMatch(markup,/data-action="table-manage"/);
 await h.click({action:'hall-open',id:'5'});
 assert.match(h.root.innerHTML,/order-table-bar/);
 assert.match(h.root.innerHTML,/Новый заказ/);
 assert.doesNotMatch(h.root.innerHTML,/Старый заказ/);
 const item=h.desk.snapshot().catalog.find(m=>m.variants.length===1).variants[0];
 await h.click({action:'add',id:item.id});
 assert.match(h.root.innerHTML,/Заказ №/);
 await h.click({view:'tables'});
 const card=h.root.innerHTML.match(/<button[^>]*class="hall-card occupied"[^>]*>[\s\S]*?<\/button>/)?.[0];
 assert.ok(card);assert.match(card,/Стол 05/);assert.match(card,/Открыт · 1 поз\./);assert.match(card,/₽/);
 await h.click({action:'hall-filter',id:'free'});
 assert.doesNotMatch(h.root.innerHTML,/Стол 05/);
 assert.match(h.root.innerHTML,/data-action="delivery-new"/);
 await h.click({action:'hall-filter',id:'open'});
 assert.match(h.root.innerHTML,/Стол 05/);
 assert.doesNotMatch(h.root.innerHTML,/Стол 01/);
});
test('UI-02 table management remains role-specific; order layout rules are screen-only',async()=>{
 const admin=await harness('owner');
 assert.match(admin.root.innerHTML,/hall-settings[^>]*data-action="table-manage"/);
 assert.match(css,/\.order-table-bar\.table-bar>div\.table-context:first-child\{display:flex/);
 assert.match(css,/\.order-layout \.order-side-head h2\{display:none\}/);
 assert.match(css,/min-width:761px\) and \(max-width:1080px\)/);
});
