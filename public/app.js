import {createMutationJournal,JOURNAL_KEY,JournalError} from './mutation-journal.mjs';
const root=document.querySelector('#app'), receipt=document.querySelector('#receipt'), notes=document.querySelector('#notes');
const fmt=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2,minimumFractionDigits:0});
const money=n=>fmt.format(n/100);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const viLine=(name,provided='')=>{const vi=provided||state?.translations?.[name]||'';return vi?'<span class="name-vi" lang="vi">'+esc(vi)+'</span>':'';};
const searchText=s=>String(s).normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase();
const sum=items=>items.reduce((a,i)=>a+i.price,0);
const originalSum=items=>items.reduce((a,i)=>a+(i.basePrice??i.price),0);
const savedSum=items=>originalSum(items)-sum(items);
const priceMarkup=i=>i.discount?'<span class="discount-price"><del>'+money(i.basePrice)+'</del><b>'+money(i.price)+'</b><small>−'+i.discount.percent+'%</small></span>':'<b>'+money(i.price)+'</b>';
const discountSummary=items=>savedSum(items)>0?'<div class="line discount-total"><span>До скидки</span><b>'+money(originalSum(items))+'</b></div><div class="line discount-total"><span>Скидка</span><b>− '+money(savedSum(items))+'</b></div>':'';
const discountLabels={student:'Студент',birthday:'День рождения',employee:'Сотрудник'};

const names={draft:'Не отправлено',sent:'Для кухни',paid:'Оплачено',pending:'Ожидает ответа'};
const btn=(label,action,id='',cl='',disabled=false)=>'<button type="button" class="'+cl+'" data-action="'+action+'" data-id="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
const clock=at=>new Date(at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const tag=(s)=>'<span class="tag '+s+'">'+names[s]+'</span>';
let view=['tables','floor','kitchen','cash','history','report','admin','more'].includes(location.hash.slice(1))?location.hash.slice(1):'tables';
let mobileOrderTab='menu',mobileCashTab='items',hallFilter='all';
let state,table=5,category='Супы',subcat='',query='',selected=new Set(),busy=false,toastTimer;
let refreshInFlight=false,refreshQueued=false,refreshSerial=0,syncReady=false,pendingMutation=null,recoveryBroken=false,reconcileArmed=false,journalReady=false,journalForeign=false,journalBusy=false,publicDemo=false;
const requestSignal=()=>AbortSignal.timeout(7000);
const recoveryKey='stol5.pendingMutation.v1';
const oldRecoveryKey='stol5.pendingMutation';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const newRequestId=()=>{
 if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
 if(!globalThis.crypto?.getRandomValues)throw Error('Нет криптографического генератора идентификаторов');
 const b=new Uint8Array(16);globalThis.crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
};
const validVersion=v=>Number.isSafeInteger(v)&&v>=0;
const validInstance=v=>typeof v==='string'&&v.length>0;
const validState=s=>s?.apiRevision===25&&s.mutationProtocol===1&&s.mutationActorBinding===1&&s.mutationReconciliation===1&&validVersion(s.version)&&validInstance(s.instance)&&typeof s.actor?.id==='string'&&!!s.actor.id&&Array.isArray(s.tables)&&Array.isArray(s.tickets)&&Array.isArray(s.receipts)&&Array.isArray(s.orders);
const sameActor=(a,b)=>a?.actor?.id===b?.actor?.id;
const journal=createMutationJournal();
const sameEntry=(a,b)=>!!a&&!!b&&a.entryId===b.entryId&&a.actorId===b.actorId&&a.body===b.body;
function migrationError(){throw new JournalError('JOURNAL_INVALID','Проверьте старый журнал операций');}
function inspectAndMigrate(scope,actorId){
 // Legacy session records are visible only in this tab. Never delete on a
 // mismatch, parse error or failed durable write. Migration never dispatches.
 if(sessionStorage.getItem(oldRecoveryKey)!==null)migrationError();
 const raw=sessionStorage.getItem(recoveryKey);
 const current=scope.inspect();
 if(raw===null)return current;
 let legacy;try{legacy=JSON.parse(raw);}catch{migrationError();}
 if(!legacy||Object.keys(legacy).sort().join(',')!=='actorId,body'||typeof legacy.actorId!=='string'||!legacy.actorId||typeof legacy.body!=='string')migrationError();
 if(legacy.actorId!==actorId){
  // Do not surface or migrate another employee's session data.
  if(current.status==='owned')migrationError();
  return {status:'foreign'};
 }
 let entry;
 if(current.status==='empty')entry=scope.retain(legacy);
 else if(current.status==='owned'&&current.entry.actorId===legacy.actorId&&current.entry.body===legacy.body)entry=current.entry;
 else migrationError();
 // retain verifies durable read-back. Recheck both before removing legacy.
 if(!sameEntry(scope.inspect().entry,entry)||sessionStorage.getItem(recoveryKey)!==raw)migrationError();
 sessionStorage.removeItem(recoveryKey);
 if(sessionStorage.getItem(recoveryKey)!==null)migrationError();
 return {status:'owned',entry};
}
function journalView(result){
 const next=result.status==='owned'?result.entry:null;
 if(!sameEntry(pendingMutation,next))reconcileArmed=false;
 pendingMutation=next;
 journalForeign=result.status==='foreign';journalReady=true;recoveryBroken=false;journalBusy=false;
}
function journalFailure(e){
 pendingMutation=null;journalForeign=false;journalReady=false;reconcileArmed=false;
 journalBusy=e?.code==='JOURNAL_BUSY';recoveryBroken=!journalBusy;
}
function resetJournalView(){pendingMutation=null;journalForeign=false;journalReady=false;journalBusy=false;recoveryBroken=false;reconcileArmed=false;}
function journalStamp(){return JSON.stringify([journalReady,journalForeign,journalBusy,recoveryBroken,pendingMutation?.entryId??null]);}
function requireJournal(scope,actorId){
 const result=inspectAndMigrate(scope,actorId);journalView(result);return result;
}
function clearPending(scope,record){
 try{scope.clear(record);journalView({status:'empty'});return true;}
 catch(e){journalFailure(e);flash('Не удалось очистить журнал. Новые операции заблокированы.');return false;}
}
function fence(){refreshSerial++;reconcileArmed=false;}
const dialogStamps=new WeakMap();
function stamp(){return state&&{instance:state.instance,version:state.version,actorId:state.actor?.id};}
function openDialog(dialog){if(!dialog)return;dialogStamps.set(dialog,stamp());if(!dialog.open)dialog.showModal();}
function staleDialog(element){
 const d=element?.closest?.('dialog'),s=d&&dialogStamps.get(d);
 if(!s)return false;
 return !d.open||!state||s.instance!==state.instance||s.version!==state.version||s.actorId!==state.actor?.id;
}
function closeMutationDialogs(){
 let closed=false;
 for(const d of [notes,tableDialog,historyDialog,cashDialog,variantsDialog,serviceDialog,deliveryDialog,adminDialog]){
  if(d?.open){d.close();closed=true;}
 }
 return closed;
}
function cancelStaleDialog(element){
 if(!staleDialog(element))return false;
 closeMutationDialogs();flash('Данные изменились. Откройте окно заново.');return true;
}
function recoveryMarkup(){
 if(recoveryBroken)return '<section class="mutation-warning" role="alert"><strong>Журнал операций недоступен</strong><p>Новые операции заблокированы. Проверьте незавершённые операции и хранилище браузера с администратором.</p></section>';
 if(journalBusy)return '<section class="mutation-warning" role="status">Другая вкладка обрабатывает операцию. Дождитесь завершения.</section>';
 if(pendingMutation||journalForeign){
  const own=pendingMutation?.actorId===state?.actor?.id&&!journalForeign;
  return '<section class="mutation-warning" role="alert"><strong>Результат операции не подтверждён</strong><p>'+(own?'Сначала проверьте историю и состояние заказа. Новые операции заблокированы.':'В этом браузере сохранена операция другого сотрудника. Войдите под исходной учётной записью для проверки.')+'</p>'+(own?'<div class="mutation-actions">'+btn('Проверить повторно','mutation-retry','','primary',busy||!syncReady||!journalReady)+btn(reconcileArmed?'Подтвердить сверку':'Сверить вручную','mutation-reconcile','','small',busy||!syncReady||!journalReady)+'</div>'+(reconcileArmed?'<p>Подтверждаю: проверил чеки, заказ и журнал. Не отправлять сохранённую операцию заново. Это не отменяет и не подтверждает оплату в банке.</p>':''):'')+'</section>';
 }
 if(!syncReady||!journalReady)return '<section class="mutation-warning" role="status">Нет подтверждённого состояния сервера. Новые операции временно заблокированы.</section>';
 return '';
}
function applyAccepted(next){
 const {mutationAck,...clean}=next;state=clean;syncReady=true;authScreen=false;
 if(tableDialog?.open)dialogStamps.set(tableDialog,stamp());
}
const confirmedCodes=new Set(['INVALID_MUTATION','STALE_STATE','REQUEST_ID_CONFLICT','MUTATION_LEDGER_FULL','VERSION_EXHAUSTED','MUTATION_REJECTED']);
function validAck(next,record){
 if(!validState(next)||next.actor.id!==record.actorId)return false;
 const m=JSON.parse(record.body).mutation,a=next.mutationAck;
 return !!a&&a.requestId===m.requestId&&typeof a.replayed==='boolean'&&a.appliedVersion===m.expectedVersion+1&&a.appliedVersion<=next.version&&(a.replayed||next.instance===m.expectedInstance&&next.version===a.appliedVersion);
}
async function sendProtected(scope,record,retry=false){
 try{
  const r=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json','X-Stol5-Actor':record.actorId},body:record.body,signal:requestSignal()});
  const next=await r.json();
  if(r.status===401){syncReady=false;closeMutationDialogs();if(receipt?.open)receipt.close();renderLogin(!!next.needsSetup);return {kind:'unknown'};}
  if(!r.ok){
   if(!retry&&confirmedCodes.has(next?.code)&&validVersion(next.version)&&validInstance(next.instance)&&[400,409,503].includes(r.status)){
    if(clearPending(scope,record))return {kind:'rejected',message:next.error||'Операция отклонена',stale:next.code==='STALE_STATE'};
   }
   return {kind:'unknown'};
  }
  if(!validAck(next,record)||!state||state.actor?.id!==record.actorId||(next.instance===state.instance&&next.version<state.version))return {kind:'unknown'};
  if(!clearPending(scope,record))return {kind:'unknown'};
  applyAccepted(next);return {kind:'success',replayed:next.mutationAck.replayed};
 }catch{return {kind:'unknown'};}
}
function validStatus(next,record){
 if(!next||!['APPLIED','UNKNOWN','CONFLICT'].includes(next.status)||!validInstance(next.instance)||!validVersion(next.revision))return false;
 if(next.status==='APPLIED'){
  const m=JSON.parse(record.body).mutation;
  return next.requestId===m.requestId&&validVersion(next.appliedVersion)&&next.appliedVersion===m.expectedVersion+1&&next.appliedVersion<=next.revision;
 }
 return true;
}
async function retryPendingMutation(){
 if(busy||authBusy||recoveryBroken||!syncReady||!journalReady||!pendingMutation||pendingMutation.actorId!==state?.actor?.id)return false;
 const expected=pendingMutation,actorId=state.actor.id;
 busy=true;fence();
 try{
  return await journal.withExclusive(actorId,async scope=>{
   const current=requireJournal(scope,actorId);
   if(current.status!=='owned'||!sameEntry(current.entry,expected)){
    flash('Запись журнала изменилась. Проверьте её заново.');return false;
   }
   let status;
   try{
    const r=await fetch('/api/mutation-status',{method:'POST',headers:{'Content-Type':'application/json','X-Stol5-Actor':actorId},body:current.entry.body,signal:requestSignal()});
    status=await r.json();
    if(r.status===401){syncReady=false;closeMutationDialogs();renderLogin(!!status.needsSetup);return false;}
    if(!r.ok||!validStatus(status,current.entry))throw Error('status');
   }catch{syncReady=false;closeMutationDialogs();flash('Не удалось проверить результат. Сохранённая операция оставлена для сверки.');return false;}
   if(status.status!=='APPLIED'){
    closeMutationDialogs();flash(status.status==='CONFLICT'?'Операция не подтверждена из-за изменения запроса. Сохранённая запись оставлена.':'Операция не найдена в журнале. Сохранённая запись оставлена для сверки.');return false;
   }
   let authoritative;
   try{const r=await fetch('/api/state',{cache:'no-store',signal:requestSignal()});authoritative=r.ok?await r.json():null;}catch{}
   if(!validState(authoritative)||authoritative.actor.id!==actorId||authoritative.instance!==status.instance||authoritative.version<status.revision||authoritative.version<status.appliedVersion||(state?.instance===authoritative.instance&&authoritative.version<state.version)){
    syncReady=false;closeMutationDialogs();flash('Состояние сервера изменилось. Сохранённая операция оставлена для сверки.');return false;
   }
   const latest=requireJournal(scope,actorId);
   if(latest.status!=='owned'||!sameEntry(latest.entry,current.entry)){flash('Запись журнала изменилась. Проверьте её заново.');return false;}
   if(!clearPending(scope,latest.entry))return false;
   applyAccepted(authoritative);closeMutationDialogs();selected.clear();flash('Операция уже выполнена. Проверьте историю.');return true;
  });
 }catch(e){journalFailure(e);return false;}
 finally{busy=false;render();await refresh(true);}
}
async function reconcilePending(){
 if(busy||authBusy||!syncReady||!journalReady||recoveryBroken||pendingMutation?.actorId!==state?.actor?.id||!pendingMutation)return;
 const expected=pendingMutation,armed=reconcileArmed,actorId=state.actor.id;
 // Reconciliation still invalidates in-flight refreshes, while retaining the
 // two-step confirmation marker between the first and second user actions.
 busy=true;refreshSerial++;
 try{
  await journal.withExclusive(actorId,async scope=>{
   const current=requireJournal(scope,actorId);
   if(current.status!=='owned'||!sameEntry(current.entry,expected)){flash('Запись журнала изменилась. Проверьте её заново.');return;}
   if(!sameEntry(armed,current.entry)){reconcileArmed=current.entry;return;}
   // Confirm the same authenticated server state again under the lock.
   // A concurrent login via an older client cannot authorize local deletion.
   let checked;
   try{const r=await fetch('/api/state',{cache:'no-store',signal:requestSignal()});if(r.ok)checked=await r.json();}catch{}
   if(!validState(checked)||checked.actor.id!==actorId||checked.version!==state.version||checked.instance!==state.instance){
    syncReady=false;reconcileArmed=false;refreshQueued=true;flash('Данные или учётная запись изменились. Проверьте историю заново.');return;
   }
   // Explicit reconciliation only. Never resend or create a compensating sale here.
   if(clearPending(scope,current.entry)){closeMutationDialogs();selected.clear();flash('Сверка отмечена. Сохранённый запрос не отправлен.');}
  });
 }catch(e){journalFailure(e);}
 finally{busy=false;render();if(refreshQueued)void refresh(true);}
}
function clearToast(){clearTimeout(toastTimer);toastTimer=undefined;const node=document.querySelector('#toast');if(node){node.hidden=true;node.textContent='';}}
function flash(msg){clearToast();const node=document.querySelector('#toast');if(!node)return;node.textContent=msg;node.hidden=false;toastTimer=setTimeout(clearToast,3200);}
function heading(kicker,title,sub){return '<section class="intro page-intro"><div>'+(kicker?'<p class="eyebrow">'+kicker+'</p>':'')+'<h1>'+title+'</h1></div>'+(sub?'<p class="page-description">'+sub+'</p>':'')+'</section>'}
function side(title,label,html,extra=''){return '<aside class="panel side" id="order-panel"><div class="section-head"><div class="eyebrow">'+label+'</div><h2>'+title+'</h2></div>'+html+extra+'</aside>'}
const tableDialog=document.querySelector('#table-dialog'), historyDialog=document.querySelector('#history-dialog');
let tableFilter='', managing=false, historyPage=0, historyFilter='all';
const tableName=id=>'Стол '+String(id).padStart(2,'0');
const serviceControls=t=>{
 if(t.source==='yandex')return '<div class="order-mode"><b>Яндекс Еда · С собой</b></div>';
 const drafts=t.items.filter(i=>i.kitchen==='draft'),allHere=drafts.every(i=>i.service!=='away'),allAway=drafts.every(i=>i.service==='away');
 const mode=drafts.length?(allHere?'here':allAway?'away':'mixed'):(t.defaultService||'here');
 return '<div class="order-mode"><div class="order-mode-label"><strong>Весь заказ</strong><small>'+(mode==='mixed'?'Смешанная подача':t.items.some(i=>i.kitchen==='sent')?'Только новые блюда':'Тип подачи')+'</small></div><div class="order-mode-buttons">'+btn('В зале','service-fast','here',mode==='here'?'chosen':'',busy)+btn('С собой','service-fast','away',mode==='away'?'chosen':'',busy)+'</div></div>';
};
const placeName=o=>o.source==='yandex'?'Яндекс Еда · № '+esc(o.ref):tableName(o.table??o.id);
const serviceName=mode=>mode==='away'?'С СОБОЙ':mode==='here'?'В ЗАЛЕ':'ТИП НЕ УКАЗАН';
const orderNo=o=>o.orderNumber?'Заказ № '+String(o.orderNumber).padStart(3,'0')+' · '+esc(o.orderDate):'Старый заказ';
const ticketNo=o=>o.ticketNumber?'Талон № '+String(o.ticketNumber).padStart(3,'0'):'Старый талон';
const kitchenActive=o=>!o.legacyArchive&&state.tables.some(t=>t.orderId===o.orderId&&t.items.length);
let ticketFilter='open',ticketQuery='',historyQuery='',newService='here';

const sectionNames={tables:'Зал / Столы',floor:'Зал / Заказы',kitchen:'Кухня / Талоны',cash:'Касса / Расчёт',history:'История / Заказы',admin:'Управление / Ресторан',report:'Касса / Отчёт',more:'Ещё'};
const methodName=method=>({sbp:'СБП / QR',cash:'Наличные',card:'Банковская карта',transfer:'Перевод',yandex:'Яндекс Еда (внешняя оплата)'})[method]??'Неизвестно';
const cashDialog=document.querySelector('#cash-dialog');
const serviceDialog=document.querySelector('#service-dialog');
const deliveryDialog=document.querySelector('#delivery-dialog');
const adminDialog=document.querySelector('#admin-dialog');
let analyticsPeriod='day',reportDates={start:'',end:''},analyticsCustom=null,appliedDates=null,customPending=false,customError='',customSerial=0,customAttempt='',shiftDate='';
let adminTab='report',adminQuery='',adminCat='all',staff=[],staffLoaded=false,authScreen=false,authBusy=false;
const actor=()=>state?.actor??{role:'owner',refund:true};
const owner=()=>actor().role==='owner';
const displayRole=()=>actor().id==='public-demo-admin'?'Администратор':actor().id==='public-demo-kassa'?'Касса':({owner:'Владелец',manager:'Менеджер',cashier:'Кассир',waiter:'Официант'})[actor().role]||'';
const canManageTables=()=>['owner','manager'].includes(actor().role);
const canShift=()=>['owner','manager','cashier'].includes(actor().role);
const canRefund=()=>owner()||actor().refund===true;
const cashSummary=p=>p.method==='cash'?'<small>Получено: '+money(p.received)+' · Сдача: '+money(p.change)+'</small>':'';
const dateTime=at=>new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'}).format(at);
function tables(){
 const current=state.tables.find(t=>t.id===table);
 const back=view==='floor'?'<button type="button" data-view="tables" class="table-back" aria-label="Вернуться в зал"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>':'';
 return '<div class="table-bar compact-table-bar'+(view==='floor'?' order-table-bar':'')+'"><div class="table-context">'+back+'<div><strong>'+(current?placeName(current):'Нет столов')+'</strong><small>'+(current?(current.items.length?'Открыт':'Свободен'):'')+'</small></div></div><div class="table-actions">'+(view==='floor'&&current?'<button type="button" data-action="table-picker" class="small table-quick-switch" aria-label="Выбрать другой стол">Сменить стол</button>':btn('Выбрать стол','table-picker','','small',!current))+(!current&&canManageTables()?btn('Настроить','table-manage','','small'):'')+'</div></div>';
}
function hall(){
 const physical=state.tables.filter(t=>t.source!=='yandex');const free=physical.filter(t=>!t.items.length).length,active=physical.length-free;
 const listed=physical.filter(t=>hallFilter==='all'||(hallFilter==='free'?!t.items.length:t.items.length)),deliveries=state.tables.filter(t=>t.source==='yandex');
 const card=t=>{
  const occupied=t.items.length>0;
  return btn('<span class="hall-label"><strong>'+placeName(t)+'</strong><span class="hall-dot '+(occupied?'occupied':'')+'" aria-hidden="true"></span></span><small class="hall-status">'+(occupied?'Открыт · '+t.items.length+' поз.':'Свободен')+'</small>'+(occupied?'<b>'+money(sum(t.items))+'</b>':''),'hall-open',t.id,'hall-card'+(occupied?' occupied':''));
 };
 return '<div class="hall-page">'+heading('','Зал','')+
 '<div class="hall-toolbar"><div class="hall-filters">'+[['all','Все',physical.length],['free','Свободные',free],['open','Открытые',active]].map(([id,label,n])=>btn('<span>'+label+'</span><b>'+n+'</b>','hall-filter',id,hallFilter===id?'chosen':'')).join('')+'</div>'+(canManageTables()?btn('Настроить столы','table-manage','','small hall-settings'):'')+'</div>'+
 '<section class="hall-grid">'+(listed.map(card).join('')||'<p class="panel empty">Нет столов в этой категории.</p>')+'</section>'+
 '<section class="hall-delivery"><div class="hall-delivery-head"><h2>Яндекс Еда'+(deliveries.length?' · '+deliveries.length:'')+'</h2>'+btn('＋ Заказ','delivery-new','','small hall-delivery-add')+'</div>'+(deliveries.length?'<div class="hall-grid delivery-grid">'+deliveries.map(card).join('')+'</div>':'')+'</section></div>';
}
function tableEntries(){
 const key=tableFilter.trim().replace(/^стол\s*/i,'');
 return state.tables.filter(t=>(!managing||t.source!=='yandex')&&(!key||String(t.id).includes(key)||String(t.id).padStart(2,'0').includes(key)||normalize(t.ref||'').includes(normalize(key)))).map(t=>{
  const label=placeName(t)+'<small>'+(t.items.length?'Открыт':'Свободен')+'</small>';
  return managing?'<div class="table manage-row"><div>'+label+'</div>'+btn('Удалить','table-delete',t.id,'small danger',t.items.length>0)+'</div>':btn(label,'table',t.id,'table '+(t.id===table?'active':''));
 }).join('')||'<p class="empty">Столы не найдены.</p>';
}
function showTables(edit){
 managing=edit;tableFilter='';
 tableDialog.innerHTML='<div class="dialog-head"><h2>'+(edit?'Настройка столов':'Выберите стол')+'</h2>'+btn('Закрыть','table-close','','small')+'</div>'+
 (edit?'<p class="note-help">Удалять можно только свободные столы. История заказов сохранится.</p><form id="table-form" class="inline-form"><label>Номер стола<input name="number" type="number" min="1" max="999" required inputmode="numeric" placeholder="Например, 12"></label><button class="primary" type="submit">Добавить</button></form>':'')+
 '<input id="table-search" class="field" type="search" aria-label="Поиск стола" placeholder="Поиск по номеру" autocomplete="off"><div id="table-entries" class="'+(edit?'manage-grid':'picker-grid')+'">'+tableEntries()+'</div><p class="dialog-feedback" id="table-feedback" role="status"></p>';
 openDialog(tableDialog);
}
function eventRows(events=[]){
 return events.map(e=>e.kind==='discount'?'<div class="line"><span><strong>'+(e.percent?'Скидка '+e.percent+'%':'Скидка отменена')+'</strong><small>'+dateTime(e.at)+' · '+esc(e.actor?.name||'')+'</small><small>'+esc(e.reason)+' · '+e.items.length+' поз.</small></span><b>'+money(e.amount)+'</b></div>':'<div class="line"><span><strong>'+ (e.kind==='cancel'?'Отмена блюд':e.kind==='merge'?'Объединение столов':e.kind==='split'?'Разделение заказа':'Перенос стола')+'</strong><small>'+dateTime(e.at)+' · '+esc(e.actor?.name||'')+'</small>'+(e.kind==='cancel'?'<small>'+esc(e.reason)+'</small>'+e.items.map(i=>'<small>− '+esc(i.name)+' · '+serviceName(i.service)+'</small>').join(''):'<small>'+tableName(e.from)+' → '+tableName(e.to)+'</small>')+'</span>'+(e.kind==='cancel'?'<b>− '+money(sum(e.items))+'</b>':'')+'</div>').join('');
}
const returned=o=>o.refunds.reduce((n,r)=>n+r.amount,0);
const orderStatus=o=>o.status==='cancelled'?'Отменён':o.source==='yandex'?(o.fulfillment==='ready'?'Готов · Яндекс':'Архив · Яндекс'):o.refunds.length&&returned(o)===o.amount?'Возвращён':returned(o)>0?'Частичный возврат':'Оплачен';
const compactOrderRef=o=>o.orderNumber?'№ '+String(o.orderNumber).padStart(3,'0'):'Старый заказ';
const historyStatusClass=o=>o.status==='cancelled'?'cancelled':returned(o)>0?'refunded':'paid';
function ordersHistory(){
 const matches=state.orders.filter(o=>o.source!=='yandex').filter(o=>!historyQuery||normalize([placeName(o),orderNo(o),dateTime(o.at)].join(' ')).includes(normalize(historyQuery)));
 const list=matches.filter(o=>historyFilter==='all'||(historyFilter==='refunds'?returned(o)>0:returned(o)===0));
 const max=Math.max(0,Math.ceil(list.length/12)-1);historyPage=Math.min(max,Math.max(0,historyPage));
 const rows=list.slice(historyPage*12,historyPage*12+12).map(o=>btn(
  '<span class="feed-row-main"><strong>'+placeName(o)+'</strong><small>'+compactOrderRef(o)+' · '+dateTime(o.at)+'</small><small>'+o.lines.length+' поз.</small></span><span class="history-amount feed-row-meta"><strong>'+money(o.listedAmount??o.amount)+'</strong><small class="feed-status '+historyStatusClass(o)+'">'+orderStatus(o)+'</small></span><span class="feed-chevron" aria-hidden="true">›</span>',
  'history-open',o.id,'history-row')).join('');
 const filters=[['all','Все',matches.length],['paid','Без возврата',matches.filter(o=>returned(o)===0).length],['refunds','С возвратом',matches.filter(o=>returned(o)>0).length]];
 return '<div class="feed-page history-feed">'+heading('','История заказов','')+
 '<div class="feed-toolbar"><div class="categories feed-filters">'+filters.map(([id,label,n])=>btn(label+' · '+n,'history-filter',id,historyFilter===id?'chosen':'')).join('')+'</div><input class="field feed-search" id="history-search" type="search" aria-label="Поиск заказов" placeholder="Номер, дата или стол" value="'+esc(historyQuery)+'"></div>'+
 '<section class="panel feed-list">'+(rows||'<div class="empty feed-empty">'+(historyQuery.trim()?'По вашему запросу ничего не найдено.':historyFilter==='refunds'?'Нет заказов с возвратом.':'Нет заказов в этой категории.')+'</div>')+'</section>'+
 (max?'<div class="pagination">'+btn('Назад','history-page',-1,'small',historyPage===0)+'<span>'+(historyPage+1)+' / '+(max+1)+'</span>'+btn('Далее','history-page',1,'small',historyPage===max)+'</div>':'')+'</div>';
}
function openOrder(id,mode='detail'){
 const o=state.orders.find(o=>o.id===id);if(!o)return;
 if(o.source==='yandex'||o.status==='cancelled')mode='detail';

 const refunded=new Set(o.refunds.flatMap(r=>r.ids));
 const seen=new Map();
 const rows=o.lines.map(i=>{
   const n=(seen.get(i.name)||0)+1;seen.set(i.name,n);
   const fields='<span><strong>'+esc(i.name)+'</strong>'+viLine(i.name,i.nameVi)+'<small>Порция №'+n+' · '+serviceName(i.service)+' · '+methodName(i.method)+'</small>'+(i.addedBy?'<small>Принял: '+esc(i.addedBy.name)+'</small>':'')+(i.note?'<span class="note-preview">'+esc(i.note)+'</span>':'')+'</span>'+priceMarkup(i);
   const old=refunded.has(i.id);
   return mode==='refund'&&!old?'<label class="line choice"><input type="checkbox" name="unit" value="'+esc(i.id)+'" data-price="'+i.price+'">'+fields+'</label>':'<div class="line '+(old?'returned-line':'')+'">'+fields+(old?'<span class="tag refunded">Возвращено</span>':'')+'</div>';
 }).join('');
 const payments=o.payments.map(p=>'<div class="line history-payment-row"><span>'+methodName(p.method)+'<small>'+dateTime(p.at)+'</small>'+cashSummary(p)+'</span><b>'+money(p.amount)+'</b>'+btn('Повторная печать','reprint',p.id,'small')+'</div>').join('');
 const refunds=o.refunds.map(r=>'<div class="line"><span>'+esc(r.reason)+'<small>'+(r.actor?esc(r.actor.name)+' · ':'')+dateTime(r.at)+'</small></span><b>− '+money(r.amount)+'</b></div>').join('');
 const header='<div class="dialog-head"><h2 id="history-title">'+(mode==='refund'?'Возврат · ':'Заказ · ')+placeName(o)+'</h2>'+btn('Закрыть','history-close','','small')+'</div><p class="note-help">'+dateTime(o.at)+' · '+orderNo(o)+' · '+(mode==='refund'?'ДЕМО, деньги не списываются и не возвращаются':orderStatus(o))+'</p>';
 if(o.source==='yandex'&&o.fulfillment==='ready'){
  historyDialog.innerHTML=header+'<div class="history-totals delivery-history"><div><small>Сумма по меню</small><strong>'+money(o.listedAmount)+'</strong></div><div><small>Статус</small><strong>Готов</strong></div></div><p class="note-help">Оплата и возвраты ведутся в Яндекс Еда. В кассе Stol 5 платёж не зарегистрирован.</p><section class="panel">'+rows+'</section>';
  openDialog(historyDialog);return;
 }
 historyDialog.innerHTML=header+(mode==='refund'?
 '<form id="refund-form" data-id="'+esc(o.id)+'">'+btn('Выбрать всё','refund-all','','small')+'<section class="panel refund-items">'+rows+'</section><label class="reason-label">Причина возврата<input name="reason" class="field" maxlength="120" required placeholder="Например, ошибка в заказе"></label><p class="dialog-feedback" id="refund-feedback" role="status"></p><div class="total"><span>К возврату</span><strong id="refund-total">'+money(0)+'</strong></div><div class="pay-buttons">'+btn('Назад','history-open',o.id,'secondary')+'<button class="primary" type="submit" disabled>Подтвердить (демо)</button></div></form>':
 '<div class="history-totals"><div><small>Оплачено</small><strong>'+money(o.amount)+'</strong></div><div><small>Возвращено</small><strong>'+money(returned(o))+'</strong></div><div><small>После возвратов</small><strong>'+money(o.amount-returned(o))+'</strong></div></div><section class="panel"><div class="section-head"><b>Позиции</b></div>'+rows+'</section><details class="panel history-ops"><summary>Оплаты · '+o.payments.length+'</summary>'+payments+'</details>'+(refunds?'<details open class="panel history-ops"><summary>Возвраты · '+o.refunds.length+'</summary>'+refunds+'</details>':'')+
 (o.events?.length?'<details open class="panel history-ops"><summary>Изменения заказа · '+o.events.length+'</summary>'+eventRows(o.events)+'</details>':'')+(returned(o)<o.amount&&o.source!=='yandex'&&canRefund()?btn('Оформить возврат (демо)','refund-open',o.id,'secondary'):''));
 openDialog(historyDialog);
}
function updateRefund(form){
 const checked=[...form.querySelectorAll('input[name="unit"]:checked')];
 form.querySelector('#refund-total').textContent=money(checked.reduce((n,i)=>n+Number(i.dataset.price),0));
 form.querySelector('button[type="submit"]').disabled=!checked.some(i=>Number(i.dataset.price)>0);
}
function normalize(value){return value.toLocaleLowerCase('ru').replace(/ё/g,'е');}
const variantsDialog=document.querySelector('#variant-dialog');
function catalogMenu(){
 const terms=searchText(query).trim().split(/\s+/).filter(Boolean);
 const listed=state.catalog.filter(m=>m.active!==false&&m.variants.some(v=>v.active!==false)).filter(m=>terms.length?terms.every(w=>searchText([m.name,m.nameVi,m.cat,m.sub,m.desc,...m.variants.flatMap(v=>[v.label,v.labelVi])].join(' ')).includes(w)):m.cat===category&&(!subcat||m.sub===subcat));
 const sections=Map.groupBy(listed,m=>terms.length?m.cat:(m.sub||m.cat));
 return '<div class="catalog-count'+(terms.length?'':' catalog-browse-count')+'">'+(terms.length?'Найдено: ':'Позиций: ')+listed.length+'</div>'+
 (listed.length?[...sections].map(([heading,items])=>'<section class="catalog-section" aria-label="'+esc(heading)+'">'+((sections.size>1||terms.length)?'<h3>'+esc(heading)+'</h3>':'')+'<div class="catalog-grid">'+items.map(productTile).join('')+'</div></section>').join(''):'<div class="empty panel">Ничего не найдено. Попробуйте другое название.</div>');
}
function productTile(m){
 const available=m.variants.filter(v=>v.active!==false);const v=available[0], multi=available.length>1, price=Math.min(...available.map(x=>x.price));
 return '<button class="product-tile'+(m.cat==='Бизнес-ланч'?' lunch-tile':'')+'" data-action="'+(multi?'variants':'add')+'" data-id="'+esc(multi?m.id:v.id)+'" aria-label="'+esc(m.name+' · '+(multi?'выбрать вариант':'добавить'))+'" '+(busy?'disabled':'')+'><span class="product-text"><strong>'+esc(m.name)+'</strong>'+viLine(m.name,m.nameVi)+'<small>'+esc(multi?'Варианты · '+available.length:v.label||m.desc.split(';')[0])+'</small></span><b>'+(multi?'от ':'')+money(price)+'</b><span class="tile-icon" aria-hidden="true">'+(multi?'›':'+')+'</span></button>';
}
function menuControls(){
 if(!state.catalog)return '<div class="categories">'+['Все','Горячее','Закуски','Напитки'].map(c=>btn(c,'category',c,category===c?'chosen':'')).join('')+'</div>';
 const subsets=[...new Set(state.catalog.filter(m=>m.cat===category&&m.sub).map(m=>m.sub))];
 return '<div class="menu-nav" id="menu-cats" aria-label="Категории меню">'+state.menuGroups.map(c=>btn(c,'category',c,c===category?'chosen':'')).join('')+'</div><div id="menu-context" '+(query.trim()?'hidden':'')+'>'+
 (subsets.length?'<div class="menu-nav subgroup" id="menu-subs" aria-label="Подкатегории">'+[['','Все'],...subsets.map(x=>[x,x])].map(([id,label])=>btn(label,'subcat',id,id===subcat?'chosen':'')).join('')+'</div>':'')+
 (category==='Бизнес-ланч'?'<p class="lunch-time">Ежедневно · 10:00–16:00</p>':'')+'</div>';
}
function showVariants(id){
 const m=state.catalog.find(x=>x.id===id);if(!m)return;
 variantsDialog.innerHTML='<div class="dialog-head"><h2 id="variant-title">'+esc(m.name)+'</h2>'+btn('Закрыть','variant-close','','small')+'</div><p class="note-help">'+esc(m.desc||'Выберите вариант')+'</p><div class="variant-choices">'+m.variants.filter(v=>v.active!==false).map(v=>btn('<span>'+esc(v.label)+viLine('',v.labelVi)+'</span><b>'+money(v.price)+' &nbsp; +</b>','variant-add',v.id,'variant-choice')).join('')+'</div><p id="variant-error" class="dialog-feedback" role="status"></p>';
 openDialog(variantsDialog);
}
function menuCards(){
 if(state.catalog)return catalogMenu();
 const terms=normalize(query).trim().split(/\s+/).filter(Boolean);
 const listed=state.menu.filter(m=>(category==='Все'||m.cat===category)&&terms.every(w=>normalize(m.name+' '+m.desc+' '+m.cat).includes(w)));
 return listed.map(m=>'<button class="dish" data-action="add" data-id="'+m.id+'"><span class="food">'+m.icon+'</span><span class="dish-name">'+esc(m.name)+'</span><span class="description">'+esc(m.desc)+'</span><span class="dish-bottom"><b>'+money(m.price)+'</b><span class="plus">+</span></span></button>').join('')||'<div class="panel empty menu-empty" role="status">Ничего не найдено'+(category!=='Все'?' в этой категории':'')+'.</div>';
}
function floor(t){
 let draft=t.items.filter(i=>i.kitchen==='draft');
 const groups=Object.values(Object.groupBy(t.items,i=>JSON.stringify([i.dish,i.name,i.price,i.basePrice,i.discount?.percent,i.kitchen,i.payment,i.kitchen==='draft'?'':i.service||'here']))).sort((a,b)=>Number(b[0].kitchen==='draft')-Number(a[0].kitchen==='draft'));
 const groupRow=g=>{
   const i=g[0], editable=i.kitchen==='draft';
   const qty=editable?'<div class="stepper"><button data-action="remove" data-id="'+g.at(-1).id+'" aria-label="Уменьшить: '+esc(i.name)+'" '+(busy?'disabled':'')+'>−</button><b>'+g.length+'</b><button data-action="add" data-id="'+i.dish+'" aria-label="Добавить: '+esc(i.name)+'" '+(busy?'disabled':'')+'>+</button></div>':'<b class="count">×'+g.length+'</b>';
   const notesByText=new Map();
   for(const serving of g)if(serving.note)notesByText.set(serving.note,(notesByText.get(serving.note)||0)+1);
   const here=g.filter(i=>i.service!=='away').length, away=g.length-here;
   const modePreview=(here?'<span class="mode-tag here">В зале'+(g.length>1?' · '+here:'')+'</span>':'')+(away?'<span class="mode-tag away">С собой'+(g.length>1?' · '+away:'')+'</span>':'');
   const serviceActions=editable&&t.source!=='yandex'?btn('Изменить подачу','service-item',i.dish,'note-trigger',busy):'';
   const preview=[...notesByText].map(([value,count])=>'<span class="note-preview">'+noteCount(count,g.length)+esc(value)+'</span>').join('');
   
   return '<div class="line order-row"><div><strong>'+esc(i.name)+'</strong>'+viLine(i.name,i.nameVi)+'<div class="order-line-meta">'+(i.payment==='paid'?tag('paid'):i.payment==='pending'?tag('pending'):'')+modePreview+'</div>'+(preview?'<div class="note-chips">'+preview+'</div>':'')+'<div class="line-tools">'+serviceActions+(editable?btn('Примечание'+(notesByText.size?' ('+notesByText.size+')':''),'notes',i.dish,'note-trigger',busy):'')+'</div>'+'</div><div class="order-qty">'+qty+'<b class="order-price">'+money(sum(g))+'</b>'+(savedSum(g)?'<small class="discount-inline">−'+money(savedSum(g))+'</small>':'')+'</div></div>';
 };
 const newGroups=groups.filter(g=>g[0].kitchen==='draft'),sentGroups=groups.filter(g=>g[0].kitchen==='sent');
 const list=(newGroups.length?'<div class="order-list-label"><span>Новые блюда</span><b>'+draft.length+'</b></div>'+newGroups.map(groupRow).join(''):'')+(sentGroups.length?'<div class="order-list-label sent-list-label"><span>Отправлено на кухню</span><b>'+sentGroups.reduce((n,g)=>n+g.length,0)+'</b></div>'+sentGroups.map(groupRow).join(''):'');
 const orderPanel='<aside class="panel side order-side" id="order-panel"><div class="section-head order-side-head"><div><div class="eyebrow">'+(t.items.length?orderNo(t):'Новый заказ')+'</div><h2>'+placeName(t)+'</h2></div>'+(t.id>0&&t.items.length?btn('Действия с заказом','order-actions','','small'):'')+'</div>'+serviceControls(t)+'<div class="order-scroll" id="order-scroll">'+(list||'<div class="empty order-empty"><span class="empty-icon">＋</span><b>Добавьте блюда</b><small>Выберите позицию в меню.</small></div>')+(t.events?.length?'<details id="order-events" data-keep-open class="history-ops order-events"><summary>Изменения заказа · '+t.events.length+'</summary>'+eventRows(t.events)+'</details>':'')+'</div><div class="bottom order-footer"><div class="total"><span>Всего за стол<small>'+t.items.length+' порц.</small></span><strong>'+money(sum(t.items))+'</strong></div><div class="order-footer-actions">'+btn('Печать на кухню'+(draft.length?' · '+draft.length:''),'send','','primary',busy||!draft.length)+btn(t.source==='yandex'?'К сборке →':'К оплате →','go-cash','','secondary order-checkout',!t.items.some(i=>i.kitchen==='sent'&&i.payment!=='paid'))+'</div></div></aside>';
 const mobile=t.items.length&&mobileOrderTab==='menu'?'<div class="mobile-dock"><span><small>'+placeName(t)+' · '+t.items.length+' поз.</small><b>'+money(sum(t.items))+'</b></span>'+btn('К заказу →','jump','','primary')+'</div>':'';
 const mobileTabs='<div class="mobile-work-tabs" aria-label="Заказ на телефоне">'+btn('Меню','order-mobile-tab','menu',mobileOrderTab==='menu'?'chosen':'')+btn('Заказ · '+t.items.length,'order-mobile-tab','order',mobileOrderTab==='order'?'chosen':'')+'</div>';
 return tables()+mobileTabs+'<section class="split order-layout mobile-order-'+mobileOrderTab+'"><div class="catalog-workspace panel"><div class="catalog-tools"><div class="search-wrap"><span aria-hidden="true">⌕</span><input id="menu-search" type="search" aria-label="Поиск по меню" placeholder="Найти блюдо" autocomplete="off" value="'+esc(query)+'"></div>'+menuControls()+(t.source==='yandex'?'<div class="source-banner">ЯНДЕКС ЕДА · № '+esc(t.ref)+' · С СОБОЙ</div>':'')+'</div><div class="'+(state.catalog?'product-menu':'menu')+'" id="menu-grid">'+menuCards()+'</div></div>'+orderPanel+'</section>'+mobile;
}
const noteCount=(n,total)=>n===total&&total>1?'Все порции: ':total>1?n+' '+(n===1?'порция':n%10>=2&&n%10<=4&&!(n%100>=12&&n%100<=14)?'порции':'порций')+' — ':'';
function groupedKitchenLines(lines){
 const groups=new Map();
 for(const l of lines){
   const key=l.name;
   const group=groups.get(key)??{name:l.name,nameVi:l.nameVi,qty:0,notes:new Map()};
   group.qty+=l.qty;
   if(l.note)group.notes.set(l.note,(group.notes.get(l.note)||0)+l.qty);
   groups.set(key,group);
 }
 return [...groups.values()].map(l=>'<div class="line kitchen-line"><div><strong>'+esc(l.name)+'</strong>'+viLine(l.name,l.nameVi)+[...l.notes].map(([note,num])=>'<div class="kitchen-note">'+noteCount(num,l.qty)+esc(note)+'</div>').join('')+'</div><b>×'+l.qty+'</b></div>').join('');
}
const ticketKey=t=>t.orderId||'legacy-'+t.id;
const chronological=(a,b)=>a.at-b.at||(a.ticketNumber||0)-(b.ticketNumber||0);
const noticeTitle=j=>j.kind==='cancel'?'ОТМЕНА БЛЮД':j.kind==='merge'?'ОБЪЕДИНЕНИЕ СТОЛОВ':j.kind==='split'?'ПЕРЕМЕЩЕНИЕ ПОРЦИЙ':'ПЕРЕНОС СТОЛА';
function noticeHtml(j){
 const e=j.notice;
 return '<div class="notice-ticket '+(j.kind==='cancel'?'cancel-notice':'')+'"><strong>'+noticeTitle(j)+'</strong><small>'+ticketNo(j)+' · '+dateTime(j.at)+' · '+esc(e.actor?.name||'')+'</small>'+(j.kind==='cancel'?'<p>'+esc(e.reason)+'</p>'+j.lines.map(l=>'<div class="line"><span>'+esc(l.name)+viLine(l.name,l.nameVi)+'<small>'+serviceName(l.service)+(l.note?' · '+esc(l.note):'')+'</small></span><b>−'+l.qty+'</b></div>').join(''):'<p>'+tableName(e.from)+' → '+tableName(e.to)+'</p>'+(j.kind==='split'?'<small>Не готовить повторно</small>'+j.lines.map(l=>'<div class="line"><span>'+esc(l.name)+viLine(l.name,l.nameVi)+'<small>'+serviceName(l.service)+(l.note?' · '+esc(l.note):'')+'</small></span><b>'+l.qty+'</b></div>').join(''):'') )+'</div>';
}
function kitchenDetails(key){
 const jobs=state.tickets.filter(j=>ticketKey(j)===key).sort(chronological);
 if(!jobs.length)return;
 const first=jobs[0],live=state.tables.find(t=>t.orderId===key&&t.items.length),batches=Map.groupBy(jobs,t=>t.batchGroup||t.id);
 const detail=[...batches.values()].map((batch,i)=>'<section class="ticket-batch"><div class="batch-time">'+(batch[0].kind?noticeTitle(batch[0]):i===0?'Первый заказ':'Дозаказ')+' · '+dateTime(batch[0].at)+(batch[0].actor?' · '+esc(batch[0].actor.name):'')+'</div>'+batch.map(j=>j.kind?noticeHtml(j):'<div class="ticket-heading '+(j.service==='away'?'away':'')+'"><b>'+serviceName(j.service)+'</b><small>'+ticketNo(j)+'</small></div>'+groupedKitchenLines(j.lines)).join('')+'<div class="bottom">'+btn('Повторная печать','ticket-group',batch[0].id,'secondary')+'</div></section>').join('');
 historyDialog.innerHTML='<div class="dialog-head"><h2 id="history-title">'+placeName(live??first)+'</h2>'+btn('Закрыть','history-close','','small')+'</div><p class="note-help">'+orderNo(first)+' · '+dateTime(first.at)+' МСК · '+(kitchenActive(first)?'Открыт':'Архив')+(live&&placeName(live)!==placeName(first)?' · Исходный: '+placeName(first):'')+'</p><div class="panel kitchen-detail">'+detail+'</div>';
 openDialog(historyDialog);
}
let kitchenPage=0;
function kitchen(){
 const active=state.tickets.filter(kitchenActive),archived=state.tickets.filter(t=>!kitchenActive(t));
 const openGroups=Map.groupBy(active,ticketKey),archiveGroups=Map.groupBy(archived,ticketKey);
 const items=[...(ticketFilter==='open'?openGroups:archiveGroups).entries()]
 .filter(([key,jobs])=>!ticketQuery||jobs.some(t=>normalize([placeName(t),orderNo(t),ticketNo(t),dateTime(t.at)].join(' ')).includes(normalize(ticketQuery)))||state.tables.some(t=>t.orderId===key&&t.items.length&&normalize(placeName(t)).includes(normalize(ticketQuery))))
 .map(([key,jobs])=>({key,jobs:jobs.sort(chronological)}))
 .sort((a,b)=>ticketFilter==='open'?chronological(a.jobs[0],b.jobs[0]):-chronological(a.jobs[0],b.jobs[0]));
 const max=Math.max(0,Math.ceil(items.length/12)-1);kitchenPage=Math.min(max,Math.max(0,kitchenPage));
 const feed=items.slice(kitchenPage*12,kitchenPage*12+12).map(({key,jobs})=>{
  const first=jobs[0],last=jobs.at(-1),sent=jobs.filter(j=>!j.kind),notices=jobs.filter(j=>j.kind);
  const live=state.tables.find(t=>t.orderId===key&&t.items.length),currentSent=live?.items.filter(i=>i.kitchen==='sent');
  const qty=currentSent?currentSent.length:sent.reduce((n,j)=>n+j.lines.reduce((a,l)=>a+l.qty,0),0),canceled=notices.filter(j=>j.kind==='cancel').reduce((n,j)=>n+j.lines.reduce((a,l)=>a+l.qty,0),0);
  const services=[...new Set((currentSent??sent).map(j=>j.service))],mode=services.length>1?'В зале / С собой':services[0]==='away'?'С собой':'В зале';
  const label=sent.length?ticketNo(sent[0]):ticketNo(first);
  return btn('<span class="kitchen-row-main feed-row-main"><strong>'+placeName(live??first)+'</strong><small>'+compactOrderRef(first)+' · '+dateTime(first.at)+' МСК</small><small>'+label+(jobs.length>1?' · '+jobs.length+' тал.':'')+(last.at!==first.at?' · Обновлён '+clock(last.at):'')+'</small></span><span class="history-amount kitchen-row-meta"><strong>'+qty+' поз.</strong><small>'+mode+'</small>'+(notices.length?'<span class="kitchen-alert">'+(canceled?'Отмена: '+canceled+' · ':'')+'Изменения: '+notices.length+'</span>':'')+'</span><span class="feed-chevron" aria-hidden="true">›</span>','kitchen-detail',key,'history-row kitchen-row');
 }).join('');
 return '<div class="feed-page kitchen-feed">'+heading('','Кухонные талоны','')+
 '<div class="feed-toolbar"><div class="categories feed-filters">'+btn('Открытые · '+openGroups.size,'ticket-filter','open',ticketFilter==='open'?'chosen':'')+btn('Архив · '+archiveGroups.size,'ticket-filter','archive',ticketFilter==='archive'?'chosen':'')+'</div><input class="field feed-search" id="ticket-search" type="search" aria-label="Поиск талонов" placeholder="Стол, номер или дата" value="'+esc(ticketQuery)+'"></div>'+(feed?'<section class="panel kitchen-list feed-list">'+feed+'</section>':'<section class="panel empty feed-empty">'+(ticketQuery.trim()?'По вашему запросу ничего не найдено.':ticketFilter==='open'?'Нет открытых талонов.':'Архив пока пуст.')+'</section>')+(max?'<div class="pagination">'+btn('Назад','ticket-page',-1,'small',kitchenPage===0)+'<span>'+(kitchenPage+1)+' / '+(max+1)+'</span>'+btn('Далее','ticket-page',1,'small',kitchenPage===max)+'</div>':'')+'</div>';
}
function deliveryQueue(){
 const list=state.tables.filter(t=>t.source==='yandex');
 if(!list.length)return '';
 return '<div class="delivery-queue"><strong>Яндекс Еда · '+list.length+'</strong><div>'+list.map(t=>btn('№ '+esc(t.ref)+(t.items.length&&t.items.every(i=>i.kitchen==='sent')?' · Сборка':' · Новый'),'table',t.id,'small'+(t.id===table?' selected-delivery':''))).join('')+'</div></div>';
}
function deliveryCash(t){
 const complete=t.items.length>0&&t.items.every(i=>i.kitchen==='sent');
 const rows=t.items.map(i=>'<div class="line"><span><strong>'+esc(i.name)+'</strong>'+viLine(i.name,i.nameVi)+(i.note?'<span class="note-preview">'+esc(i.note)+'</span>':'')+'</span><span class="tag '+(i.kitchen==='sent'?'paid':'')+'">'+(i.kitchen==='sent'?'Отправлено':'Не отправлено')+'</span></div>').join('');
 return heading('КАССА / ДОСТАВКА','Сборка заказа','Оплата проходит вне Stol 5. Отметьте готовность после упаковки.')+deliveryQueue()+tables()+
 '<section class="split"><div class="panel"><div class="section-head"><p class="eyebrow">'+orderNo(t)+'</p><h2>'+placeName(t)+'</h2></div>'+ (rows||'<div class="empty">Добавьте блюда.</div>')+'</div>'+
 side('Доставка','ЯНДЕКС ЕДА','<div class="line"><span>Сумма по меню</span><b>'+money(sum(t.items))+'</b></div><div class="bottom"><p class="note-help">После нажатия «Готов» талон попадёт в архив кухни. В Яндекс Еда отметьте готовность отдельно.</p>'+btn('Готов','delivery-ready','','primary',busy||!complete)+'</div>')+'</section><div class="cash-shift-footer">'+cashShiftAccess()+'</div>';
}
function cash(t){
 if(t.source==='yandex')return deliveryCash(t);
 const units=t.items.filter(i=>i.kitchen!=='draft'), paid=units.filter(i=>i.payment==='paid'), unpaid=units.filter(i=>i.payment!=='paid'), pending=t.sales.find(s=>s.status==='pending'&&s.method!=='transfer');
 const available=unpaid.filter(i=>i.payment==='unpaid');
 const chosen=available.filter(i=>selected.has(i.id)), seen={};
 const editableDiscounts=available.filter(i=>i.discount),locked=t.sales.some(s=>s.status==='pending');
 const discountButton=available.length?btn('% Скидка','discount-open','choose','discount-entry',locked||busy):'';
 const drafts=t.items.filter(i=>i.kitchen==='draft').length;
 const editDiscount=editableDiscounts.length?'<div class="applied-discount"><span><b>Скидка применена</b><small>'+editableDiscounts.length+' поз. · − '+money(savedSum(editableDiscounts))+'</small></span>'+btn('Изменить / снять','discount-open','edit','discount-entry',locked||busy)+'</div>':'';

 const tools=available.length?'<div class="select-toolbar">'+btn('Выбрать всё','select-all','','small',!!pending||chosen.length===available.length)+btn('Снять выбор','select-none','','small',!chosen.length||!!pending)+'<small>Выбрано: '+chosen.length+' / '+available.length+'</small></div>':'';
 const dock=mobileCashTab==='items'&&(chosen.length||pending)?'<div class="mobile-dock"><span><small>'+(pending?'Ожидает ответа':'Выбрано: '+chosen.length)+'</small><b>'+money(pending?.amount??sum(chosen))+'</b></span>'+btn('К оплате','jump','','primary')+'</div>':'';

 const numbered=units.map(i=>({i,num:seen[i.dish]=(seen[i.dish]||0)+1}));
 const cashRow=({i,num})=>{let disabled=i.payment!=='unpaid'||!!pending;
   return '<label class="line choice '+(i.payment==='paid'?'settled':'')+'"><input type="checkbox" data-unit="'+i.id+'" '+(selected.has(i.id)?'checked':'')+' '+(disabled?'disabled':'')+'><span><strong>'+esc(i.name)+'</strong>'+viLine(i.name,i.nameVi)+'<small>Порция №'+num+' · '+serviceName(i.service)+'</small>'+(i.note?'<span class="note-preview">'+esc(i.note)+'</span>':'')+'</span>'+priceMarkup(i)+(i.payment!=='unpaid'?tag(i.payment):'')+'</label>';
 };
 const rows=numbered.filter(x=>x.i.payment!=='paid').map(cashRow).join('')+(paid.length?'<details id="cash-paid" data-keep-open class="paid-details"><summary>Оплаченные позиции · '+paid.length+'</summary>'+numbered.filter(x=>x.i.payment==='paid').map(cashRow).join('')+'</details>':'');
 const panel=pending?'<div class="terminal"><small>СИМУЛЯТОР ТЕРМИНАЛА</small><strong>'+money(pending.amount)+'</strong><p>'+methodName(pending.method)+' · ожидает ответа</p>'+(pending.method==='transfer'?'<p>Перевод ожидает сверки владельцем. Повторно не принимайте оплату.</p>':btn('Подтвердить (демо)','paid',pending.id,'primary',busy)+btn('Отклонить (демо)','declined',pending.id,'secondary',busy))+'</div>':'<div class="bottom cash-payment-area">'+discountSummary(chosen)+'<div class="total cash-selected-total"><span>Выбрано к оплате<small>'+chosen.length+' поз.</small></span><strong>'+money(sum(chosen))+'</strong></div>'+(!chosen.length?'<p class="cash-selection-help">Выберите позиции для оплаты.</p>':'')+'<div class="pay-buttons cash-methods">'+btn('Наличными','cash-open','','primary',busy||!chosen.length)+btn('Картой','card','','secondary',busy||!chosen.length||!sum(chosen))+btn('СБП / QR','sbp','','secondary',busy||!chosen.length||!sum(chosen))+btn('Перевод','transfer-open','','secondary',busy||!chosen.length||!sum(chosen))+'</div></div>';
 const transfers=t.sales.filter(s=>s.status==='pending'&&s.method==='transfer');
 const transferNotice=transfers.length?'<div class="source-banner">Переводы на сверке: '+money(transfers.reduce((n,x)=>n+x.amount,0))+' · позиции заблокированы до проверки владельцем</div>':'';
 const past=state.receipts.filter(s=>s.table===t.id).slice(0,6).map(s=>'<div class="line"><span><b>'+money(s.amount)+'</b><small>'+clock(s.at)+(s.actor?' · '+esc(s.actor.name):'')+'</small></span>'+btn('Показать чек','receipt',s.id,'small')+'</div>').join('');
 const mobileTabs='<div class="mobile-work-tabs" aria-label="Расчёт на телефоне">'+btn('Позиции · '+available.length,'cash-mobile-tab','items',mobileCashTab==='items'?'chosen':'')+btn('Расчёт','cash-mobile-tab','pay',mobileCashTab==='pay'?'chosen':'')+'</div>';
 const draftNotice=drafts?'<div class="cash-draft-notice"><span>'+drafts+' поз. не отправлено на кухню</span><button type="button" class="small" data-view="floor">К заказу ›</button></div>':'';
 const emptyCash='<div class="empty cash-empty"><strong>Нет позиций к оплате</strong><small>'+(drafts?'Сначала отправьте блюда на кухню.':'Выберите стол с открытым заказом.')+'</small>'+(!drafts?'<button type="button" class="small" data-view="tables">Перейти в зал</button>':'')+'</div>';
 return heading('','Касса','')+deliveryQueue()+tables()+draftNotice+transferNotice+mobileTabs+'<section class="split cash-layout mobile-cash-'+mobileCashTab+'"><div class="panel" id="cash-items-panel"><div class="section-head cash-list-head"><div><h2>Позиции к оплате</h2></div>'+discountButton+'</div>'+editDiscount+tools+(rows||emptyCash)+'</div>'+side('Расчёт',placeName(t),'<div class="cash-discount-shortcut">'+discountButton+(editDiscount?btn('Изменить / снять','discount-open','edit','small',locked||busy):'')+'</div><div class="checkout-balance"><div><small>Оплачено</small><b>'+money(sum(paid))+'</b></div><div><small>Осталось</small><b>'+money(sum(unpaid))+'</b></div></div>'+panel+(past?'<details id="cash-receipts" data-keep-open class="cash-receipts"><summary>Последние демо-чеки</summary>'+past+'</details>':''))+'</section><div class="cash-shift-footer">'+cashShiftAccess()+'</div>'+dock;
}
function authLayout(locked){
 document.body?.classList.toggle('auth-locked',locked);
 const badge=document.querySelector('#actor-badge');
 if(badge){badge.hidden=locked;badge.textContent=locked?'':displayRole();}
 document.body?.classList.toggle('admin-workspace',!locked&&view==='admin');
}
function renderLogin(setup,demo=publicDemo){
 if(authScreen)return;
 clearToast();fence();syncReady=false;resetJournalView();closeMutationDialogs();if(receipt?.open)receipt.close();
 authScreen=true;state=undefined;selected.clear();staff=[];staffLoaded=false;customSerial++;customPending=false;analyticsCustom=null;appliedDates=null;authLayout(true);
 const demoCards=demo?'<div class="demo-entry-cards">'+demoEntry('admin','Войти как администратор','Полное управление рестораном, меню, командой и отчётами')+demoEntry('kassa','Войти в кассу','Зал, заказы, кухня, оплаты и смены')+'</div>':'';
 root.innerHTML='<section class="auth-shell'+(demo?' demo-auth':'')+'"><div class="auth-story"><div class="auth-brand"><span class="brand-mark">5</span><strong>стол<span>5.</span></strong></div><p class="eyebrow">УПРАВЛЕНИЕ РЕСТОРАНОМ</p><h1>Ресторан работает<br>как одно целое.</h1><p>Заказы, кухня и касса собраны в одном рабочем пространстве.</p><div class="auth-story-foot"><span class="auth-live-dot"></span><span>Демо-среда</span><b>V11A · API 25</b></div></div><section class="auth-card"><div class="auth-card-mark">5</div><p class="eyebrow">'+(demo?'ПУБЛИЧНОЕ ДЕМО':setup?'Первичная настройка':'Вход в систему')+'</p><h2>'+(demo?'Выберите рабочее место':setup?'Создать аккаунт владельца':'Войти в рабочее место')+'</h2><p class="auth-intro">'+(demo?'Выберите роль. Пароль не нужен.':setup?'Первый аккаунт получает роль владельца и управляет доступом команды.':'Используйте аккаунт, созданный владельцем ресторана.')+'</p>'+demoCards+(demo?'':'<form id="auth-form" data-mode="'+(setup?'setup':'login')+'">'+(setup?'<label>Имя владельца<input class="field" name="name" required maxlength="60" autocomplete="name" placeholder="Например, Туан"></label>':'')+'<label>Логин<input class="field" name="login" required minlength="3" maxlength="30" autocomplete="username" placeholder="Введите логин"></label><label>Пароль<input class="field" name="password" type="password" required '+(setup?'minlength="8" autocomplete="new-password"':'autocomplete="current-password"')+' maxlength="128" placeholder="Введите пароль"></label><p class="dialog-feedback" id="auth-error" role="status"></p><button class="primary auth-submit" type="submit">'+(setup?'Создать аккаунт владельца':'Войти в систему')+'</button></form><p class="auth-access-note">'+(setup?'Аккаунты сотрудников добавляются владельцем в разделе «Сотрудники».':'Нет доступа? Обратитесь к владельцу ресторана.')+'</p>')+'<div class="auth-security-note"><span aria-hidden="true">⌑</span><span>'+(demo?'Учебные данные. Реальные платежи не выполняются.':'Доступ предоставляется владельцем. Общей регистрации сотрудников нет.')+'</span></div></section></section>';
}
function demoEntry(mode,title,copy){return `<button type="button" class="demo-entry" data-demo-mode="${mode}"><span class="demo-entry-icon">${mode==='admin'?'А':'К'}</span><span><strong>${title}</strong><small>${copy}</small></span><b>→</b></button>`}
async function publicDemoLogin(mode){
 if(authBusy||busy)return;authBusy=true;fence();syncReady=false;
 try{const r=await fetch('/api/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode}),signal:requestSignal()}),body=await r.json();if(!r.ok)throw Error(body.error||'Ошибка входа');clearToast();publicDemo=true;authScreen=false;view=mode==='admin'?'admin':'tables';history.replaceState(null,'','#'+view);await refresh(true);}catch(e){flash(e.message);}finally{authBusy=false;}
}
async function authSubmit(form){
 if(authBusy||busy)return;authBusy=true;fence();syncReady=false;resetJournalView();
 try{
  const data={login:form.elements.login.value,password:form.elements.password.value,name:form.elements.name?.value};
  const {r,body}=await journal.withSessionTransition(async()=>{const r=await fetch('/api/'+form.dataset.mode,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:requestSignal()});return {r,body:await r.json()};});
  if(!r.ok)throw Error(body.error||'Ошибка входа');
  clearToast();authScreen=false;staffLoaded=false;staff=[];state=undefined;view=body.user?.role==='owner'?'admin':'tables';adminTab='report';selected.clear();history.replaceState(null,'','#'+view);authBusy=false;await refresh(true);
 }catch(e){const error=document.querySelector('#auth-error');if(error)error.textContent=e.message;}finally{authBusy=false;}
}
async function logout(){
 if(busy||authBusy)return;authBusy=true;fence();syncReady=false;resetJournalView();
 try{const r=await journal.withSessionTransition(()=>fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:requestSignal()}));if(!r.ok)throw Error();clearToast();authScreen=false;staffLoaded=false;staff=[];selected.clear();analyticsPeriod='day';analyticsCustom=null;appliedDates=null;reportDates={start:'',end:''};shiftDate='';customSerial++;customPending=false;customError='';customAttempt='';history.replaceState(null,'','#');closeMutationDialogs();if(receipt?.open)receipt.close();state=undefined;authBusy=false;await refresh(true);}catch(e){flash(e instanceof JournalError?e.message:'Не удалось выйти');}finally{authBusy=false;void refresh(true);}
}
const shiftMethods=['cash','card','sbp','transfer'];
function shiftTotals(s){
 if(s.summary)return s.summary;
 const payments=Object.fromEntries(shiftMethods.map(m=>[m,0])),refunds={...payments};let expenses=0;
 for(const e of s.entries){if(e.type==='payment')payments[e.method]=(payments[e.method]||0)+e.amount;else if(e.type==='refund')refunds[e.method]=(refunds[e.method]||0)+e.amount;else if(e.type==='expense')expenses+=e.amount;}
 const gross=Object.values(payments).reduce((a,b)=>a+b,0),returned=Object.values(refunds).reduce((a,b)=>a+b,0);
 return {payments,refunds,gross,returned,net:gross-returned,expenses,expectedCash:s.openingCash+payments.cash-refunds.cash-expenses,pendingTransfers:state.tables.flatMap(t=>t.sales).filter(x=>x.method==='transfer'&&x.status==='pending'&&x.shiftId===s.id).reduce((a,x)=>a+x.amount,0)};
}
const activeShift=()=>state.shifts?.find(s=>s.id===state.currentShiftId&&!s.closedAt);
function reportPage(admin=false){
 const active=activeShift(),shifts=state.shifts||[],pending=state.tables.flatMap(t=>t.sales.filter(x=>x.status==='pending'&&x.method==='transfer').map(x=>({...x,table:t.id})));
 const row=(label,value)=>'<div class="line"><span>'+label+'</span><b>'+money(value)+'</b></div>';
 const totals=s=>{const t=shiftTotals(s);return '<div class="shift-kpis"><div><small>Продажи</small><strong>'+money(t.gross)+'</strong></div><div><small>Возвраты</small><strong>'+money(t.returned)+'</strong></div><div><small>Чистые продажи</small><strong>'+money(t.net)+'</strong></div><div><small>Расходы из кассы</small><strong>'+money(t.expenses)+'</strong></div></div><div class="shift-columns"><div class="panel"><div class="section-head"><h2>Оплаты по способам</h2></div>'+shiftMethods.map(m=>row(methodName(m),t.payments[m])).join('')+row('Переводы на сверке',t.pendingTransfers||0)+'</div><div class="panel"><div class="section-head"><h2>Наличные в кассе</h2></div>'+row('На начало смены',s.openingCash)+row('Продажи наличными',t.payments.cash)+row('Возврат наличными',-t.refunds.cash)+row('Расходы',-t.expenses)+row('Расчётный остаток',t.expectedCash)+'</div></div><details class="panel history-ops"><summary>Возвраты по способам</summary>'+shiftMethods.map(m=>row(methodName(m),t.refunds[m])).join('')+'</details>';};
 const entries=s=>'<details class="panel history-ops"><summary>Операции · '+s.entries.length+'</summary>'+s.entries.map(e=>'<div class="line"><span><strong>'+({payment:'Оплата',refund:'Возврат',expense:'Расход'})[e.type]+' · '+methodName(e.method)+'</strong><small>'+dateTime(e.at)+' · '+esc(e.actor?.name||'Демо')+'</small>'+(e.reason?'<small>'+esc(e.reason)+'</small>':'')+'</span><b>'+money(e.amount)+'</b></div>').join('')+'</details>';
 return (admin?'':heading('КАССА / СМЕНА','Отчёт по кассе','Сверьте наличные и закройте смену в конце работы.'))+
 '<p class="note-help">Внутренний отчёт Stol 5 · ДЕМО, не фискальный Z-отчёт. Старые продажи до обновления остаются в истории.</p>'+
 (active?'<div class="shift-banner"><div><b>Смена № '+active.number+' · '+esc(active.date)+'</b><small>Открыта '+dateTime(active.openedAt)+' · '+esc(active.openedBy.name)+'</small></div>'+(admin?'<span class="mode-tag here">Открыта</span>':'<div class="shift-actions">'+btn('＋ Расход','shift-expense','','secondary')+btn('Закрыть смену','shift-close','','primary')+'</div>')+'</div>'+totals(active)+entries(active):'<div class="shift-banner"><div><b>Нет открытой смены</b><small>'+ (admin?'Кассир открывает смену на своём рабочем месте.':'Укажите остаток наличных перед началом работы.')+'</small></div>'+(admin?'':btn('Открыть смену','shift-open','','primary'))+'</div>')+
 '<section class="panel shift-section"><div class="section-head"><h2>Переводы на сверке · '+pending.length+'</h2></div>'+(pending.map(x=>'<div class="line"><span><b>'+tableName(x.table)+' · '+money(x.amount)+'</b><small>'+dateTime(x.createdAt)+(x.ref?' · '+esc(x.ref):'')+'</small></span>'+(admin?'<div class="admin-actions">'+btn('Подтвердить','transfer-confirm',x.table+'|'+x.id,'small',!active)+btn('Не получен','transfer-decline',x.table+'|'+x.id,'small')+'</div>':'<small>Ожидает владельца</small>')+'</div>').join('')||'<p class="empty">Нет переводов на сверке</p>')+'</section>'+
 '<section class="shift-section"><div class="shift-history-head"><h2>Закрытые смены</h2><label>Дата закрытия<input class="field" id="shift-date" type="date" value="'+esc(shiftDate)+'" max="'+moscowDate(Date.now())+'"></label>'+btn('Все даты','shift-date-clear','','small',!shiftDate)+'</div>'+(shifts.filter(x=>x.closedAt&&(!shiftDate||moscowDate(x.closedAt)===shiftDate)).map(s=>'<details class="panel history-ops"><summary>№ '+s.number+' · '+esc(s.date)+' · '+dateTime(s.closedAt)+' · '+money(s.summary.net)+'</summary>'+totals(s)+row('Фактически в кассе',s.countedCash)+row('Расхождение',s.difference)+'<div class="line"><span>Закрыл: '+esc(s.closedBy.name)+(s.closeReason?' · '+esc(s.closeReason):'')+'</span>'+btn('Печать отчёта','shift-print',s.id,'small')+'</div>'+entries(s)+'</details>').join('')||'<p class="note-help">'+(shiftDate?'Нет закрытых смен за выбранную дату.':'Закрытых смен пока нет.')+'</p>')+'</section>';
}
function shiftDialog(action){
 const s=activeShift();if(action!=='shift-open'&&!s)return;
 const title=({'shift-open':'Открыть смену','shift-expense':'Расход из кассы','shift-close':'Закрыть смену'})[action];
 const label=action==='shift-open'?'Наличные на начало, ₽':action==='shift-expense'?'Сумма расхода, ₽':'Фактически в кассе, ₽';
 adminDialog.innerHTML='<form id="shift-form" data-action="'+action+'" data-id="'+esc(s?.id||'')+'"><div class="dialog-head"><h2 id="admin-title">'+title+'</h2>'+btn('Закрыть','admin-close','','small')+'</div>'+(action==='shift-close'?'<div class="total"><span>Расчётный остаток</span><strong>'+money(shiftTotals(s).expectedCash)+'</strong></div><p class="note-help">Внесите фактическую сумму. При расхождении укажите причину. Отчёт будет сохранён.</p>':'')+'<label>'+label+'<input name="amount" class="field" inputmode="decimal" required placeholder="0,00"></label>'+(action!=='shift-open'?'<label>'+(action==='shift-expense'?'Причина расхода':'Причина расхождения (если есть)')+'<input name="reason" class="field" maxlength="120" '+(action==='shift-expense'?'required':'')+'></label>':'')+'<p class="dialog-feedback" id="admin-error" role="status"></p><button class="primary" type="submit">'+title+'</button></form>';
 openDialog(adminDialog);
}
let discountContext;
function updateDiscount(form){
 const raw=String(form.elements.percent.value).trim(),percent=/^\d{1,3}$/.test(raw)?Number(raw):NaN;
 const valid=Number.isInteger(percent)&&percent>=0&&percent<=100;
 if(discountContext.scope==='selected'){
   const ids=[...form.querySelectorAll('[name="discountUnit"]:checked')].map(i=>i.value);
   discountContext.ids=ids;discountContext.base=originalSum(discountContext.eligible.filter(i=>ids.includes(i.id)));
 }
 const picked=discountContext.eligible.filter(i=>discountContext.ids.includes(i.id));
 const amount=valid?Math.round(discountContext.base*percent/100):0;
 form.querySelector('#discount-saving').textContent=valid?'− '+money(amount):'—';
 form.querySelector('#discount-net').textContent=valid?money(discountContext.base-amount):'—';
 const current=form.querySelector('#discount-current');if(current)current.textContent=money(sum(picked));
 const count=form.querySelector('#discount-count');if(count)count.textContent=discountContext.ids.length+' поз. · '+money(discountContext.base);
 const submit=form.querySelector('[type=submit]');
 submit.disabled=!valid||busy||!discountContext.ids.length;
 submit.textContent=percent===0?'Подтвердить снятие скидки':'Сохранить скидку';
 const reset=form.querySelector('#discount-remove');if(reset)reset.disabled=busy||!picked.some(i=>i.discount);
}
function discountDialog(scope='choose'){
 const t=state.tables.find(t=>t.id===table);
 if(!t||t.id<=0||busy)return;
 const eligible=t.items.filter(i=>i.kitchen==='sent'&&i.payment==='unpaid'),locked=t.sales.some(s=>s.status==='pending');
 const canWhole=eligible.length>0&&eligible.length===t.items.length&&!locked;
 const canSelect=eligible.length>0&&!locked,discounted=eligible.filter(i=>i.discount);
 const editing=scope==='edit';if(editing)scope='selected';
 if(scope==='choose'||scope==='all'&&!canWhole||scope==='selected'&&!canSelect){
   adminDialog.innerHTML='<div class="dialog-head"><h2 id="admin-title">Скидка</h2>'+btn('Закрыть','admin-close','','small')+'</div><p class="note-help">'+placeName(t)+' · '+orderNo(t)+'</p><div class="discount-scope">'+(discounted.length?btn('<b>Изменить или снять скидку</b><small>'+discounted.length+' поз. · − '+money(savedSum(discounted))+'</small>','discount-open','edit','discount-entry',!canSelect):'')+btn('<b>На весь заказ</b><small>Все позиции одним процентом</small>','discount-open','all','secondary',!canWhole)+btn('<b>На отдельные блюда</b><small>Выберите нужные порции</small>','discount-open','selected','secondary',!canSelect)+'</div>'+(!canSelect?'<p class="note-help">'+(locked?'Сначала завершите ожидающую оплату. Оплаченные позиции не изменяются.':t.items.some(i=>i.payment==='paid')?'Оплаченные позиции не изменяются.':'Отправьте блюда на кухню, чтобы применить скидку.')+'</p>':!canWhole?'<p class="note-help">Скидка на весь заказ доступна после отправки всех блюд и до первой оплаты. Можно изменить неоплаченные порции.</p>':'');
   openDialog(adminDialog);return;
 }
 const items=scope==='all'?eligible:editing?discounted:eligible.filter(i=>selected.has(i.id));
 const presets=Object.entries(state.discountPresets||{}).filter(([k,v])=>v>0&&discountLabels[k]);
 const allSame=items.length>0&&items.every(i=>(i.discount?.percent??0)===(items[0].discount?.percent??0));
 const existing=allSame?(items[0].discount?.percent??''):'';
 const hasDiscount=items.some(i=>i.discount);
 const priorReason=hasDiscount?(items.every(i=>i.discount?.reason===items[0].discount?.reason)?items[0].discount?.reason||'Изменение скидки':'Изменение скидки'):'';
 discountContext={table:t.id,orderId:t.orderId,expectedVersion:state.version,scope,ids:items.map(i=>i.id),base:originalSum(items),eligible:eligible.map(i=>({...i,discount:i.discount?{...i.discount}:undefined}))};
 const checked=new Set(items.map(i=>i.id)),seen={};
 const picker=scope==='selected'?'<div class="bulk-toolbar">'+btn('Выбрать всё','discount-select','all','small')+btn('Снять выбор','discount-select','none','small')+'</div><div class="operation-items compact-pick">'+eligible.map(i=>'<label class="line choice"><input type="checkbox" name="discountUnit" value="'+esc(i.id)+'" '+(checked.has(i.id)?'checked':'')+'><span><b>'+esc(i.name)+'</b>'+viLine(i.name,i.nameVi)+'<small>Порция №'+(seen[i.name]=(seen[i.name]||0)+1)+' · '+serviceName(i.service)+'</small></span>'+priceMarkup(i)+'</label>').join('')+'</div>':'';
 adminDialog.innerHTML='<form id="discount-form"><div class="dialog-head"><h2 id="admin-title">'+(editing?'Изменить скидку':scope==='all'?'Скидка на весь заказ':'Скидка на отдельные блюда')+'</h2>'+btn('Назад','discount-open','choose','small')+btn('Закрыть','admin-close','','small')+'</div><p class="note-help">'+placeName(t)+' · <span id="discount-count">'+items.length+' поз. · '+money(discountContext.base)+'</span></p>'+picker+'<div class="line discount-current"><span>Текущая сумма</span><b id="discount-current">'+money(sum(items))+'</b></div><div class="discount-presets">'+presets.map(([k,v])=>btn(esc(discountLabels[k])+' · '+v+'%','discount-preset',k,'small')).join('')+'</div><input name="preset" type="hidden" value="custom"><label>Новый размер скидки, %<input class="field" id="discount-percent" name="percent" type="number" step="1" inputmode="numeric" min="0" max="100" required placeholder="0–100" value="'+existing+'"></label><label>Причина<input class="field" id="discount-reason" name="reason" maxlength="120" required value="'+esc(priorReason)+'" placeholder="Например, скидка сотруднику"></label><p class="note-help">Новый процент заменяет предыдущий. Скидка рассчитывается от исходной цены.</p><div class="discount-preview"><div><small>Новая скидка</small><strong id="discount-saving"></strong></div><div><small>Новая сумма к оплате</small><strong id="discount-net"></strong></div></div><p id="admin-error" class="dialog-feedback" role="status"></p><div class="discount-editor-actions"><button type="button" class="secondary discount-remove" id="discount-remove" data-action="discount-preset" data-id="remove">Снять скидку</button><button class="primary" type="submit">Сохранить скидку</button></div></form>';
 openDialog(adminDialog);updateDiscount(adminDialog.querySelector('#discount-form'));
}
function discountSettings(){
 if(!owner())return;
 adminDialog.innerHTML='<form id="discount-settings-form"><div class="dialog-head"><h2 id="admin-title">Настройка скидок</h2>'+btn('Закрыть','admin-close','','small')+'</div><p class="note-help">Быстрые скидки для кассира. 0% скрывает кнопку на кассе. Изменения не затронут старые позиции и чеки.</p>'+Object.entries(discountLabels).map(([k,label])=>'<label class="discount-setting-row">'+esc(label)+'<input class="field" name="'+k+'" type="number" step="1" min="0" max="100" inputmode="numeric" required value="'+(state.discountPresets?.[k]??0)+'"></label>').join('')+'<p class="dialog-feedback" id="admin-error" role="status"></p><button class="primary" type="submit">Сохранить</button></form>';
 openDialog(adminDialog);
}
function transferDialog(){
 const t=state.tables.find(t=>t.id===table),items=t?.items.filter(i=>selected.has(i.id)&&i.payment==='unpaid'&&i.kitchen==='sent');if(!items?.length)return;
 adminDialog.innerHTML='<form id="transfer-form" data-table="'+t.id+'" data-amount="'+sum(items)+'" data-ids="'+esc(JSON.stringify(items.map(i=>i.id)))+'"><div class="dialog-head"><h2 id="admin-title">Банковский перевод</h2>'+btn('Закрыть','admin-close','','small')+'</div><div class="total"><span>К сверке</span><strong>'+money(sum(items))+'</strong></div><p class="note-help">Это запись о переводе, а не подтверждение банка. Владелец проверит поступление.</p><label>Номер операции или комментарий (необязательно)<input class="field" name="ref" maxlength="120"></label><p class="dialog-feedback" id="admin-error" role="status"></p><button class="primary" type="submit">Записать перевод</button></form>';openDialog(adminDialog);
}
function transferReview(tab,id,status){
 const x=state.tables.find(t=>t.id===tab)?.sales.find(x=>x.id===id&&x.status==='pending'&&x.method==='transfer');if(!x)return;
 adminDialog.innerHTML='<div class="dialog-head"><h2 id="admin-title">Сверка перевода</h2>'+btn('Закрыть','admin-close','','small')+'</div><p>Проверьте выписку банка: '+money(x.amount)+' · '+tableName(tab)+'</p><p class="note-help">'+(status==='paid'?'Подтвердите только фактически полученный перевод.':'Позиции снова станут доступны к оплате.')+'</p><p class="dialog-feedback" id="admin-error"></p><button class="primary" data-action="transfer-review-submit" data-table="'+tab+'" data-sale="'+esc(id)+'" data-status="'+status+'">'+(status==='paid'?'Подтвердить получение':'Перевод не получен')+'</button>';openDialog(adminDialog);
}
function printShift(id){
 const s=state.shifts.find(s=>s.id===id&&s.closedAt);if(!s)return;const t=s.summary;
 const line=(n,a)=>'<div class="line"><span>'+n+'</span><b>'+money(a)+'</b></div>';
 paper('ВНУТРЕННИЙ ОТЧЁТ · НЕ ФИСКАЛЬНЫЙ','Смена № '+s.number+' · '+esc(s.date),'<p>'+dateTime(s.openedAt)+' — '+dateTime(s.closedAt)+' · '+esc(s.closedBy.name)+'</p>'+shiftMethods.map(m=>line(methodName(m),t.payments[m])).join('')+line('Возвраты',t.returned)+line('Расходы',t.expenses)+line('Переводы на сверке',t.pendingTransfers)+line('Расчётный остаток',t.expectedCash)+line('Фактически',s.countedCash)+line('Расхождение',s.difference));
}
async function loadCustomReport(force=false){
 if(!owner()||!appliedDates||analyticsPeriod!=='custom'||view!=='admin'||adminTab!=='report')return;
 const query=new URLSearchParams(appliedDates).toString(),key=[query,state.instance,state.version,state.analytics?.today].join('|');
 if(!force&&(customPending||customAttempt===key))return;
 customAttempt=key;customPending=true;customError='';const serial=++customSerial;
 render();
 try{
   const r=await fetch('/api/analytics?'+query,{cache:'no-store',signal:requestSignal()}),data=await r.json();
   if(serial!==customSerial||!owner()||analyticsPeriod!=='custom')return;
   if(!r.ok)throw Error(data.error||'Не удалось загрузить отчёт');
   if(data.instance!==state?.instance||data.version!==state?.version){customAttempt='';return;}
   if(data.current?.start!==appliedDates.start||data.current?.end!==appliedDates.end)throw Error('Период изменился. Повторите запрос.');
   analyticsCustom=data;
 }catch(e){if(serial===customSerial)customError=e.message;}
 finally{if(serial===customSerial){customPending=false;render();}}
}
function reportDateForm(){
 const today=state.analytics?.today||moscowDate(Date.now());
 const start=reportDates.start||today,end=reportDates.end||today;
 return '<form id="report-date-form" class="report-date-form"><div><label>С даты<input class="field" id="report-start" name="start" type="date" required min="1970-01-01" max="'+today+'" value="'+esc(start)+'"></label></div><div><label>По дату<input class="field" id="report-end" name="end" type="date" required min="1970-01-01" max="'+today+'" value="'+esc(end)+'"></label></div><button class="primary" type="submit">Показать</button></form>';
}
function analyticsPage(){
 const data=analyticsPeriod==='custom'?analyticsCustom:state.analytics?.periods?.[analyticsPeriod];
 const periodNav='<div class="analytics-period">'+[['day','Сегодня'],['week','7 дней'],['month','Месяц']].map(([id,label])=>btn(label,'analytics-period',id,analyticsPeriod===id?'chosen':'')).join('')+'</div>';
 const dateForm='<details class="panel report-custom-period" id="report-custom-period" data-keep-open><summary>Свой период</summary>'+reportDateForm()+'</details>',feedback=(analyticsPeriod==='custom'&&customError?'<p class="dialog-feedback" role="status">'+esc(customError)+'</p>':'')+(analyticsPeriod==='custom'&&customPending?'<p class="note-help" role="status">Обновляем отчёт…</p>':'');
 if(!data)return heading('','Выручка и расходы','')+'<div class="report-head-actions">'+periodNav+'</div>'+dateForm+feedback+'<section class="panel empty">'+(analyticsPeriod==='custom'?(customPending?'Загрузка отчёта…':'Выберите даты и нажмите «Показать».'):'Нет данных для отчёта.')+'</section>';
 const {current:c,previous:p}=data;
 const short=d=>d.slice(8,10)+'.'+d.slice(5,7);
 const full=d=>short(d)+'.'+d.slice(0,4);
 const range=x=>x.start===x.end?full(x.start):full(x.start)+' – '+full(x.end);
 const delta=(a,b,financial=true)=>{const diff=a-b;const pct=b>0?(diff/b*100):null;return '<span class="delta '+(diff>0?'up':diff<0?'down':'flat')+'">'+(diff>0?'+':diff<0?'−':'')+(financial?money(Math.abs(diff)):Math.abs(diff))+(pct===null?(diff?' · нет базы':''):' · '+(pct>0?'+':'')+pct.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%')+'</span>';};
 const card=(label,key,financial=true)=>'<div class="metric-card '+(key==='net'?'metric-primary':'')+'"><small>'+label+'</small><strong>'+(financial?money(c[key]):c[key])+'</strong>'+(c[key]===p[key]?'<span class="delta flat">Без изменений</span>':delta(c[key],p[key],financial)+'<span class="metric-prev">Было: '+(financial?money(p[key]):p[key])+'</span>')+'</div>';
 const dayBars=c.timeline;const max=Math.max(1,...dayBars.map(x=>Math.max(x.gross,x.refunds,x.expenses)));
 const bar=(value,key,x)=>{const h=Math.max(0,Math.min(100,value/max*100));return '<rect class="'+key+'" x="'+x+'" y="'+(100-h)+'" width="20" height="'+h+'" />';};
 const trend='<section class="panel analytics-panel"><div class="section-head"><h2>Динамика за период</h2><small>Оплаты · возвраты · расходы</small></div>'+(dayBars.every(x=>!x.gross&&!x.refunds&&!x.expenses)?'<p class="chart-empty">Нет операций за период</p>':'')+'<div class="chart-scroll" id="report-chart-scroll"><div class="analytics-chart">'+dayBars.map(x=>'<div class="chart-day" title="'+esc(short(x.date)+' · Оплаты '+money(x.gross)+' · Возвраты '+money(x.refunds)+' · Расходы '+money(x.expenses))+'"><div class="chart-bars"><svg viewBox="0 0 72 100" preserveAspectRatio="none" aria-hidden="true">'+bar(x.gross,'bar-sale',3)+bar(x.refunds,'bar-return',26)+bar(x.expenses,'bar-expense',49)+'</svg></div><small>'+short(x.date)+'</small></div>').join('')+'</div></div><div class="chart-key"><span>● Оплаты</span><span>● Возвраты</span><span>● Расходы</span></div><details class="history-ops"><summary>По дням · точные суммы</summary>'+dayBars.map(x=>'<div class="line"><span>'+short(x.date)+'<small>Оплаты '+money(x.gross)+' · возвраты '+money(x.refunds)+' · расходы '+money(x.expenses)+'</small></span><b>'+money(x.net)+'</b></div>').join('')+'</details></section>';
 const ranking=(title,rows,note)=>'<section class="panel analytics-panel"><div class="section-head"><h2>'+title+'</h2><small>'+note+'</small></div>'+(rows.length?rows.map((d,i)=>'<div class="dish-rank"><span class="rank-num">'+(i+1)+'</span><span><b>'+esc(d.name)+'</b>'+viLine(d.name,d.nameVi)+(d.refundQty?'<small>Возвраты: '+d.refundQty+'</small>':'')+'</span><span><b>'+d.sold+' шт.</b><small>'+money(d.gross)+'</small></span></div>').join(''):'<p class="empty">Нет продаж за период</p>')+'</section>';
 const summary=[...(analyticsPeriod==='custom'?[['custom','Выбранный период']]:[]),['day','Сегодня / вчера'],['week','Последние 7 дней'],['month','Месяц к месяцу']].map(([key,label])=>{const x=key==='custom'?data:state.analytics.periods[key];return '<div class="period-summary"><span><b>'+label+'</b><small>'+range(x.current)+' / '+range(x.previous)+'</small></span><span><b>'+money(x.current.net)+'</b>'+delta(x.current.net,x.previous.net)+'</span></div>';}).join('');
 return '<div class="analytics-intro"><div><h2>Выручка и расходы</h2><small>'+range(c)+' · сравнение с '+range(p)+'</small></div><div class="report-head-actions">'+periodNav+'</div>'+'</div>'+dateForm+feedback+'<p class="report-scope">МСК · Без Яндекс Еда и неподтверждённых переводов. Текущий день может быть неполным.</p>'+
 '<div class="metrics-grid focus-metrics">'+card('Чистая выручка','net')+card('Чеки','receipts',false)+card('Расходы из кассы','expenses')+card('Возвраты','refunds')+'</div>'+trend+'<details class="panel report-extra" id="report-metrics-more" data-keep-open><summary>Другие показатели</summary><div class="metrics-grid secondary-metrics">'+card('Оплаты','gross')+card('Предоставлено скидок','discounts')+card('Средний чек','averageReceipt')+card('Продано порций','sold',false)+card('После учтённых расходов','afterExpenses')+'</div><p class="note-help">Последний показатель не является прибылью: закупки, зарплаты, аренда и прочие расходы могут быть не учтены.</p></details>'+
 '<div class="analytics-columns"><section class="panel analytics-panel"><div class="section-head"><h2>Сравнение периодов</h2></div>'+summary+'</section><section class="panel analytics-panel"><div class="section-head"><h2>Выручка по способам</h2><small>До вычета возвратов</small></div>'+shiftMethods.map(m=>'<div class="line"><span>'+methodName(m)+'</span><b>'+money(c.payments[m])+'</b></div>').join('')+'</section></div>'+
 ranking('Хиты продаж',c.top,'По числу оплаченных порций')+'<details class="panel report-extra" id="report-slow-dishes" data-keep-open><summary>Редкие продажи и блюда без продаж</summary>'+ranking('Продаются реже',c.low,'Только блюда с продажами')+'<section class="panel analytics-panel"><div class="section-head"><h2>Без продаж · '+c.zeroCount+'</h2><small>Доступные блюда, 0 оплаченных порций</small></div>'+(c.zero.length?'<div class="zero-dishes">'+c.zero.map(d=>'<span>'+esc(d.name)+viLine(d.name,d.nameVi)+'</span>').join('')+'</div>':'<p class="empty">Нет таких блюд</p>')+(c.zeroCount>c.zero.length?'<p class="note-help">Показано '+c.zero.length+' из '+c.zeroCount+'</p>':'')+'</section></details><div class="report-settings">'+btn('Настройка скидок','discount-settings-open','','small')+'</div>';
}
// Attendance uses local Moscow wall-clock inputs, separate from cash shift balances.
const moscowParts=at=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at).replace(' ','T');
const moscowDate=at=>moscowParts(at).slice(0,10);
const inputTime=val=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(val)?Date.parse(val+':00+03:00'):null;
const monthLabel=month=>new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'long',timeZone:'Europe/Moscow'}).format(new Date(month+'-15T12:00:00+03:00'));
const monthAdd=(month,n)=>{const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
const hrs=ms=> (ms/3600000).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ч';
let attendanceMonth=moscowDate(Date.now()).slice(0,7);
const demoStaffView=()=>actor().id==='public-demo-admin';
function staffRoleText(role){
 if(demoStaffView()&&role==='owner')return 'Администратор';
 if(demoStaffView()&&role==='cashier')return 'Касса';
 return roleLabel[role]||role;
}
const roleLabel=({owner:'Владелец',manager:'Менеджер',cashier:'Кассир',waiter:'Официант'});
const myActiveWork=()=>state.attendance?.find(r=>r.personId===actor().id&&r.kind==='actual'&&r.endAt==null);
function personalShift(){
 if(!state.actor)return '';
 const a=myActiveWork();
 return '<section class="more-shift panel"><div class="more-shift-info"><span class="shift-dot '+(a?'on':'')+'"></span><div><h2>Моя смена</h2><small>'+(a?'С '+dateTime(a.startAt):'Не начата')+'</small></div></div>'+btn(a?'Завершить':'Начать','attendance-self',a?.id||'','small')+'</section>';
}
const workspaceIcons={
 history:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
 report:'<path d="M4 19h16M6 16v-5m6 5V5m6 11V8"/>',
 shift:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-14 5h4"/>',
 settings:'<circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2 2m8.8 8.8 2 2m0-12.8-2 2m-8.8 8.8-2 2"/>',
 logout:'<path d="M10 4H5v16h5m5-13 5 5-5 5m5-5H9"/>'
};
function workspaceRow(label,icon,target,action=''){
 return '<button type="button" class="more-row" '+(action?'data-action="'+action+'" data-id="'+target+'"':'data-view="'+target+'"')+'><span class="more-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+workspaceIcons[icon]+'</svg></span><strong>'+label+'</strong><span class="more-chevron" aria-hidden="true">›</span></button>';
}
function morePage(){
 return '<div class="more-page">'+heading('','Ещё','')+'<section class="panel more-account"><span class="staff-avatar">'+esc((actor().name||'?').slice(0,1).toUpperCase())+'</span><div><strong>'+esc(actor().name||'')+'</strong><small>'+esc(displayRole())+'</small></div></section>'+personalShift()+'<section class="panel more-list">'+workspaceRow('История заказов','history','history')+(canShift()?workspaceRow('Кассовая смена','shift','report'):'')+(owner()?workspaceRow('Отчёты','report','report','admin-open')+workspaceRow('Управление','settings','menu','admin-open'):'')+'</section><section class="panel more-list">'+workspaceRow('Выйти','logout','','logout')+'</section><p class="more-demo">Демо · Без реальных платежей</p></div>';
}
function cashShiftAccess(){
 if(!canShift())return '';
 const a=activeShift();
 return '<div class="cash-shift-access"><span class="shift-dot '+(a?'on':'')+'"></span><div><b>'+(a?'Касса открыта':'Касса закрыта')+'</b><small>'+(a?'Смена № '+a.number:'')+'</small></div><button type="button" class="small" data-view="report">Кассовая смена ›</button>'+(!a?btn('Открыть','shift-open','','small'):'')+'</div>';
}
function attendancePage(){
 const records=state.attendance||[],today=moscowDate(Date.now()),todayStart=inputTime(today+'T00:00'),todayEnd=todayStart+86400000;
 const active=records.filter(r=>r.kind==='actual'&&r.endAt==null),todayRows=records.filter(r=>r.startAt<todayEnd&&(r.endAt??Infinity)>todayStart).sort((a,b)=>a.startAt-b.startAt);
 const start=inputTime(attendanceMonth+'-01T00:00'),end=inputTime(monthAdd(attendanceMonth,1)+'-01T00:00');
 const monthly=records.filter(r=>r.startAt<end&&(r.endAt??Infinity)>start).sort((a,b)=>b.startAt-a.startAt);
 const groups=new Map();
 for(const r of monthly){const g=groups.get(r.personId)||{name:r.name,job:r.job,actual:0,planned:0,open:0,count:0};
  if(r.kind==='plan')g.planned+=Math.max(0,Math.min(end,r.endAt)-Math.max(start,r.startAt));
  else if(r.endAt!=null){g.actual+=Math.max(0,Math.min(end,r.endAt)-Math.max(start,r.startAt));g.count++;}
  else g.open++;groups.set(r.personId,g);
 }
 const row=r=>'<div class="work-row"><div><b>'+esc(r.name)+'</b><small>'+esc(r.job)+' · '+(r.kind==='plan'?'По графику':r.endAt==null?'На смене':'Факт')+'</small><small>'+dateTime(r.startAt)+' — '+(r.endAt==null?'сейчас':dateTime(r.endAt))+'</small>'+(r.note?'<small>'+esc(r.note)+'</small>':'')+(r.changes?.length?'<small>Изменено: '+dateTime(r.changes.at(-1).at)+' · '+esc(r.changes.at(-1).by.name)+'</small>':'')+'</div><div class="work-row-end"><b>'+(r.endAt==null?'В работе':hrs(r.endAt-r.startAt))+'</b>'+btn('Изменить','attendance-edit',r.id,'small')+'</div></div>';
 return '<section class="panel attendance-overview"><div class="section-head"><div><p class="eyebrow">ПЕРСОНАЛ · '+esc(today)+'</p><h2>Кто работает сегодня</h2><small>На смене: '+active.length+' · по графику: '+todayRows.filter(r=>r.kind==='plan').length+'</small></div></div><div class="attendance-actions">'+btn('＋ График','attendance-new','plan','secondary')+btn('＋ Часы работы','attendance-new','actual','primary')+'</div>'+(todayRows.length?todayRows.map(row).join(''):'<p class="empty">На сегодня пока нет записей. Сотрудники отмечают начало работы со своей учётной записи, поваров можно добавить вручную.</p>')+'</section>'+
 '<section class="panel attendance-overview"><div class="section-head"><h2>Табель за месяц</h2><div class="month-pick">'+btn('‹','attendance-month','-1','small')+'<b>'+esc(monthLabel(attendanceMonth))+'</b>'+btn('›','attendance-month','1','small')+'</div><small>Фактические часы только по завершённым сменам. График не входит в расчёт часов.</small></div>'+
 ([...groups.values()].length?[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(g=>'<div class="work-row"><span><b>'+esc(g.name)+'</b><small>'+esc(g.job)+' · '+g.count+' смен</small></span><span class="work-row-end"><b>'+hrs(g.actual)+'</b><small>График: '+hrs(g.planned)+(g.open?' · открыто: '+g.open:'')+'</small></span></div>').join(''):'<p class="empty">Нет записей за месяц</p>')+
 '<details class="history-ops"><summary>Все записи месяца · '+monthly.length+'</summary>'+monthly.map(row).join('')+'</details><p class="note-help attendance-note">Часы для сверки табеля, не расчёт зарплаты. Перерывы и ставки пока не учитываются.</p></section>';
}
function attendanceEditor(kind,id=''){
 const r=state.attendance?.find(x=>x.id===id); if(r)kind=r.kind;
 const date=moscowDate(Date.now()),existingStart=r?moscowParts(r.startAt):date+'T09:00',existingEnd=r?.endAt!=null?moscowParts(r.endAt):r?moscowParts(Date.now()):kind==='plan'?date+'T21:00':moscowParts(Date.now());
 const eligible=staff.filter(u=>u.active&&u.role!=='owner');
 adminDialog.innerHTML='<form id="attendance-form" data-id="'+esc(id)+'" data-kind="'+kind+'"><div class="dialog-head"><h2 id="admin-title">'+ (kind==='plan'?'Смена по графику':'Фактические часы')+'</h2>'+btn('Закрыть','admin-close','','small')+'</div>'+
 (r?'<p><b>'+esc(r.name)+'</b> · '+esc(r.job)+'</p>':'<label>Сотрудник / имя вручную<input class="field" name="name" maxlength="60" placeholder="Например, Линь"></label><label>Должность<input class="field" name="job" maxlength="40" placeholder="Повар, официант"></label>'+(eligible.length?'<details class="menu-extra"><summary>Или выбрать аккаунт сотрудника</summary><div class="staff-pick"><label><input type="radio" name="employee" value="" checked> Вручную</label>'+eligible.map(u=>'<label><input type="radio" name="employee" value="'+esc(u.id)+'"> '+esc(u.name)+' · '+esc(staffRoleText(u.role))+'</label>').join('')+'</div></details>':''))+
 '<div class="admin-fields"><label class="full">Начало · МСК<input class="field" type="datetime-local" name="start" required value="'+esc(existingStart)+'"></label><label class="full">Конец · МСК<input class="field" type="datetime-local" name="end" required value="'+esc(existingEnd)+'"></label></div><label>'+(r?'Причина изменения':'Примечание (необязательно)')+'<input class="field" name="note" maxlength="160" '+(r?'required':'')+'></label><p class="note-help">'+(kind==='plan'?'Запланированные часы не начисляются автоматически.':'Введите фактически отработанное время.')+'</p><p id="admin-error" class="dialog-feedback" role="status"></p><button class="primary" type="submit">Сохранить</button></form>';
 openDialog(adminDialog);
}
const adminIcons={report:'<path d="M4 19h16M6 16v-5m6 5V5m6 11V8"/>',shifts:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',menu:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',staff:'<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',history:'<path d="M4 12a8 8 0 1 0 2-5L3 10m0-6v6h6m3-3v5l4 2"/>'};
function adminPage(){

 const tabs='<nav class="admin-nav inline-admin-nav" aria-label="Управление">'+[['report','Отчёты'],['shifts','Смены'],['menu','Меню'],['staff','Команда'],['history','История']].map(([id,label])=>btn('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">'+adminIcons[id]+'</svg><span>'+label+'</span>','admin-tab',id,adminTab===id?'chosen':'').replace('<button ', '<button aria-current="'+(adminTab===id?'page':'false')+'" ')).join('')+'</nav>';
 if(adminTab==='report')return tabs+analyticsPage();
 if(adminTab==='shifts')return tabs+heading('','Смены и табель','')+attendancePage()+'<h2 class="cash-shift-heading">Кассовые смены</h2>'+reportPage(true);
 if(adminTab==='history')return tabs+ordersHistory();
 if(adminTab==='staff'){
  const activeCount=staff.filter(u=>u.active).length;
  const users=staff.map(u=>'<div class="line admin-list staff-user-card"><div class="staff-user-main"><span class="staff-avatar">'+esc((u.name||'?').slice(0,1).toUpperCase())+'</span><span><strong>'+esc(u.name)+'</strong><small>'+esc(u.login)+'</small></span></div><div class="staff-user-meta"><span class="role-chip role-'+esc(u.role)+'">'+esc(staffRoleText(u.role))+'</span><span class="status-chip '+(u.active?'is-active':'is-disabled')+'">'+(u.active?'Активен':'Отключён')+'</span></div>'+(u.role!=='owner'?btn('Настроить','staff-edit',u.id,'small'):'')+'</div>').join('');
  return tabs+heading('','Сотрудники','')+'<div class="staff-toolbar"><div><strong>'+activeCount+' / '+staff.length+'</strong><small>Активные аккаунты</small></div>'+btn('＋ Добавить сотрудника','staff-new','','primary admin-add')+'</div><div class="panel staff-list">'+(users||'<p class="empty">'+(staffLoaded?'Нет сотрудников':'Загрузка…')+'</p>')+'</div>';
 }
 const listed=(state.catalog||[]).filter(p=>(adminCat==='all'||p.cat===adminCat)&&(!adminQuery||searchText([p.name,p.nameVi,p.cat,p.sub].join(' ')).includes(searchText(adminQuery))));
 const menuCard=p=>{
  const variants=p.variants.filter(v=>v.active!==false),prices=variants.map(v=>v.price),enabled=p.active!==false&&variants.length>0;
  const price=prices.length?money(Math.min(...prices))+(Math.max(...prices)!==Math.min(...prices)?' – '+money(Math.max(...prices)):''):'—';
  return '<div class="line admin-list admin-menu-card"><div class="admin-menu-ident"><strong>'+esc(p.name)+'</strong>'+viLine(p.name,p.nameVi)+'<small>'+esc(p.cat)+' · '+variants.length+' вар.</small></div><div class="admin-menu-value"><b>'+price+'</b><span class="status-chip '+(enabled?'is-active':'is-disabled')+'">'+(p.active===false?'Стоп-лист':variants.length?'В продаже':'Нет вариантов')+'</span></div><div class="admin-actions">'+btn(p.active===false?'Включить':'Стоп-лист','menu-toggle',p.id,'small',busy)+btn('Редактировать','menu-edit',p.id,'small',busy)+'</div></div>';
 };
 return tabs+heading('','Меню','')+'<div class="admin-toolbar"><label class="search-wrap"><span aria-hidden="true">⌕</span><input id="admin-search" type="search" placeholder="Найти блюдо" aria-label="Найти блюдо" value="'+esc(adminQuery)+'"></label>'+btn('＋ Добавить блюдо','menu-new','','primary')+'</div><div class="admin-cat-strip" id="admin-categories" aria-label="Категории меню">'+[['all','Все'],...(state.menuGroups||[]).map(c=>[c,c])].map(([id,label])=>btn(esc(label),'admin-category',id,adminCat===id?'chosen':'')).join('')+'</div><div class="admin-menu-summary"><span>'+listed.length+' блюд</span>'+btn('Настройка скидок','discount-settings-open','','small')+'</div><section class="admin-menu-grid">'+(listed.map(menuCard).join('')||'<p class="empty">Ничего не найдено</p>')+'</section>';
}
function variantEditor(v={}){
 return '<div class="admin-variant variant-compact" data-sku="'+esc(v.id||'')+'"><div class="variant-main"><div class="variant-caption"><b>'+esc(v.label||'Основной вариант')+'</b>'+(v.labelVi?'<small>'+esc(v.labelVi)+'</small>':'')+'</div><label class="price-inline">Цена, ₽<input class="field" name="variantPrice" type="number" inputmode="decimal" step="0.01" min="0" max="999999.99" required value="'+(v.price==null?'':v.price/100)+'"></label></div><details class="variant-more" '+(!v.id?'open':'')+'><summary>Название и доступность</summary><div class="variant-details"><label>Вариант (RU)<input class="field" name="variantRu" value="'+esc(v.label||'')+'" maxlength="100" placeholder="600 мл"></label><label>Вариант (VI)<input class="field" name="variantVi" value="'+esc(v.labelVi||'')+'" maxlength="100" placeholder="600 ml"></label><label class="admin-check"><input name="variantActive" type="checkbox" '+(v.active!==false?'checked':'')+'> Доступен</label></div></details></div>';
}
function menuEditor(id=''){
 const p=state.catalog.find(p=>p.id===id)||{variants:[{}],cat:state.menuGroups?.[0]||''};
 adminDialog.innerHTML='<form id="menu-form" data-id="'+esc(id)+'"><div class="dialog-head compact-dialog-head"><h2 id="admin-title">'+(id?'Редактировать блюдо':'Новое блюдо')+'</h2>'+btn('Закрыть','admin-close','','small')+'</div><div class="admin-fields compact-menu-fields"><label class="full">Название (RU)<input name="name" class="field" maxlength="100" required value="'+esc(p.name||'')+'"></label><label class="full">Название (VI)<input name="nameVi" class="field" maxlength="100" value="'+esc(p.nameVi||'')+'"></label><label>Категория<input name="cat" class="field" maxlength="60" required list="menu-categories" value="'+esc(p.cat||'')+'"><datalist id="menu-categories">'+state.menuGroups.map(x=>'<option value="'+esc(x)+'">').join('')+'</datalist></label><label class="admin-check compact-active"><input type="checkbox" name="active" '+(p.active!==false?'checked':'')+'> В продаже</label></div><details class="menu-extra"><summary>Подкатегория и описание</summary><label>Подкатегория<input name="sub" class="field" maxlength="60" value="'+esc(p.sub||'')+'"></label><label>Описание<input name="desc" class="field" maxlength="300" value="'+esc(p.desc||'')+'"></label></details><div class="variant-heading"><h3>Варианты и цена</h3>'+btn('＋ Вариант','menu-variant','','small')+'</div><div id="admin-variants">'+p.variants.map(variantEditor).join('')+'</div><p class="dialog-feedback" id="admin-error" role="status"></p><div class="menu-save-bar"><button type="submit" class="primary">Сохранить</button></div></form>';
 openDialog(adminDialog);
}
async function loadStaff(){
 const serial=refreshSerial,identity=state?.actor?.id,instance=state?.instance;
 try{const r=await fetch('/api/users',{signal:requestSignal()});if(!r.ok)throw Error('Не удалось загрузить сотрудников');const data=await r.json();if(serial!==refreshSerial||!owner()||state?.actor?.id!==identity||state?.instance!==instance)return;staff=data.users;staffLoaded=true;if(view==='admin'&&['staff','shifts'].includes(adminTab))render();}catch(e){if(serial===refreshSerial)flash(e.message);}
}
function staffEditor(id=''){
 const u=staff.find(x=>x.id===id);
 adminDialog.innerHTML='<form id="staff-form" data-id="'+esc(id)+'"><div class="dialog-head"><h2 id="admin-title">'+(u?'Настройка сотрудника':'Новый сотрудник')+'</h2>'+btn('Закрыть','admin-close','','small')+'</div>'+
 (u?'<strong>'+esc(u.name)+'</strong><p class="note-help">'+esc(u.login)+' · '+esc(demoStaffView()?staffRoleText(u.role):u.role)+'</p>':'<label>Имя<input name="name" class="field" required maxlength="60"></label><label>Логин<input name="login" class="field" minlength="3" maxlength="30" required></label>'+(demoStaffView()?'<p class="note-help">Роль · <strong>Касса</strong></p>':'<label>Роль<select class="field" name="role"><option value="waiter">Официант</option><option value="cashier">Кассир</option><option value="manager">Менеджер</option></select></label>'))+
 '<label>'+(u?'Новый пароль (необязательно)':'Пароль (от 8 символов)')+'<input name="password" class="field" type="password" minlength="8" maxlength="128" autocomplete="new-password" '+(u?'':'required')+'></label><label class="admin-check"><input type="checkbox" name="refund" '+(!u||u.refund?'checked':'')+'> Разрешить возврат</label>'+(u?'<label class="admin-check"><input type="checkbox" name="active" '+(u.active?'checked':'')+'> Аккаунт активен</label>':'')+'<p class="dialog-feedback" id="admin-error" role="status"></p><button class="primary" type="submit">Сохранить</button></form>';
 openDialog(adminDialog);
}
async function submitStaff(form){
 if(busy||authBusy||pendingMutation||journalForeign||recoveryBroken||!journalReady||!syncReady)return;busy=true;fence();
 try{
  const e=form.elements,id=form.dataset.id,input=id?{action:'update',id,password:e.password.value,refund:e.refund.checked,active:e.active.checked}:{action:'add',name:e.name.value,login:e.login.value,role:demoStaffView()?'cashier':e.role.value,password:e.password.value,refund:e.refund.checked};
  const actorId=state.actor.id;
  await journal.withExclusive(actorId,async scope=>{
   if(requireJournal(scope,actorId).status!=='empty')return;
   const r=await fetch('/api/users',{method:'POST',headers:{'Content-Type':'application/json','X-Stol5-Actor':actorId},body:JSON.stringify(input),signal:requestSignal()}),res=await r.json();if(!r.ok)throw Error(res.error);
   staff=res.users;staffLoaded=true;adminDialog.close();
  });
 }catch(e){if(e instanceof JournalError)journalFailure(e);adminDialog.querySelector('#admin-error').textContent=e.message;}finally{busy=false;render();if(refreshQueued)void refresh(true);}
}
function render(){
 if(!state)return;
 if(view==='admin'&&!owner()||view==='report'&&!canShift())view='more';authLayout(false);
 const oldTable=table;
 const t=state.tables.find(t=>t.id===table)||state.tables[0];
 table=t?.id??null;if(table!==oldTable){selected.clear();newService='here';mobileOrderTab='menu';mobileCashTab='items';}
 if(t)selected=new Set([...selected].filter(id=>t.items.some(i=>i.id===id&&i.kitchen==='sent'&&i.payment==='unpaid')));
 if(tableDialog?.open)tableDialog.querySelector('#table-entries').innerHTML=tableEntries();
 const title=document.querySelector('#workspace-name');if(title)title.textContent=sectionNames[view];
 const primaryView=view==='floor'?'tables':view==='report'?'cash':['admin','history','more'].includes(view)?'more':view;
 document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===primaryView)));
 const search=['menu-search','ticket-search','history-search','admin-search'].includes(document.activeElement?.id)?document.activeElement:null;
 const expanded=new Set([...root.querySelectorAll?.('details[data-keep-open][open]')||[]].map(el=>el.id));
 const offsets=['menu-cats','menu-subs','menu-grid','order-scroll','order-panel','cash-items-panel','admin-categories','report-chart-scroll'].map(id=>{const el=document.querySelector('#'+id);return [id,el?.scrollLeft||0,el?.scrollTop||0];});
 const content=view==='more'?morePage():view==='admin'?adminPage():view==='report'?reportPage():view==='tables'?hall():view==='kitchen'?kitchen():view==='history'?ordersHistory():!t?tables()+'<section class="panel empty">Добавьте первый стол в настройках.</section>':view==='cash'?cash(t):floor(t);
 root.innerHTML=recoveryMarkup()+(view==='admin'?'<div class="subpage-back"><button type="button" data-view="more" class="small">‹ Ещё</button></div>':view==='history'?'<div class="subpage-back"><button type="button" data-view="more" class="small">‹ Ещё</button></div>':view==='report'?'<div class="subpage-back"><button type="button" data-view="cash" class="small">‹ Касса</button></div>':'')+content;
 for(const id of expanded){const el=document.querySelector('#'+id);if(el)el.open=true;}
 for(const [id,x,y] of offsets){const el=document.querySelector('#'+id);if(el){el.scrollLeft=x;el.scrollTop=y;}}
 if(search){const input=document.querySelector('#'+search.id);input?.focus({preventScroll:true});if(input&&Number.isInteger(search.selectionStart))input.setSelectionRange(search.selectionStart,search.selectionEnd);}

}
function paper(label,title,lines,tail='',auto=false){
 if(receipt.open)receipt.close();
 receipt.innerHTML='<div class="receipt-paper"><p class="eyebrow">'+label+'</p><h2>'+title+'</h2>'+lines+tail+'<div class="pay-buttons no-print">'+btn('Печать','print','','primary')+btn('Закрыть','dismiss','','secondary')+'</div></div>';
 receipt.showModal();
 if(auto)requestAnimationFrame(()=>{if(receipt.open)window.print();});
}
function cashValue(text){
 const raw=String(text).trim().replace(/[ \u00a0\u202f]/g,'');
 const fields=raw.match(/^(\d{1,7})(?:[,.](\d{0,2}))?$/);
 return fields?Number(fields[1])*100+Number((fields[2]||'').padEnd(2,'0')):null;
}
let cashContext;
function updateCash(form){
 const received=cashValue(form.elements.received.value), amount=cashContext.amount;
 form.querySelector('#cash-change').textContent=received!==null&&received>=amount?money(received-amount):'—';
 form.querySelector('#cash-error').textContent=received===null?(form.elements.received.value?'Введите сумму в рублях':''):(received<amount?'Не хватает '+money(amount-received):'');
 form.querySelector('[type=submit]').disabled=busy||received===null||received<amount;
 return received;
}
function showCash(){
 const t=state.tables.find(t=>t.id===table);
 const chosen=t?.items.filter(i=>i.kitchen==='sent'&&i.payment==='unpaid'&&selected.has(i.id));
 if(!chosen?.length||t.sales.some(s=>s.status==='pending'&&s.method!=='transfer')||busy)return;
 cashContext={table:t.id,ids:chosen.map(i=>i.id),amount:sum(chosen)};
 cashDialog.innerHTML='<form id="cash-form"><div class="dialog-head"><h2 id="cash-title">Наличные</h2>'+btn('Закрыть','cash-close','','small')+'</div><p class="note-help">'+tableName(t.id)+' · выбрано '+chosen.length+' поз.</p><div class="total"><span>К оплате</span><strong>'+money(cashContext.amount)+'</strong></div><label class="reason-label">Получено от гостя<input name="received" id="cash-received" class="field" type="text" inputmode="decimal" autocomplete="off" maxlength="18" placeholder="Например, 6000"></label>'+btn('Без сдачи','cash-exact','','small')+'<div class="cash-change total"><span>Сдача</span><strong id="cash-change" aria-live="polite">—</strong></div><p id="cash-error" class="dialog-feedback" role="status"></p><button class="primary" type="submit" disabled>Подтвердить (демо)</button></form>';
 openDialog(cashDialog);cashDialog.querySelector('#cash-received').focus();
}
function showReceipt(id,reprint=false){
 let s=state.receipts.find(s=>s.id===id);
 if(!s){const o=state.orders.find(o=>o.payments.some(p=>p.id===id)),p=o?.payments.find(p=>p.id===id);if(p)s={...o,...p,lines:o.lines.filter(i=>i.receiptId===id)};}
 if(!s)return;
 if(historyDialog?.open)historyDialog.close();
 const services=[...new Set(s.lines.map(i=>i.service).filter(Boolean))];
 paper('НЕФИСКАЛЬНЫЙ · ДЕМО'+(reprint?' · КОПИЯ':'')+' · '+dateTime(s.at),'Чек · '+placeName(s),'<p>'+orderNo(s)+'</p><h3>'+ (s.source==='yandex'?'ЯНДЕКС ЕДА · С СОБОЙ':services.length>1?'В ЗАЛЕ / С СОБОЙ':serviceName(services[0]))+'</h3>'+s.lines.map(i=>'<div class="line"><span>'+esc(i.name)+viLine(i.name,i.nameVi)+'<small>'+serviceName(i.service)+'</small></span>'+priceMarkup(i)+'</div>').join(''),discountSummary(s.lines)+'<div class="total receipt-total"><b>Итого</b><strong>'+money(s.amount)+'</strong></div><p>'+methodName(s.method)+cashSummary(s)+'</p>',reprint);
}
function showTicket(id,auto=false,group=false,copy=false){
 const t=state.tickets.find(t=>t.id===id);if(!t)return;
 const list=group&&t.batchGroup?state.tickets.filter(j=>j.batchGroup===t.batchGroup).sort(chronological):[t];
 const title=t.originalTable?tableName(t.originalTable):placeName(t);
 if(t.kind){paper('КУХНЯ · '+noticeTitle(t)+(copy?' · КОПИЯ':''),placeName(t),noticeHtml(t),'',auto);return;}
 const printedOrder=t.originalOrderNumber?{...t,orderNumber:t.originalOrderNumber,orderDate:t.originalOrderDate}:t;
 const lines='<div class="print-unified"><p>'+orderNo(printedOrder)+' · '+dateTime(t.at)+' МСК</p>'+(t.originalTable&&t.originalTable!==t.table?'<p>Текущий стол: '+tableName(t.table)+'</p>':'')+
 list.map(j=>'<section class="print-service-group"><h3 class="print-service">'+(j.source==='yandex'?'ЯНДЕКС ЕДА · ':'')+serviceName(j.service)+'</h3><small>'+ticketNo(j)+'</small>'+groupedKitchenLines(j.lines)+'</section>').join('')+'</div>';
 paper('КУХОННЫЙ ТАЛОН'+(copy?' · КОПИЯ':''),title,lines,'',auto);
}
function orderActions(mode='choose'){
 const t=state.tables.find(x=>x.id===table);
 if(!t?.items.length||t.id<=0||busy)return;
 const pending=t.sales.some(x=>x.status==='pending'),paid=t.sales.some(x=>x.status==='paid');
 const title=mode==='choose'?'Действия с заказом':mode==='move'?'Перенести заказ':mode==='merge'?'Объединить столы':mode==='split'?'Разделить заказ':'Отменить блюда';
 let body='<p class="note-help">'+placeName(t)+' · '+orderNo(t)+'</p>';
 if(mode==='choose'){
  body+=pending?'<p class="source-banner">Сначала завершите ожидающую оплату.</p>':'<div class="order-action-choices">'+btn('Разделить заказ','order-op','split','secondary',!t.items.some(i=>i.payment==='unpaid'))+btn('Перенести на свободный стол','order-op','move','secondary')+btn('Объединить с другим столом','order-op','merge','secondary',paid)+btn('Отменить отправленные блюда','order-op','cancel','secondary',!t.items.some(i=>i.kitchen==='sent'&&i.payment==='unpaid'))+'</div>';
 }else if(mode==='move'||mode==='merge'){
  const choices=state.tables.filter(x=>x.id>0&&x.id!==t.id&&(mode==='move'?!x.items.length:x.items.length&&!x.sales.some(s=>['paid','pending'].includes(s.status))));
  body+='<form id="order-operation" data-mode="'+mode+'" data-table="'+t.id+'" data-order="'+esc(t.orderId)+'"><p class="note-help">'+(mode==='move'?'Выберите свободный стол. Все позиции останутся в заказе.':'Суммы и позиции объединятся в выбранном столе. Оплаченные заказы объединять нельзя.')+'</p><div class="operation-tables">'+choices.map(x=>'<label class="operation-table"><input type="radio" name="target" value="'+x.id+'" data-order="'+esc(x.orderId??'')+'" required><span><b>'+placeName(x)+'</b><small>'+ (x.items.length?money(sum(x.items)):'Свободен')+'</small></span></label>').join('')+'</div><p id="admin-error" class="dialog-feedback"></p><button class="primary" type="submit" '+(!choices.length?'disabled':'')+'>'+title+'</button></form>';
  if(!choices.length)body+='<p class="note-help">Нет подходящих столов</p>';
 }else if(mode==='split'){
  if(pending)return orderActions();
  const items=t.items.filter(i=>i.payment==='unpaid'),choices=state.tables.filter(x=>x.id>0&&x.id!==t.id&&x.source!=='yandex'&&x.items.length<200&&(!x.items.length?!x.sales.length&&!x.orderId:!!x.orderId&&x.sales.every(s=>s.status==='declined')&&x.items.every(i=>i.payment==='unpaid')));
  body+='<form id="order-operation" data-mode="split" data-table="'+t.id+'" data-order="'+esc(t.orderId)+'" data-source-total="'+sum(items)+'" data-source-paid="'+(paid?'yes':'no')+'"><p class="note-help">Выберите неоплаченные порции и стол назначения. Отправленные блюда не будут заказаны повторно.</p><div class="bulk-toolbar">'+btn('Выбрать всё','split-select','all','small')+btn('Снять выбор','split-select','none','small')+'<small id="split-count">0 / '+items.length+'</small></div><div class="operation-items compact-pick">'+t.items.map(i=>'<label class="line choice'+(i.payment!=='unpaid'?' split-locked':'')+'"><input type="checkbox" name="'+(i.payment==='unpaid'?'splitUnit':'lockedUnit')+'" value="'+esc(i.id)+'" data-price="'+i.price+'" '+(i.payment!=='unpaid'?'disabled':'')+'><span><b>'+esc(i.name)+'</b>'+viLine(i.name,i.nameVi)+'<small>'+(i.payment==='paid'?'Оплачено · ':'Порция · ')+serviceName(i.service)+'</small>'+(i.note?'<small>'+esc(i.note)+'</small>':'')+'</span><b>'+money(i.price)+'</b></label>').join('')+'</div><label>Стол назначения<select class="field" name="target" required><option value="">Выберите стол</option>'+choices.map(x=>'<option value="'+x.id+'" data-order="'+esc(x.orderId??'')+'" data-total="'+sum(x.items)+'" data-count="'+x.items.length+'">'+placeName(x)+' · '+(x.items.length?'Занят · '+money(sum(x.items)):'Свободен')+'</option>').join('')+'</select></label><div class="split-preview"><div>Останется к оплате на исходном столе <b id="split-source-total">'+money(sum(items))+'</b></div><div>Перемещаемые порции <b id="split-total">'+money(0)+'</b></div><div>Стол назначения: до / после <b id="split-target-total">—</b></div></div><p id="split-target-info" class="note-help" role="status"></p><p id="admin-error" class="dialog-feedback" role="alert"></p><button class="primary" type="submit" disabled>Разделить заказ</button></form>';
  if(!choices.length)body+='<p class="note-help">Нет подходящих столов</p>';
 }else{
  const items=t.items.filter(i=>i.kitchen==='sent'&&i.payment==='unpaid'),seen={};
  body+='<form id="order-operation" data-mode="cancel" data-table="'+t.id+'" data-order="'+esc(t.orderId)+'"><p class="note-help">Отмените только неоплаченные отправленные порции. Для кухни будет создан талон отмены.</p><div class="bulk-toolbar">'+btn('Выбрать всё','cancel-select','all','small')+btn('Снять выбор','cancel-select','none','small')+'<small id="cancel-count">0 / '+items.length+'</small></div><div class="operation-items compact-pick">'+items.map(i=>'<label class="line choice"><input type="checkbox" name="cancelUnit" value="'+esc(i.id)+'"><span><b>'+esc(i.name)+'</b>'+viLine(i.name,i.nameVi)+'<small>Порция №'+(seen[i.name]=(seen[i.name]||0)+1)+' · '+serviceName(i.service)+'</small>'+(i.note?'<small>'+esc(i.note)+'</small>':'')+'</span><b>'+money(i.price)+'</b></label>').join('')+'</div><label>Причина отмены<input class="field" name="reason" minlength="1" maxlength="120" required placeholder="Например, гость отказался"></label><p class="dialog-feedback" id="admin-error"></p><button class="primary" type="submit" disabled>Отменить выбранное</button></form>';
 }
 adminDialog.innerHTML='<div class="dialog-head"><h2 id="admin-title">'+title+'</h2>'+btn('Закрыть','admin-close','','small')+'</div>'+body;
 openDialog(adminDialog);
}
function updateCancel(form){
 const boxes=[...form.querySelectorAll('[name="cancelUnit"]')],n=boxes.filter(i=>i.checked).length;
 form.querySelector('#cancel-count').textContent=n+' / '+boxes.length;
 form.querySelector('[type=submit]').disabled=!n||busy;
}
function updateSplit(form){
 if(!form||form.dataset.mode!=='split')return false;
 const boxes=[...form.querySelectorAll('[name="splitUnit"]')],chosen=boxes.filter(i=>i.checked&&!i.disabled),n=chosen.length;
 const amount=chosen.reduce((total,box)=>total+Number(box.dataset.price||0),0);
 const option=form.elements.target.selectedOptions[0],targetId=Number(option?.value||0),targetTotal=Number(option?.dataset.total||0),targetCount=Number(option?.dataset.count||0),occupied=!!option?.dataset.order;
 const whole=form.dataset.sourcePaid!=='yes'&&n===boxes.length&&n>0,overflow=targetCount+n>200;
 form.querySelector('#split-count').textContent=n+' / '+boxes.length;
 form.querySelector('#split-total').textContent=money(amount);
 form.querySelector('#split-source-total').textContent=money(Number(form.dataset.sourceTotal)-amount);
 form.querySelector('#split-target-total').textContent=targetId?money(targetTotal)+' / '+money(targetTotal+amount):'—';
 form.querySelector('#split-target-info').textContent=whole?'Для всех порций используйте перенос или объединение заказа.':overflow?'Превышен лимит позиций стола.':targetId?(occupied?'Порции будут добавлены в существующий заказ.':'Будет создан отдельный заказ.'):'';
 const ok=!!n&&!!targetId&&!whole&&!overflow&&!busy;
 form.querySelector('[type=submit]').disabled=!ok;
 return ok;
}
function openDelivery(){
 if(busy||!deliveryDialog)return;
 deliveryDialog.innerHTML='<form id="delivery-form"><div class="delivery-header"><span class="delivery-icon" aria-hidden="true">Я</span><div><p class="eyebrow">ДОСТАВКА</p><h2 id="delivery-title">Новый заказ Яндекс Еда</h2></div>'+btn('×','delivery-close','','delivery-close')+'</div><p class="note-help">Введите номер заказа из приложения Яндекс Еда. Заказ появится отдельно от столов и будет помечен «С собой».</p><label class="reason-label">Номер заказа<input id="delivery-ref" class="field" name="ref" maxlength="40" required autocomplete="off" placeholder="Например, 123456"></label><div class="delivery-info"><span>Тип заказа</span><b>Доставка · С собой</b></div><p class="dialog-feedback" id="delivery-error" role="status"></p><div class="pay-buttons"><button type="button" class="secondary" data-action="delivery-close">Отмена</button><button type="submit" class="primary">Создать заказ</button></div></form>';
 openDialog(deliveryDialog);deliveryDialog.querySelector('#delivery-ref')?.focus();
}
function openService(dish=null){
 const t=state.tables.find(x=>x.id===table);
 if(!t||t.source==='yandex'||!serviceDialog)return;
 const list=t.items.filter(i=>i.kitchen==='draft'&&(dish===null||i.dish===dish));
 const options=(value,name)=>'<div class="service-choice"><label><input type="radio" name="'+esc(name)+'" value="here" '+(value==='here'?'checked':'')+'><span>В зале</span></label><label><input type="radio" name="'+esc(name)+'" value="away" '+(value==='away'?'checked':'')+'><span>С собой</span></label></div>';
 const orderMode=dish===null;
 if(!orderMode&&!list.length)return;
 serviceDialog.innerHTML='<form id="service-form" data-mode="'+(orderMode?'all':'portions')+'" data-table="'+t.id+'"><div class="dialog-head"><h2 id="service-title">'+(orderMode?'Подача заказа':esc(list[0].name))+'</h2>'+btn('Закрыть','service-close','','small')+'</div>'+
 (orderMode?'<p class="note-help">Выберите подачу для всех ещё не отправленных и новых блюд. Уже отправленные на кухню позиции не изменятся.</p>'+options(t.defaultService||'here','default-service'):
 '<p class="note-help">Выберите, как подать каждую порцию. На кухне один заказ будет разделён на понятные группы: в зале и с собой.</p><div class="service-bulk">'+btn('Все в зале','service-bulk','here','small')+btn('Все с собой','service-bulk','away','small')+'</div><div class="portion-picker">'+list.map((i,n)=>'<div class="portion-picker-row" data-portion-id="'+esc(i.id)+'"><div><strong>Порция '+(n+1)+'</strong>'+(i.note?'<small>'+esc(i.note)+'</small>':'')+'</div>'+options(i.service||'here','service-'+i.id)+'</div>').join('')+'</div>')+
 '<p class="dialog-feedback" id="service-error" role="status"></p><button class="primary" type="submit">Сохранить</button></form>';
 openDialog(serviceDialog);
}
function editNotes(dish,requestedMode=null){
 const t=state.tables.find(t=>t.id===table);
 const units=t.items.filter(i=>i.dish===dish&&i.kitchen==='draft');
 if(!units.length)return;
 const distinct=[...new Set(units.map(i=>i.note||'').filter(Boolean))];
 const same=distinct.length<=1;
 const mixedService=new Set(units.map(i=>i.service||'here')).size>1;
 const mode=requestedMode??(same&&!mixedService?'common':'individual');
 const prior=distinct.length===1?distinct[0]:'';
 const initialCount=prior?units.filter(i=>i.note===prior).length:1;
 // Keep the already annotated servings first so edits do not silently move a note.
 const ordered=[...units].sort((a,b)=>Number(!!b.note)-Number(!!a.note));
 notes.innerHTML='<form id="note-form" data-mode="'+mode+'"><p class="eyebrow">ДЛЯ КУХНИ · '+placeName(t)+'</p><h2 id="notes-title">'+esc(units[0].name)+'</h2>'+
 (mode==='individual'?'<p class="note-help">Укажите пожелания для нужной порции. Примечания других порций сохранятся.</p>'+(!mixedService?btn('Один комментарий для выбранного количества','notes-common',dish,'small'):'')+'<div class="note-fields">'+units.map((i,n)=>'<label><span>Порция №'+(n+1)+' · '+serviceName(i.service)+'</span><input data-note-id="'+i.id+'" type="text" maxlength="120" placeholder="Например: без лука" value="'+esc(i.note||'')+'"></label>').join('')+'</div>':
 '<p class="note-help">Выберите, сколько из '+units.length+' порций нужно приготовить с этим пожеланием. Количество писать в комментарии не нужно.</p><div class="note-fields"><label><span>Количество порций с примечанием</span><div class="note-count-control"><input name="noteCount" type="number" inputmode="numeric" min="1" max="'+units.length+'" required value="'+initialCount+'"><span>из '+units.length+'</span>'+btn('Все','note-all',units.length,'small')+'</div></label><label><span>Примечание</span><input name="commonNote" type="text" maxlength="120" placeholder="Например: без лука" value="'+esc(prior)+'"></label>'+ordered.map(i=>'<input type="hidden" data-note-id="'+i.id+'" value="">').join('')+'</div>'+(units.length>1?btn('Разные комментарии по порциям','notes-individual',dish,'small'):'') )+
 '<div class="pay-buttons note-submit"><button class="secondary" type="button" data-action="notes-cancel">Отмена</button><button class="primary" type="submit">Сохранить</button></div></form>';
 openDialog(notes);notes.querySelector('input:not([type="hidden"])')?.focus();
}
document.addEventListener('input',e=>{
 if(e.target.id==='report-start'||e.target.id==='report-end'){reportDates[e.target.id==='report-start'?'start':'end']=e.target.value;return;}

 if(e.target.id==='admin-search'){adminQuery=e.target.value;render();return;}
 if(e.target.id==='ticket-search'){ticketQuery=e.target.value;kitchenPage=0;render();return;}
 if(e.target.id==='history-search'){historyQuery=e.target.value;historyPage=0;render();return;}
 if(e.target.id==='discount-percent'||e.target.id==='discount-reason'){const f=e.target.form;f.elements.preset.value='custom';updateDiscount(f);return;}
 if(e.target.id==='cash-received'){updateCash(e.target.form);return;}
 if(e.target.id==='table-search'){
   tableFilter=e.target.value;tableDialog.querySelector('#table-entries').innerHTML=tableEntries();return;
 }
 if(e.target.id!=='menu-search')return;
 query=e.target.value;
 const context=document.querySelector('#menu-context');if(context)context.hidden=!!query.trim();
 const grid=document.querySelector('#menu-grid');grid.innerHTML=menuCards();grid.scrollTop=0;
});
document.addEventListener('submit',async e=>{
 if(cancelStaleDialog(e.target)){e.preventDefault();return;}
 if(e.target.id==='report-date-form'){
   e.preventDefault();if(!owner())return;const f=e.target,start=f.elements.start.value,end=f.elements.end.value;
   reportDates={start,end};appliedDates={start,end};analyticsPeriod='custom';analyticsCustom=null;await loadCustomReport(true);return;
 }
 if(e.target.id==='auth-form'){e.preventDefault();await authSubmit(e.target);return;}
 if(e.target.id==='discount-form'){
   e.preventDefault();const f=e.target;
   updateDiscount(f);const percent=Number(f.elements.percent.value);
   const {table,orderId,expectedVersion,scope,ids,eligible}=discountContext;
   if(!ids.length||!String(f.elements.percent.value).trim())return;
   const expectedLines=eligible.filter(i=>ids.includes(i.id)).map(i=>({id:i.id,price:i.price,basePrice:i.basePrice??i.price,discountVersion:i.discount?.changeId??i.discount?.at??null,percent:i.discount?.percent??0}));
   const reason=f.elements.reason.value.trim()||(!percent?'Отмена скидки':'Изменение скидки');
   if(await op({action:'discount-apply',table,orderId,expectedVersion,scope,ids,expectedLines,percent,preset:f.elements.preset.value,reason})){adminDialog.close();flash(percent===0?'Скидка снята':'Скидка сохранена');}return;
 }
 if(e.target.id==='discount-settings-form'){
   e.preventDefault();const f=e.target;
   if(await op({action:'discount-settings',presets:Object.fromEntries(Object.keys(discountLabels).map(k=>[k,Number(f.elements[k].value)]))})){adminDialog.close();flash('Настройки скидок сохранены');}return;
 }
 if(e.target.id==='order-operation'){
   e.preventDefault();const f=e.target,mode=f.dataset.mode,base={table:Number(f.dataset.table),orderId:f.dataset.order};
   let req;if(mode==='cancel'){const ids=[...f.querySelectorAll('[name="cancelUnit"]:checked')].map(i=>i.value);if(!ids.length){adminDialog.querySelector('#admin-error').textContent='Выберите порции';return;}req={...base,action:'cancel-sent',ids,reason:f.elements.reason.value};}
   else if(mode==='split'){if(!updateSplit(f))return;const ids=[...f.querySelectorAll('[name="splitUnit"]:checked')].filter(i=>!i.disabled).map(i=>i.value),target=f.elements.target.selectedOptions[0];req={...base,action:'physical-split',ids,target:Number(target.value),targetOrderId:target.dataset.order||null,expectedSourceTotal:Number(f.dataset.sourceTotal),expectedTargetTotal:Number(target.dataset.total||0),expectedMovedTotal:[...f.querySelectorAll('[name="splitUnit"]:checked')].filter(i=>!i.disabled).reduce((n,i)=>n+Number(i.dataset.price||0),0)};}
   else{const target=f.querySelector('[name="target"]:checked');if(!target)return;req={...base,action:mode==='merge'?'table-merge':'table-transfer',target:Number(target.value),targetOrderId:target.dataset.order||null};}
   if(await op(req))adminDialog.close();return;
 }
 if(e.target.id==='attendance-form'){
   e.preventDefault();const f=e.target, startAt=inputTime(f.elements.start.value),endAt=inputTime(f.elements.end.value);
   if(startAt==null||endAt==null){adminDialog.querySelector('#admin-error').textContent='Укажите дату и время';return;}
   if(await op({action:'attendance-save',id:f.dataset.id||undefined,kind:f.dataset.kind,startAt,endAt,employeeId:f.elements.employee?.value||'',name:f.elements.name?.value||'',job:f.elements.job?.value||'',note:f.elements.note.value}))adminDialog.close();return;
 }
 if(e.target.id==='shift-form'){
   e.preventDefault();const f=e.target, action=f.dataset.action;const value=cashValue(f.elements.amount.value);
   if(value===null){adminDialog.querySelector('#admin-error').textContent='Проверьте сумму';return;}
   const req=action==='shift-open'?{action,openingCash:value}:action==='shift-expense'?{action,amount:value,reason:f.elements.reason.value}:{action,shiftId:f.dataset.id,countedCash:value,reason:f.elements.reason.value};
   if(await op(req))adminDialog.close();return;
 }
 if(e.target.id==='transfer-form'){
   e.preventDefault();const f=e.target;if(await op({action:'start',method:'transfer',table:Number(f.dataset.table),ids:JSON.parse(f.dataset.ids),expectedAmount:Number(f.dataset.amount),ref:f.elements.ref.value})){adminDialog.close();flash('Перевод записан. Ожидает сверки владельцем.');}return;
 }
 if(e.target.id==='staff-form'){e.preventDefault();await submitStaff(e.target);return;}
 if(e.target.id==='menu-form'){
  e.preventDefault();const f=e.target,elements=f.elements;
  const variants=[...f.querySelectorAll('.admin-variant')].map(row=>({id:row.dataset.sku||undefined,label:row.querySelector('[name="variantRu"]').value,labelVi:row.querySelector('[name="variantVi"]').value,price:cashValue(row.querySelector('[name="variantPrice"]').value),active:row.querySelector('[name="variantActive"]').checked}));
  if(await op({action:'menu-save',id:f.dataset.id||undefined,name:elements.name.value,nameVi:elements.nameVi.value,cat:elements.cat.value,sub:elements.sub.value,desc:elements.desc.value,active:elements.active.checked,variants}))adminDialog.close();
  return;
 }
 if(e.target.id==='delivery-form'){
   e.preventDefault();if(busy)return;
   const ref=e.target.elements.ref.value.trim();
   if(!ref){deliveryDialog.querySelector('#delivery-error').textContent='Введите номер заказа';return;}
   if(await op({action:'delivery-add',ref}))deliveryDialog.close();
   return;
 }
 if(e.target.id==='service-form'){
   e.preventDefault();
   const form=e.target,id=Number(form.dataset.table);
   const request=form.dataset.mode==='all'?{action:'service-all',table:id,service:form.querySelector('input:checked').value}:
   {action:'service-many',table:id,changes:[...form.querySelectorAll('[data-portion-id]')].map(row=>({id:row.dataset.portionId,service:row.querySelector('input:checked').value}))};
   if(await op(request))serviceDialog.close();
   return;
 }
 if(e.target.id==='cash-form'){
   e.preventDefault();
   const form=e.target, received=updateCash(form);
   if(busy||received===null||received<cashContext.amount)return;
   form.querySelector('[type=submit]').disabled=true;
   if(await op({action:'cash-pay',table:cashContext.table,ids:cashContext.ids,expectedAmount:cashContext.amount,received}))cashDialog.close();
   else form.querySelector('[type=submit]').disabled=false;
   return;
 }
 if(e.target.id==='table-form'){
   e.preventDefault();
   const number=Number(e.target.elements.number.value);
   if(await op({action:'table-add',number})){table=number;selected.clear();tableFilter='';tableDialog.querySelector('#table-search').value='';e.target.reset();tableDialog.querySelector('#table-feedback').textContent=tableName(number)+' добавлен';render();}
   return;
 }
 if(e.target.id==='refund-form'){
   e.preventDefault();
   const id=e.target.dataset.id;
   const ids=[...e.target.querySelectorAll('input[name="unit"]:checked')].map(i=>i.value);
   if(await op({action:'refund',id,ids,reason:e.target.elements.reason.value}))openOrder(id);
   return;
 }
 if(e.target.id!=='note-form')return;
 e.preventDefault();
 const fields=[...e.target.querySelectorAll('[data-note-id]')];
 if(e.target.dataset?.mode==='common'){
  const n=Number(e.target.elements.noteCount.value);
  if(!Number.isInteger(n)||n<1||n>fields.length){flash('Проверьте количество порций');return;}
 }
 const changes=fields.map((i,n)=>({id:i.dataset.noteId,note:e.target.dataset?.mode==='common'?(n<Number(e.target.elements.noteCount.value)?e.target.elements.commonNote.value:''):i.value}));
 if(await op({action:'notes',changes}))notes.close();
});
async function refresh(force=false){
 if(busy||authBusy){if(force)refreshQueued=true;return;}
 if(refreshInFlight){if(force)refreshQueued=true;return;}
 refreshInFlight=true;const serial=refreshSerial;
 try{
  const response=await fetch('/api/state',{cache:'no-store',signal:requestSignal()}),next=await response.json();
  if(serial!==refreshSerial||busy||authBusy)return;
  if(response.status===401){publicDemo=!!next.publicDemo;renderLogin(!!next.needsSetup,publicDemo);return;}
  if(!response.ok)throw Error();
  if(!validState(next)){
   syncReady=false;resetJournalView();state=undefined;authLayout(true);closeMutationDialogs();if(receipt?.open)receipt.close();root.innerHTML='<section class="panel empty">Сервер не поддерживает безопасные операции. Запустите обновлённый сервер V11A.</section>';return;
  }
  if(state&&sameActor(state,next)&&next.instance===state.instance&&next.version<state.version)return;
  const beforeJournal=journalStamp();
  let inspected,error;
  try{inspected=await journal.withExclusive(next.actor.id,scope=>inspectAndMigrate(scope,next.actor.id));}catch(e){error=e;}
  if(serial!==refreshSerial||busy||authBusy)return;
  if(error)journalFailure(error);else journalView(inspected);
  const journalChanged=beforeJournal!==journalStamp();
  const prior=state,wasReady=syncReady,changed=!prior||!sameActor(prior,next)||next.instance!==prior.instance||next.version!==prior.version;
  if(prior&&changed){
   const closed=closeMutationDialogs();selected.clear();reconcileArmed=false;
   if(!sameActor(prior,next)||next.instance!==prior.instance){clearToast();if(receipt?.open)receipt.close();staff=[];staffLoaded=false;analyticsCustom=null;appliedDates=null;analyticsPeriod='day';}
   if(closed)flash('Данные изменились. Откройте окно заново.');
   customSerial++;customPending=false;customAttempt='';
  }
  if(!state&&next.actor.role==='owner'&&!location.hash)view='admin';
  authScreen=false;syncReady=true;
  if(changed||journalChanged||!wasReady||next.analytics?.today!==state?.analytics?.today||JSON.stringify(next.actor)!==JSON.stringify(state?.actor)){
   applyAccepted(next);if(!state.catalog&&category==='Супы')category='Все';render();
  }
  if(analyticsPeriod==='custom'&&appliedDates)void loadCustomReport();
  document.querySelector('#connection').textContent='● ДЕМО · БЕЗ ОПЛАТЫ';
 }catch{
  if(serial===refreshSerial){syncReady=false;closeMutationDialogs();document.querySelector('#connection').textContent='○ НЕТ СВЯЗИ';render();}
 }finally{
  refreshInFlight=false;if(refreshQueued){refreshQueued=false;if(!busy&&!authBusy)void refresh();else refreshQueued=true;}
 }
}
async function op(args){
 if(busy||authBusy)return false;
 if(pendingMutation||journalForeign||recoveryBroken||!journalReady||!syncReady||!validState(state)){flash('Новые операции заблокированы. Проверьте состояние и журнал.');render();return false;}
 let record;
 try{
  const mutation={protocol:1,requestId:newRequestId(),expectedVersion:state.version,expectedInstance:state.instance};
  if(!uuidPattern.test(mutation.requestId))throw Error('Некорректный идентификатор запроса');
  record={actorId:state.actor.id,body:JSON.stringify({table,...args,mutation})};
 }catch(e){flash(e.message);return false;}
 busy=true;fence();let committed=false;const previousTicket=state.tickets[0]?.id;
 try{
 const result=await journal.withExclusive(record.actorId,async scope=>{
  if(requireJournal(scope,record.actorId).status!=='empty')return {kind:'blocked'};
  const entry=scope.retain(record);journalView({status:'owned',entry});
  return await sendProtected(scope,entry);
 });
 if(result.kind==='blocked'){flash('Сначала проверьте незавершённую операцию.');return false;}
 if(result.kind==='unknown'){
  syncReady=false;closeMutationDialogs();flash('Результат операции не подтверждён. Проверьте историю и результат операции. Не отправляйте запрос повторно.');return false;
 }
 if(result.kind==='rejected'){
  if(result.stale){syncReady=false;closeMutationDialogs();selected.clear();flash('Данные изменились. Проверьте заказ и выполните операцию заново.');return false;}
  throw Error(result.message);
 }
 if(result.replayed){closeMutationDialogs();selected.clear();flash('Операция уже была выполнена. Проверьте историю.');return false;}
 committed=true;
 if(['table-transfer','table-merge','physical-split','cancel-sent'].includes(args.action)){
   if(args.target){table=args.target;selected.clear();newService='here';mobileOrderTab='menu';mobileCashTab='items';}
   const latest=state.tickets[0];
   if(latest?.kind&&latest.id!==previousTicket){if(adminDialog?.open)adminDialog.close();showTicket(latest.id,true);}
   flash(args.action==='cancel-sent'?'Отмена записана':args.action==='table-merge'?'Столы объединены':args.action==='physical-split'?'Заказ разделён':'Заказ перенесён');
 }
 if(args.action==='delivery-add'){const t=state.tables.find(t=>t.source==='yandex'&&t.ref===args.ref.trim());if(t){table=t.id;view='floor';selected.clear();history.replaceState(null,'','#floor');}}
 if(args.action==='start'||args.action==='cash-pay'||args.action==='delivery-ready')selected.clear();
 if(args.action==='cash-pay')flash('Наличные приняты (демо) · Сдача: '+money(state.receipts[0].change));
 if(args.action==='send'){showTicket(state.tickets[0].id,true,true);flash('Кухонный талон создан');}
 if(args.action==='finish')flash(args.status==='declined'?'Отклонено. Позиции снова доступны':state.tables.find(t=>t.id===(args.table??table))?.items.length?'Оплата подтверждена':'Оплата подтверждена. Стол свободен');
 return true;
 }catch(e){
 if(e instanceof JournalError){journalFailure(e);flash(e.message);return false;}
 if(committed){closeMutationDialogs();flash('Операция подтверждена. Не удалось обновить окно или печать. Проверьте историю.');return true;}
 const local=(args.action.startsWith('discount-')||['table-transfer','table-merge','physical-split','cancel-sent'].includes(args.action)||args.action.startsWith('shift-')||args.action.startsWith('attendance-')||args.method==='transfer'||args.action==='finish'&&adminDialog?.open)?adminDialog?.querySelector('#admin-error'):args.action==='menu-save'?adminDialog?.querySelector('#admin-error'):args.action==='delivery-add'?deliveryDialog?.querySelector('#delivery-error'):args.action.startsWith('service-')?serviceDialog?.querySelector('#service-error'):args.variant?variantsDialog.querySelector('#variant-error'):args.action==='cash-pay'?cashDialog.querySelector('#cash-error'):args.action==='refund'?historyDialog.querySelector('#refund-feedback'):args.action.startsWith('table-')?tableDialog.querySelector('#table-feedback'):null;
 if(local)local.textContent=e.message;else flash(e.message);return false;
 }finally{busy=false;render();if(!syncReady||refreshQueued)void refresh(true);}
}
document.addEventListener('change',e=>{
 if(e.target.id==='report-start'||e.target.id==='report-end'){reportDates[e.target.id==='report-start'?'start':'end']=e.target.value;return;}
 if(e.target.id==='shift-date'){shiftDate=e.target.value;render();return;}

 if(e.target.id==='admin-cat'){adminCat=e.target.value;render();return;}
 if(e.target.name==='cancelUnit'){updateCancel(e.target.form);return;}
 if(e.target.name==='splitUnit'||e.target.name==='target'&&e.target.form?.dataset.mode==='split'){updateSplit(e.target.form);return;}
 if(e.target.name==='discountUnit'){updateDiscount(e.target.form);return;}
 if(e.target.name==='unit'){updateRefund(e.target.form);return;}
 if(!e.target.dataset.unit)return;
 const id=e.target.dataset.unit;if(e.target.checked)selected.add(id);else selected.delete(id);
 render();root.querySelector('[data-unit="'+id+'"]')?.focus();});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.view){if(!state||!Object.hasOwn(sectionNames,b.dataset.view)||b.dataset.view==='admin'&&!owner()||b.dataset.view==='report'&&!canShift())return;view=b.dataset.view;history.replaceState(null,'','#'+view);render();globalThis.window?.scrollTo?.(0,0);if(view==='admin'&&['staff','shifts'].includes(adminTab))loadStaff();return;}
 const {action,id}=b.dataset;
 if(action==='mutation-retry'){void retryPendingMutation();return;}
 if(action==='mutation-reconcile'){void reconcilePending();return;}
 if(cancelStaleDialog(b))return;
 if(action==='logout'){logout();return;}
 if(action==='admin-open'&&owner()&&['report','menu','staff','shifts','history'].includes(id)){adminTab=id;view='admin';history.replaceState(null,'','#admin');render();globalThis.window?.scrollTo?.(0,0);if(['staff','shifts'].includes(id))loadStaff();return;}
 if(b.dataset.demoMode){publicDemoLogin(b.dataset.demoMode);return;}
 if(action==='discount-open'){discountDialog(id);return;}
 if(action==='discount-settings-open'&&owner()){discountSettings();return;}
 if(action==='cancel-select'||action==='split-select'||action==='discount-select'){
   const f=b.closest('form');if(!f)return;
   const selector=action==='cancel-select'?'[name="cancelUnit"]':action==='split-select'?'[name="splitUnit"]':'[name="discountUnit"]';
   for(const box of f.querySelectorAll(selector))box.checked=id==='all';
   if(action==='cancel-select')updateCancel(f);else if(action==='split-select')updateSplit(f);else updateDiscount(f);return;
 }
 if(action==='discount-preset'){
   const f=b.closest('form');if(!f)return;
   f.elements.percent.value=id==='remove'?0:state.discountPresets[id];
   f.elements.preset.value=id==='remove'?'custom':id;
   f.elements.reason.value=id==='remove'?'Отмена скидки':discountLabels[id];
   updateDiscount(f);return;
 }
 if(action==='order-actions'){orderActions();return;}
 if(action==='order-op'){orderActions(id);return;}
 if(action==='attendance-self'){if(!id)op({action:'attendance-start'}).then(ok=>{if(ok)flash('Рабочая смена начата');});else{adminDialog.innerHTML='<div class="dialog-head"><h2 id="admin-title">Завершить рабочую смену?</h2>'+btn('Отмена','admin-close','','small')+'</div><p>Время окончания сохранится в табеле.</p><p id="admin-error" class="dialog-feedback"></p>'+btn('Завершить','attendance-end-confirm',id,'primary');openDialog(adminDialog);}return;}
 if(action==='attendance-end-confirm'){op({action:'attendance-end',id}).then(ok=>{if(ok){adminDialog.close();flash('Рабочая смена завершена');}});return;}
 if(action==='attendance-month'&&owner()){attendanceMonth=monthAdd(attendanceMonth,Number(id));render();return;}
 if(action==='attendance-new'&&owner()){if(!staffLoaded)loadStaff().then(()=>attendanceEditor(id));else attendanceEditor(id);return;}
 if(action==='attendance-edit'&&owner()){attendanceEditor('actual',id);return;}
 if(action==='workspace-switch'&&owner()){view=view==='admin'?'floor':'admin';history.replaceState(null,'','#'+view);render();return;}
 if(action==='shift-open'||action==='shift-expense'||action==='shift-close')shiftDialog(action);
 if(action==='shift-print')printShift(id);
 if(action==='transfer-open')transferDialog();
 if(action==='transfer-confirm'||action==='transfer-decline'){
   const [tab,sale]=id.split('|');
   if(owner())transferReview(Number(tab),sale,action==='transfer-confirm'?'paid':'declined');
 }
 if(action==='transfer-review-submit'&&owner())op({action:'finish',table:Number(b.dataset.table),id:b.dataset.sale,status:b.dataset.status}).then(ok=>{if(ok)adminDialog.close();});
 if(action==='shift-date-clear'){shiftDate='';render();return;}
 if(action==='analytics-period'&&owner()&&['day','week','month'].includes(id)){analyticsPeriod=id;customSerial++;customPending=false;render();return;}
 if(action==='admin-category'&&owner()){adminCat=id;render();return;}
 if(action==='admin-tab'&&owner()){adminTab=id;render();globalThis.window?.scrollTo?.(0,0);if(id==='staff'||id==='shifts')loadStaff();}
 if(action==='admin-close')adminDialog.close();
 if(action==='menu-new'&&owner())menuEditor();
 if(action==='menu-edit'&&owner())menuEditor(id);
 if(action==='menu-toggle'&&owner()){const p=state.catalog.find(p=>p.id===id);if(p)op({action:'menu-toggle',id,active:p.active===false});}
 if(action==='menu-variant'&&owner()){
  const target=adminDialog.querySelector('#admin-variants');
  if(target.children.length<20)target.insertAdjacentHTML('beforeend',variantEditor());
 }
 if(action==='staff-new'&&owner())staffEditor();
 if(action==='staff-edit'&&owner())staffEditor(id);

 if(action==='delivery-new')openDelivery();
 if(action==='delivery-close'&&!busy)deliveryDialog.close();
 if(action==='delivery-ready')op({action:'delivery-ready'}).then(ok=>{if(ok){view='cash';history.replaceState(null,'','#cash');render();flash('Заказ собран. Талон в архиве кухни');}});
 if(action==='ticket-filter'){ticketFilter=id;ticketQuery='';kitchenPage=0;render();}
 if(action==='ticket-page'){kitchenPage+=Number(id);render();}
 if(action==='kitchen-detail')kitchenDetails(id);
 if(action==='reprint')showReceipt(id,true);
 if(action==='service-fast')op({action:'service-all',service:id});
 if(action==='service-item')openService(id);
 if(action==='service-close')serviceDialog.close();
 if(action==='service-bulk')for(const radio of serviceDialog.querySelectorAll('input[type="radio"]'))radio.checked=radio.value===id;
 if(action==='hall-filter'){hallFilter=id;render();return;}
 if(action==='order-mobile-tab'){mobileOrderTab=id;render();return;}
 if(action==='cash-mobile-tab'){mobileCashTab=id;render();return;}
 if(action==='hall-open'){table=Number(id);view='floor';selected.clear();newService='here';mobileOrderTab='menu';mobileCashTab='items';history.replaceState(null,'','#floor');render();globalThis.window?.scrollTo?.(0,0);}
 if(action==='go-cash'){view='cash';selected.clear();mobileCashTab='items';history.replaceState(null,'','#cash');render();globalThis.window?.scrollTo?.(0,0);}
 if(action==='table'){table=Number(id);selected.clear();newService='here';mobileOrderTab='menu';mobileCashTab='items';if(tableDialog?.open)tableDialog.close();render();}
 if(action==='table-picker'||action==='table-manage')showTables(action==='table-manage');
 if(action==='table-close')tableDialog.close();
 if(action==='table-delete'&&window.confirm('Удалить '+tableName(id)+'? История сохранится.'))op({action:'table-remove',table:Number(id)}).then(ok=>{if(ok)tableDialog.querySelector('#table-feedback').textContent=tableName(id)+' удалён';});
 if(action==='history-open'||action==='refund-open')openOrder(id,action==='refund-open'?'refund':'detail');
 if(action==='history-close')historyDialog.close();
 if(action==='history-filter'){historyFilter=id;historyPage=0;render();}
 if(action==='history-page'){historyPage+=Number(id);render();}
 if(action==='refund-all'){const form=b.closest('form');const boxes=[...form.querySelectorAll('input[name="unit"]')];const all=boxes.every(i=>i.checked);boxes.forEach(i=>i.checked=!all);updateRefund(form);}

 if(action==='category'){category=id;subcat='';query='';const grid=document.querySelector('#menu-grid');if(grid)grid.scrollTop=0;render();}
 if(action==='subcat'){subcat=id;query='';const grid=document.querySelector('#menu-grid');if(grid)grid.scrollTop=0;render();}
 if(action==='variants')showVariants(id);
 if(action==='variant-close'&&!busy)variantsDialog.close();
 if(action==='variant-add'&&!busy){
   const el=b;el.disabled=true;
   op({action:'add',dish:id,variant:true}).then(ok=>{if(ok)variantsDialog.close();else el.disabled=false;});
 }
 if(action==='add')op({action,dish:id});
 if(action==='remove')op({action,id});
 if(action==='send')op({action});
 if(action==='note-all'){const form=b.closest('form');if(form)form.elements.noteCount.value=id;}
 if(action==='notes')editNotes(id);
 if(action==='notes-common')editNotes(id,'common');
 if(action==='notes-individual')editNotes(id,'individual');
 if(action==='notes-cancel')notes.close();
 if(action==='ticket')showTicket(id,true,false,true);
 if(action==='ticket-group')showTicket(id,true,true,true);
 if(action==='jump'){if(view==='floor')mobileOrderTab='order';if(view==='cash')mobileCashTab='pay';render();document.querySelector('#order-panel')?.scrollIntoView({block:'start',behavior:'smooth'});}
 if(action==='select-all'||action==='select-none'){
   const t=state.tables.find(t=>t.id===table);
   if(t&&!t.sales.some(s=>s.status==='pending'&&s.method!=='transfer')){
     selected=new Set(action==='select-all'?t.items.filter(i=>i.kitchen==='sent'&&i.payment==='unpaid').map(i=>i.id):[]);
     render();
   }
 }
 if(action==='cash-open')showCash();
 if(action==='cash-close'&&!busy)cashDialog.close();
 if(action==='cash-exact'){
   const form=b.closest('form');form.elements.received.value=(cashContext.amount/100).toFixed(2).replace('.',',');updateCash(form);
 }
 if(action==='card'||action==='sbp'){const items=state.tables.find(t=>t.id===table)?.items.filter(i=>selected.has(i.id))||[];op({action:'start',ids:[...selected],expectedAmount:sum(items),method:action});}
 if(action==='paid'||action==='declined')op({action:'finish',id,status:action});
 if(action==='receipt')showReceipt(id);
 if(action==='dismiss')receipt.close();
 if(action==='print')window.print();
});
globalThis.window?.addEventListener?.('storage',event=>{
 if(event.key!==JOURNAL_KEY&&event.key!==null)return;
 reconcileArmed=false;
 if(!busy&&!authBusy){fence();resetJournalView();render();}
 void refresh(true);
});
refresh();setInterval(refresh,900);

