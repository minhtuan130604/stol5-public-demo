import { webcrypto } from 'node:crypto';
export const mockActor={id:'ui-test',role:'owner',name:'UI Test',refund:true};
export function memorySessionStorage(){
 const entries=new Map();return {getItem:k=>entries.has(k)?entries.get(k):null,setItem:(k,v)=>entries.set(k,String(v)),removeItem:k=>entries.delete(k)};
}
export function uiContext(env,{floor=true,storage=memorySessionStorage()}={}){
 if(floor&&!env.location.hash)env.location.hash='#floor';
 return {...env,crypto:webcrypto,AbortSignal,sessionStorage:storage};
}
export function mockState(desk,actor=mockActor){
 const {_mutationLedger,...state}=desk.snapshot();return {...state,actor,mutationProtocol:1};
}
export function response(data,status=200){return {ok:status>=200&&status<300,status,json:async()=>data};}
export function mockDeskFetch(desk,path,options,actor=mockActor){
 if(path==='/api/action'&&options?.method==='POST'){
  try{
   const r=desk.applyMutation(JSON.parse(options.body),actor);
   return response({...mockState(desk,actor),mutationAck:r.ack});
  }catch(e){const s=desk.snapshot();return response({error:e.message,code:e.code,version:s.version,instance:s.instance},e.status||409);}
 }
 return response(mockState(desk,actor));
}
