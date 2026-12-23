import { mkdirSync,chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { createCloudService } from '../cloud/service.mjs';
import { accountStore,sessionStore } from '../cloud/store.mjs';

export async function nodeCloud(env){
  if(!env.WANXIANG_CLIENT_ID)return null;
  const { DatabaseSync }=await import('node:sqlite');
  const directory=resolve('.local');
  mkdirSync(directory,{recursive:true,mode:0o700});
  chmodSync(directory,0o700);
  const accounts=env.WANXIANG_MODE==='accounts';
  const db=new DatabaseSync(resolve(directory,accounts?'player-archives.sqlite':'cloud-sessions.sqlite'));
  const query=(statement,...params)=>db.prepare(statement).all(...params);
  return createCloudService({env,store:sessionStore(query),archives:accounts?accountStore(query):undefined});
}

export async function handleCloud(request,response,service){
  if(!service){
    response.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});
    response.end(JSON.stringify({error:'unconfigured'}));return;
  }
  const url=new URL(request.url,'http://localhost');
  const result=await service(new Request(url,{
    method:request.method,headers:request.headers,
    ...(!['GET','HEAD'].includes(request.method)?{body:Readable.toWeb(request),duplex:'half'}:{}),
  }));
  response.writeHead(result.status,Object.fromEntries(result.headers));
  response.end(Buffer.from(await result.arrayBuffer()));
}
