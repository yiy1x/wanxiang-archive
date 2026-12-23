import { DurableObject } from 'cloudflare:workers';
import { createCloudService } from './service.mjs';
import { accountStore,sessionStore } from './store.mjs';

export class ArchiveSessions extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    const query=(statement,...params)=>ctx.storage.sql.exec(statement,...params).toArray();
    const store=sessionStore(query);
    this.store=store;
    if(ctx.storage.getAlarm)ctx.blockConcurrencyWhile(async()=>{if(!await ctx.storage.getAlarm())await ctx.storage.setAlarm(Date.now()+86400000);});
    const archives=env.WANXIANG_MODE==='accounts'?accountStore(query):undefined;
    this.handle=createCloudService({env,store,archives});
  }
  async fetch(request){return this.handle(request);}
  async alarm(){this.store.sweep(Date.now());await this.ctx.storage.setAlarm(Date.now()+86400000);}
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/health')return Response.json({service:'wanxiang-cloud',version:1},{headers:{'Cache-Control':'no-store'}});
    if(!url.pathname.startsWith('/api/cloud/'))return new Response('Not Found',{status:404});
    try{
      const stub=env.ARCHIVE_SESSIONS.getByName(env.WANXIANG_MODE==='accounts'?'player-archives-v1':'personal-vault');
      return await stub.fetch(request);
    }catch{
      let origin;try{origin=new URL(env.WANXIANG_WEB_URL).origin;}catch{}
      return Response.json({error:'unconfigured'},{status:503,headers:{'Cache-Control':'no-store',...(origin&&request.headers.get('origin')===origin?{'Access-Control-Allow-Origin':origin,Vary:'Origin'}:{})}});
    }
  },
};
