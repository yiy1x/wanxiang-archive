import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {cloudFixture} from '../tests/helpers/cloud-fixture.mjs';
import {accountFixture} from '../tests/helpers/account-fixture.mjs';
import {pkce,CloudSync} from '../app/js/cloud-client.js';
import {unlockKey} from '../app/js/crypto.js';
import {append,emptyState,materialize} from '../app/js/engine.js';

const load=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=load(process.env.MINIFLARE_MODULE||'miniflare');
const script=resolve(process.env.WORKER_BUNDLE||'.local/worker-build/worker.js');
const accounts=process.argv.includes('--accounts');
const fixture=accounts?accountFixture():cloudFixture();
const errors=[];
const config={name:'wanxiang-cloud',rootPath:dirname(script),modulesRoot:dirname(script),scriptPath:script,modules:true,compatibilityDate:'2026-01-01',cf:false,
  durableObjects:{ARCHIVE_SESSIONS:{className:'ArchiveSessions',useSQLite:true}},bindings:fixture.env,
  outboundService:async request=>{
    try{
      const response=await fixture.fetcher(request.url,{method:request.method,headers:Object.fromEntries(request.headers),body:['POST','PUT'].includes(request.method)?await request.text():undefined});
      return new Response(await response.text(),{status:response.status,headers:response.headers});
    }catch(error){errors.push(error.message);return new Response('fixture error',{status:500});}
  },
};
const test=new Miniflare(convertV4MiniflareOptions(config));
const request=(operation,body={},credential='')=>test.dispatchFetch('https://cloud.example/api/cloud/'+operation,{method:'POST',headers:{Origin:'https://app.example','Content-Type':'application/json',...(credential?{Authorization:`Bearer ${credential}`}:{})},body:JSON.stringify(body)});
try{
  const secret='v'.repeat(43),challenge=await pkce(secret);
  const start=await(await request('start',{challenge})).json();
  assert.ok(start.state);
  const response=await request('finish',{code:accounts?'alice':'valid',state:start.state,verifier:secret});
  const account=await response.json();assert.equal(response.status,200,JSON.stringify(account));
  assert.equal(account.login,accounts?'alice':'tester');assert.equal(account.credential.length,43);
  const key=await unlockKey('synthetic-archive-password');
  const fetcher=(url,options)=>test.dispatchFetch(url,{...options,headers:{...options.headers,Origin:'https://app.example'}});
  const make=id=>append(emptyState(),'task.put',{id,title:'Cloudflare模拟存档',kind:'glimpse',career:'intel',prompt:'',parents:[],archived:false},'test');
  let phone=make('phone'),desktop=make('desktop');
  const settings={origin:'https://cloud.example',credential:account.credential,account,key,fetcher};
  await new CloudSync({...settings,allowCreate:true}).sync(()=>phone,merged=>phone=merged);
  await new CloudSync(settings).sync(()=>desktop,merged=>desktop=merged);
  assert.equal(materialize(desktop).tasks.length,2);
  await request('logout',{},account.credential);
  assert.equal((await request('session',{},account.credential)).status,401);
  assert.deepEqual(errors,[]);
  if(accounts){
    const next=await(await request('start',{challenge})).json();
    const second=await(await request('finish',{code:'bob',state:next.state,verifier:secret})).json();
    assert.equal(second.login,'bob');
    assert.deepEqual(await(await request('read',{},second.credential)).json(),{file:null});
    assert.equal((await request('read',{userId:account.userId},second.credential)).status,400);
    console.log('ACCOUNTS WORKER PASS: real workerd + SQLite; encrypted guest merge; per-account isolation; no repository permissions; logout revocation; no live provider calls.');
  }else{
    assert.equal(fixture.state.writes,2);
    console.log('WORKER PASS: real local workerd + SQLite; PKCE/login; sealed session; two encrypted clients; fixed vault path; logout revocation; zero live GitHub calls.');
  }
}finally{await test.dispose();fixture.close?.();}
