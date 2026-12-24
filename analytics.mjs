// Sales are recognised on payment date, refunds on refund date, expenses on expense date.
// All amounts are integer kopecks. Calendar boundaries use Moscow time.
const tz='Europe/Moscow';
const format=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'});
const day=at=>Number.isFinite(at)?format.format(at):'';
const iso=d=>d.toISOString().slice(0,10);
const shiftDay=(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return iso(x);};
const monthStart=d=>d.slice(0,7)+'-01';
const prevMonth=d=>{const x=new Date(monthStart(d)+'T00:00:00Z');x.setUTCMonth(x.getUTCMonth()-1);return iso(x);};
const range=(start,end)=>({start,end});
const includes=(r,d)=>d>=r.start&&d<=r.end;
const methods=['cash','card','sbp','transfer'];
const namePart=n=>String(n||'').split(' · ')[0];
const newDish=(name,nameVi)=>({name,nameVi,sold:0,refundQty:0,gross:0,refunds:0});
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&iso(new Date(d+'T00:00:00Z'))===d;
export function analyzeBusiness(state,at=Date.now(),custom=null){
 const today=day(at),yesterday=shiftDay(today,-1),ms=monthStart(today),pm=prevMonth(today);
 const monthDays=Number(today.slice(8)),prevEnd=shiftDay(ms,-1),compareEnd=shiftDay(pm,Math.min(monthDays,Number(prevEnd.slice(8)))-1);
 const windows={day: {current:range(today,today),previous:range(yesterday,yesterday)},week:{current:range(shiftDay(today,-6),today),previous:range(shiftDay(today,-13),shiftDay(today,-7))},month:{current:range(ms,today),previous:range(pm,compareEnd)}};
 if(custom){
  const {start,end}=custom;
  if(!validDay(start)||!validDay(end)||start<'1970-01-01'||start>end||end>today)throw new Error('Проверьте даты: начало не позже конца, даты не позже сегодня');
  const days=(Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000+1;
  if(days>366)throw new Error('Выберите период не более 366 дней');
  windows.custom={current:range(start,end),previous:range(shiftDay(start,-days),shiftDay(start,-1))};
 }
 const sales=(state.receipts||[]).filter(r=>r.method!=='yandex'&&methods.includes(r.method)&&r.source!=='yandex'&&day(r.at));
 const refunds=(state.orders||[]).filter(o=>o.source!=='yandex').flatMap(o=>(o.refunds||[]).map(r=>({...r,lines:(o.lines||[]).filter(i=>(r.ids||[]).includes(i.id))}))).filter(r=>day(r.at));
 const expenses=(state.shifts||[]).flatMap(s=>(s.entries||[]).filter(e=>e.type==='expense'&&day(e.at)));
 const catalog=state.managedCatalog||state.catalog||[];
 const productByDish=new Map(catalog.flatMap(p=>(p.variants||[]).map(v=>[v.id,p])));
 const metrics=(window,ranking=false)=>{
  const payments=Object.fromEntries(methods.map(m=>[m,0])),refundMethods={...payments};
  let gross=0,discounts=0,returned=0,spent=0,sold=0,refundQty=0,receipts=0;
  const orderIds=new Set(),dishes=new Map(),timeline=new Map();
  for(let d=window.start;d<=window.end;d=shiftDay(d,1))timeline.set(d,{date:d,gross:0,refunds:0,expenses:0});
  function dish(i){const p=productByDish.get(i.dish);const name=p?.name||namePart(i.name),vi=p?.nameVi||namePart(i.nameVi);const key=name.toLocaleLowerCase('ru');if(!dishes.has(key))dishes.set(key,newDish(name,vi));return dishes.get(key);}
  if(ranking)for(const p of catalog.filter(p=>p.active!==false&&(p.variants||[]).some(v=>v.active!==false)))dish({name:p.name,nameVi:p.nameVi});
  for(const s of sales){const d=day(s.at);if(!includes(window,d))continue;gross+=s.amount;payments[s.method]+=s.amount;receipts++;orderIds.add(s.orderId||s.id);timeline.get(d).gross+=s.amount;
   for(const i of s.lines||[]){sold++;discounts+=i.discount?.amount||0;if(ranking){const p=dish(i);p.sold++;p.gross+=i.price||0;}}
  }
  for(const r of refunds){const d=day(r.at);if(!includes(window,d))continue;returned+=r.amount;timeline.get(d).refunds+=r.amount;refundQty+=r.ids?.length||0;
   for(const p of r.payments||[])if(methods.includes(p.method))refundMethods[p.method]+=p.amount;
   if(ranking)for(const i of r.lines){const p=dish(i);p.refundQty++;p.refunds+=i.price||0;}
  }
  for(const e of expenses){const d=day(e.at);if(!includes(window,d))continue;spent+=e.amount;timeline.get(d).expenses+=e.amount;}
  const ranked=[...dishes.values()].sort((a,b)=>b.sold-a.sold||b.gross-a.gross||a.name.localeCompare(b.name,'ru'));
  const low=ranked.filter(x=>x.sold>0).sort((a,b)=>a.sold-b.sold||a.gross-b.gross||a.name.localeCompare(b.name,'ru'));
  const zero=ranked.filter(x=>x.sold===0&&catalog.some(p=>p.name.toLocaleLowerCase('ru')===x.name.toLocaleLowerCase('ru')&&p.active!==false&&(p.variants||[]).some(v=>v.active!==false)));
  return {...window,gross,discounts,refunds:returned,net:gross-returned,expenses:spent,afterExpenses:gross-returned-spent,receipts,orders:orderIds.size,sold,refundQty,averageReceipt:receipts?Math.round(gross/receipts):0,payments,refundMethods,timeline:[...timeline.values()].map(x=>({...x,net:x.gross-x.refunds})),...(ranking?{top:ranked.filter(x=>x.sold>0).slice(0,10),low:low.slice(0,8),zero:zero.slice(0,10),zeroCount:zero.length}:{})};
 };
 return {today,periods:Object.fromEntries(Object.entries(windows).map(([k,w])=>[k,{current:metrics(w.current,true),previous:metrics(w.previous)}]))};
}
