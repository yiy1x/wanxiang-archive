import {DatabaseSync} from 'node:sqlite';
import {createCloudService} from '../../cloud/service.mjs';
import {accountStore,sessionStore} from '../../cloud/store.mjs';
import {pkce,verifier} from '../../app/js/cloud-client.js';

export function accountFixture({origin='https://app.example',path='/',allowedUsers}={}){
  const env={WANXIANG_WEB_URL:origin+path,WANXIANG_MODE:'accounts',WANXIANG_CLIENT_ID:'Iv1_accounts_fixture',WANXIANG_CLIENT_SECRET:'synthetic-client-for-account-fixture',WANXIANG_SESSION_KEY:btoa('12345678901234567890123456789012'),...(allowedUsers!==undefined?{WANXIANG_ALLOWED_USER_IDS:allowedUsers}:{})};
  let time=Date.now();
  const db=new DatabaseSync(':memory:');
  const query=(statement,...params)=>db.prepare(statement).all(...params);
  const store=sessionStore(query),archives=accountStore(query);
  const users=new Map([['alice',101],['bob',202]]);
  const state={calls:[],revoked:new Set(),refreshes:0,swapped:false};
  async function fetcher(url,options){
    state.calls.push({url,method:options.method||'GET'});
    if(url==='https://github.com/login/oauth/access_token'){
      const data=new URLSearchParams(options.body);
      const refresh=data.get('refresh_token');
      const name=refresh?refresh.split('_')[1]:data.get('code');
      if(refresh)state.refreshes++;
      if(!users.has(name)||state.revoked.has(name))return Response.json({error:'access_denied'},{status:401});
      return Response.json({access_token:`ghu_${name}_${state.refreshes}`,refresh_token:`ghr_${name}_${state.refreshes}`,expires_in:28800,refresh_token_expires_in:15897600,scope:'',token_type:'bearer'});
    }
    if(url!=='https://api.github.com/user')throw new Error('Accounts must not call a repository or installation API');
    const login=new Headers(options.headers).get('Authorization')?.split('_')[1];
    if(!users.has(login)||state.revoked.has(login))return Response.json({},{status:401});
    return Response.json({id:state.swapped?333:users.get(login),login});
  }
  const service=createCloudService({env,store,archives,fetcher,now:()=>time});
  const call=(operation,body={},credential='')=>service(new Request('https://accounts.example/api/cloud/'+operation,{
    method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(credential?{Authorization:`Bearer ${credential}`}:{})},body:JSON.stringify(body),
  }));
  async function login(code){
    const secret=verifier();
    const start=await(await call('start',{challenge:await pkce(secret)})).json();
    return (await call('finish',{code,verifier:secret,state:start.state})).json();
  }
  return {env,service,state,call,login,fetcher,store,archives,query,advance:delta=>time+=delta,close:()=>db.close()};
}
