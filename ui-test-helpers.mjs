import { createMutationJournal,JOURNAL_KEY,JournalError } from './public/mutation-journal.mjs';
import { webcrypto } from 'node:crypto';
import { parseMutation } from './mutation.mjs';
export const mockActor={id:'ui-test',role:'owner',name:'UI Test',refund:true};
export function memorySessionStorage(){
 const entries=new Map();return {getItem:k=>entries.has(k)?entries.get(k):null,setItem:(k,v)=>entries.set(k,String(v)),removeItem:k=>entries.delete(k)};
}
export function memoryLocks(){
 const held=new Set();
 return {async request(name,options,callback){
  if(options.mode!=='exclusive'||options.ifAvailable!==true)throw Error('Unexpected lock options');
  if(held.has(name))return callback(null);
  held.add(name);try{return await callback({name,mode:'exclusive'});}finally{held.delete(name);}
 }};
}
// Execute the exact browser app body in VM DOM harnesses with the real
// journal implementation imported once and injected browser primitives.
export function appSource(source){
 const line="import {createMutationJournal,JOURNAL_KEY,JournalError} from './mutation-journal.mjs';";
 if(!source.startsWith(line))throw Error('Unexpected app import');
 return source.slice(line.length);
}
export function uiContext(env,{floor=true,storage=memorySessionStorage(),legacy=memorySessionStorage(),locks=memoryLocks()}={}){
 if(floor&&!env.location.hash)env.location.hash='#floor';
 return {...env,crypto:webcrypto,AbortSignal,sessionStorage:legacy,createMutationJournal:()=>createMutationJournal({storage,locks,randomId:()=>webcrypto.randomUUID()}),JOURNAL_KEY,JournalError};
}
export function mockState(desk,actor=mockActor){
 const {_mutationLedger,...state}=desk.snapshot();return {...state,actor,mutationProtocol:1,mutationActorBinding:1,mutationReconciliation:1};
}
export function response(data,status=200){return {ok:status>=200&&status<300,status,json:async()=>data};}
export function mockDeskFetch(desk,path,options,actor=mockActor){
 if(path==='/api/mutation-status'&&options?.method==='POST'){
  if(options.headers?.['X-Stol5-Actor']!==undefined&&options.headers['X-Stol5-Actor']!==actor.id)return response({code:'ACTOR_CHANGED'},409);
  try{
   const input=JSON.parse(options.body),m=input.mutation,s=desk.snapshot(),row=(s._mutationLedger??[]).find(x=>x.requestId===m.requestId);
   const parsed=parseMutation(input);
   if(!row)return response({status:'UNKNOWN',instance:s.instance,revision:s.version});
   if(row.actorId!==actor.id)return response({status:'UNKNOWN',instance:s.instance,revision:s.version});
   if(row.fingerprint!==parsed.fingerprint)return response({status:'CONFLICT',instance:s.instance,revision:s.version});
   return response({status:'APPLIED',requestId:row.requestId,appliedVersion:row.appliedVersion,instance:s.instance,revision:s.version});
  }catch{return response({error:'invalid'},400);}
 }
 if(path==='/api/action'&&options?.method==='POST'){
  if(options.headers?.['X-Stol5-Actor']!==undefined&&options.headers['X-Stol5-Actor']!==actor.id)return response({code:'ACTOR_CHANGED'},409);
  try{
   const r=desk.applyMutation(JSON.parse(options.body),actor);
   return response({...mockState(desk,actor),mutationAck:r.ack});
  }catch(e){const s=desk.snapshot();return response({error:e.message,code:e.code,version:s.version,instance:s.instance},e.status||409);}
 }
 return response(mockState(desk,actor));
}
