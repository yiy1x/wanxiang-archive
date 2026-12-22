import { createCloudService } from '../../cloud/service.mjs';
import { pkce } from '../../app/js/cloud-client.js';

export function memoryStore(){
  const rows=new Map();
  return {
    rows,
    get:(id,now)=>{const row=rows.get(id);return row&&row.expiry>now?structuredClone(row.value):null;},
    put:(id,value,expiry)=>rows.set(id,{value:structuredClone(value),expiry}),
    remove:id=>rows.delete(id),
    sweep:now=>{for(const [id,row]of rows)if(row.expiry<=now)rows.delete(id);},
  };
}
export function cloudFixture({origin='https://app.example',store=memoryStore(),webPath='/'}={}){
  let time=Date.now();
  const env={WANXIANG_WEB_URL:origin+webPath,WANXIANG_USER_ID:'101',WANXIANG_REPO_ID:'202',WANXIANG_VAULT_NAME:'wanxiang-vault',WANXIANG_CLIENT_ID:'Iv1_synthetic_fixture',WANXIANG_CLIENT_SECRET:'synthetic-not-real-client-secret',WANXIANG_SESSION_KEY:btoa('12345678901234567890123456789012')};
  const state={writes:0,reads:0,exchanges:0,refreshes:0,cloud:null,sha:null,userId:101,private:true,repoId:202,selection:'selected',repositoryCount:1,push:true,conflict:0,revoked:false,paused:false,calls:[]};
  let gate=null;
  function tokens(){
    const count=state.exchanges+state.refreshes;
    return {access_token:`ghu_synthetic_${count}`,refresh_token:`ghr_synthetic_${count}`,scope:'',token_type:'bearer',expires_in:28800,refresh_token_expires_in:15897600};
  }
  async function fetcher(url,options){
    state.calls.push({url,options});
    if(url==='https://github.com/login/oauth/access_token'){
      const body=new URLSearchParams(options.body);
      if(body.get('grant_type')==='refresh_token')state.refreshes++;else state.exchanges++;
      if(body.get('code')==='invalid'||state.revoked)return Response.json({error:'bad_verification_code'});
      if(body.get('code')==='network-error')return Response.json({},{status:503});
      if(state.paused){await new Promise(resolve=>gate=resolve);state.paused=false;}
      return Response.json(tokens());
    }
    const path=new URL(url).pathname;
    if(state.revoked)return Response.json({},{status:401});
    if(path==='/user')return Response.json({id:state.userId,login:'tester'});
    if(path==='/user/installations')return Response.json({installations:[{id:303,account:{id:101},repository_selection:state.selection,suspended_at:null,permissions:{contents:'write'}}]});
    if(path==='/user/installations/303/repositories')return Response.json({total_count:state.repositoryCount,repositories:Array.from({length:state.repositoryCount},(_,index)=>({id:state.repoId+index}))});
    if(path==='/repos/tester/wanxiang-vault')return Response.json({id:state.repoId,full_name:'tester/wanxiang-vault',private:state.private,owner:{id:101},permissions:{push:state.push}});
    if(path!=='/repos/tester/wanxiang-vault/contents/save.v1.enc.json')throw new Error(`Unexpected outbound request ${path}`);
    if(options.method==='PUT'){
      const body=JSON.parse(options.body);
      if(state.conflict>0){state.conflict--;return Response.json({},{status:409});}
      if(state.cloud&&body.sha!==state.sha)return Response.json({},{status:409});
      if(!state.cloud&&body.sha)return Response.json({},{status:409});
      state.cloud=body.content;state.writes++;state.sha=state.writes.toString(16).padStart(40,'0');
      return Response.json({content:{sha:state.sha}},{status:201});
    }
    state.reads++;
    if(!state.cloud)return Response.json({},{status:404});
    return Response.json({type:'file',encoding:'base64',content:state.cloud,size:atob(state.cloud).length,sha:state.sha});
  }
  const service=createCloudService({env,store,fetcher,now:()=>time});
  async function call(operation,body={},credential='',options={}){
    return service(new Request(`https://cloud.example/api/cloud/${operation}`,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(credential?{Authorization:`Bearer ${credential}`}:{})},body:JSON.stringify(body),...options,
    }));
  }
  async function login(){
    const verifier='v'.repeat(43),challenge=await pkce(verifier);
    const start=await(await call('start',{challenge})).json();
    return (await call('finish',{state:start.state,verifier,code:'valid'})).json();
  }
  return {env,state,store,service,call,login,fetcher,setTime:value=>time=value,advance:delta=>time+=delta,now:()=>time,release:()=>gate?.()};
}
