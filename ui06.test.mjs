import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {appSource,uiContext,response} from './ui-test-helpers.mjs';
const source=await readFile(new URL('./public/app.js',import.meta.url),'utf8');
const html=await readFile(new URL('./public/index.html',import.meta.url),'utf8');
const css=await readFile(new URL('./public/polish.css',import.meta.url),'utf8');
async function authMarkup({publicDemo=false,needsSetup=false}={}){
 const root={innerHTML:'',querySelector:()=>null},nodes={'#app':root,'#connection':{},'#toast':{},'#actor-badge':{}};
 const requests=[];
 const document={querySelector:s=>nodes[s],querySelectorAll:()=>[],addEventListener(){}};
 runInNewContext(appSource(source),uiContext({document,location:{hash:''},history:{replaceState(){}},setInterval(){},setTimeout(){},clearTimeout(){},fetch:async(path,options)=>{requests.push([path,options?.method]);return response({publicDemo,needsSetup},401);}},{floor:false}));
 await new Promise(r=>setImmediate(r));
 assert.ok(requests.every(([path,method])=>path==='/api/state'&&(!method||method==='GET')),'rendering auth must not mutate');
 return root.innerHTML;
}
test('UI-06 public entry is concise and only exposes the two existing demo roles',async()=>{
 const markup=await authMarkup({publicDemo:true});
 assert.match(markup,/class="auth-shell demo-auth"/);
 assert.deepEqual([...markup.matchAll(/data-demo-mode="([^"]+)"/g)].map(m=>m[1]),['admin','kassa']);
 assert.match(markup,/Пароль не нужен/);
 assert.match(markup,/Реальные платежи не выполняются/);
 assert.doesNotMatch(markup,/id="auth-form"|RESTAURANT OPERATIONS|Локальная демо-среда/);
});
test('UI-06 internal authentication and bootstrap remain distinct from public demo',async()=>{
 const login=await authMarkup(),setup=await authMarkup({needsSetup:true});
 assert.match(login,/id="auth-form" data-mode="login"/);
 assert.match(login,/autocomplete="current-password"/);
 assert.match(setup,/id="auth-form" data-mode="setup"/);
 assert.match(setup,/autocomplete="new-password"/);
 assert.doesNotMatch(login+setup,/demo-auth|data-demo-mode/);
});
test('UI-06 dialog names resolve and all new CSS is confined to screen media',()=>{
 assert.match(html,/<dialog id="receipt" aria-label="Предпросмотр печати">/);
 assert.match(html,/<dialog id="admin-dialog" aria-labelledby="admin-title">/);
 const assignments=source.split('\n').filter(l=>l.includes('adminDialog.innerHTML='));
 assert.ok(assignments.length>=10);
 for(const a of assignments)assert.match(a,/<h2 id="admin-title">/);
 const section=css.split('/* UI-06 — shared screen finishing.')[1]?.split('*/').slice(1).join('*/');
 assert.ok(section);
 // Top-level rules must be screen-only; nested blocks stay within their media group.
 let depth=0,start=0;for(let i=0;i<section.length;i++){
  if(section[i]==='{'){if(depth++===0)assert.match(section.slice(start,i).replace(/\/\*[\s\S]*?\*\//g,'').trim(),/^@media screen(?:\s+and\s+\([^)]+\))?$/);}
  else if(section[i]==='}'){assert.ok(depth>0);if(--depth===0)start=i+1;}
 }
 assert.equal(depth,0);
 assert.match(section,/prefers-reduced-motion:reduce/);
 assert.match(section,/--touch-target:44px/);
});
