import { createHash } from 'node:crypto';

export const MUTATION_LIMIT = 10000;
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const version=v=>Number.isSafeInteger(v)&&v>=0;
const identifier=v=>typeof v==='string'&&v.length>0&&v.length<=128;
export function mutationError(code,message,status=409){
 const e=Error(message);e.code=code;e.status=status;return e;
}
const invalid=()=>{throw mutationError('INVALID_MUTATION','Некорректный протокол изменения',400);};
function canonical(v,depth=0){
 if(depth>40)invalid();
 if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
 if(typeof v==='number'){if(!Number.isFinite(v))invalid();return JSON.stringify(v);}
 if(Array.isArray(v))return '['+v.map(x=>canonical(x,depth+1)).join(',')+']';
 if(object(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k],depth+1)).join(',')+'}';
 invalid();
}
export function parseMutation(input){
 if(!object(input)||!object(input.mutation)||typeof input.action!=='string'||input.action.length>80||!input.action)invalid();
 const m=input.mutation;
 if(Object.keys(m).sort().join(',')!=='expectedInstance,expectedVersion,protocol,requestId'||m.protocol!==1||typeof m.requestId!=='string'||!idPattern.test(m.requestId)||!identifier(m.expectedInstance)||!version(m.expectedVersion))invalid();
 // Fingerprint exact original, canonical JSON, before server-side enrichment.
 return {requestId:m.requestId,expectedInstance:m.expectedInstance,expectedVersion:m.expectedVersion,fingerprint:createHash('sha256').update(canonical(input)).digest('hex')};
}
export function validateMutationLedger(state){
 if(!Object.hasOwn(state,'_mutationLedger'))return;
 const rows=state._mutationLedger;
 if(!Array.isArray(rows)||rows.length>MUTATION_LIMIT||!version(state.version))throw Error('Некорректный журнал запросов');
 const seen=new Set();let last=0;
 for(const r of rows){
  if(!object(r)||Object.keys(r).sort().join(',')!=='actorId,appliedVersion,fingerprint,requestId'||typeof r.requestId!=='string'||!idPattern.test(r.requestId)||seen.has(r.requestId)||!identifier(r.actorId)||typeof r.fingerprint!=='string'||!(/^[a-f0-9]{64}$/).test(r.fingerprint)||!version(r.appliedVersion)||r.appliedVersion<=last||r.appliedVersion>state.version)throw Error('Некорректный журнал запросов');
  seen.add(r.requestId);last=r.appliedVersion;
 }
}
