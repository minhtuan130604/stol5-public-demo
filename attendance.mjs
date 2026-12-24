// Staff attendance is separate from the cash drawer shift. All instants are UTC ms,
// displayed and grouped in Europe/Moscow. Only owner corrections can alter a recorded interval.
const expect=(v,msg)=>{if(!v)throw Error(msg)};
const actorRef=a=>({id:a.id,name:a.name,role:a.role});
const text=(v,max,required=false)=>{expect(typeof v==='string'&&v.trim().length<=max&&(!required||v.trim())&&!/[\x00-\x1f\x7f]/.test(v),'Проверьте текстовые поля');return v.trim()};
const time=v=>{expect(Number.isSafeInteger(v)&&v>=Date.UTC(2000,0,1)&&v<=Date.UTC(2100,0,1),'Некорректная дата или время');return v};
const intersects=(a,b)=>a.startAt<(b.endAt??Infinity)&&b.startAt<(a.endAt??Infinity);
const roleNames={owner:'Владелец',manager:'Менеджер',cashier:'Кассир',waiter:'Официант'};
export function applyAttendance(state,input,actor,{now,uuid}){
 expect(actor?.id,'Необходимо войти в систему');
 const records=state.attendance??=[],at=now(),action=input.action;
 const own=()=>records.filter(r=>r.personId===actor.id&&r.kind==='actual');
 if(action==='attendance-start'){
   expect(!own().some(r=>r.endAt==null),'Рабочая смена уже начата');
   expect(!own().some(r=>intersects(r,{startAt:at,endAt:null})),'Рабочие смены пересекаются');
   records.unshift({id:uuid(),personId:actor.id,name:actor.name,job:roleNames[actor.role]||actor.role,kind:'actual',startAt:at,endAt:null,source:'account',createdBy:actorRef(actor),createdAt:at,changes:[]});return;
 }
 if(action==='attendance-end'){
   const r=own().find(r=>r.id===input.id&&r.endAt==null);expect(r,'Активная рабочая смена не найдена');
   expect(at>r.startAt,'Смена только что началась');r.endAt=at;r.endedBy=actorRef(actor);return;
 }
 expect(actor.role==='owner','Только владелец');
 expect(action==='attendance-save','Неизвестная операция');
 const prior=input.id?records.find(r=>r.id===input.id):null;
 expect(!input.id||prior,'Запись не найдена');
 const kind=prior?.kind??input.kind;expect(['plan','actual'].includes(kind),'Неверный тип записи');
 const startAt=time(input.startAt),endAt=time(input.endAt);expect(endAt>startAt&&endAt-startAt<=36*3600000,'Укажите интервал до 36 часов');
 if(kind==='actual')expect(endAt<=at,'Фактическая смена не может закончиться в будущем');
 const note=text(input.note??'',160,!!prior);
 let personId,name,job;
 if(prior){({personId,name,job}=prior);}
 else if(input.subject){const account=input.subject;personId=account.id;name=account.name;job=roleNames[account.role]||account.role;}
 else{name=text(input.name,60,true);job=text(input.job,40,true);personId='manual:'+name.toLocaleLowerCase('ru')+'|'+job.toLocaleLowerCase('ru');}
 const next={id:prior?.id??uuid(),personId,name,job,kind,startAt,endAt,source:prior?.source??'manual',createdBy:prior?.createdBy??actorRef(actor),createdAt:prior?.createdAt??at,note,changes:prior?[...(prior.changes||[]),{at,by:actorRef(actor),previous:{startAt:prior.startAt,endAt:prior.endAt,note:prior.note??''},reason:note}]:[]};
 expect(!records.some(r=>r.id!==next.id&&r.personId===personId&&r.kind===kind&&intersects(r,next)),'Рабочие смены одного сотрудника пересекаются');
 if(prior)records[records.indexOf(prior)]=next;else records.unshift(next);
}
