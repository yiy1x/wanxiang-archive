import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudFixture,memoryStore } from './helpers/cloud-fixture.mjs';
import { createCloudService } from '../cloud/service.mjs';
import { CloudSync,cloudOrigin,cloudRequest,pkce,authorizeUrl,profile,archiveFile } from '../app/js/cloud-client.js';
import { encrypt,unlockKey,toBase64 } from '../app/js/crypto.js';
import { append,emptyState,materialize } from '../app/js/engine.js';
import { DatabaseSync } from 'node:sqlite';
import { sessionStore } from '../cloud/store.mjs';

const password='synthetic-test-archive-password';
const oneTask=id=>append(emptyState(),'task.put',{id,title:'合成资料',kind:'glimpse',career:'intel',prompt:'测试',parents:[],archived:false},'test');
async function ciphertext(state){return toBase64(new TextEncoder().encode(JSON.stringify(await encrypt(state,password))));}

test('GitHub授权只有offline_access+PKCE，未知协议和参数拒绝',async()=>{
  const challenge=await pkce('v'.repeat(43));assert.equal(challenge.length,43);
  const url=new URL(authorizeUrl({clientId:'synthetic',state:'s'.repeat(43),redirectUri:'https://app.example/'},challenge));
  assert.equal(url.origin,'https://github.com');assert.equal(url.searchParams.get('scope'),'offline_access');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  for(const invalid of ['http://evil.example','https://example.com/?key=secret','https://token@example.com','https://example.com/path','javascript:alert(1)'])assert.throws(()=>cloudOrigin(invalid));
});
test('登录state与PKCE一次性绑定，错设备或重复回放不能换令牌',async()=>{
  const fixture=cloudFixture(),secret='v'.repeat(43);
  const start=await(await fixture.call('start',{challenge:await pkce(secret)})).json();
  assert.equal((await fixture.call('finish',{state:start.state,verifier:'w'.repeat(43),code:'valid'})).status,400);
  assert.equal(fixture.state.exchanges,0);
  const response=await fixture.call('finish',{state:start.state,verifier:secret,code:'valid'});
  assert.equal(response.status,200);const session=await response.json();
  assert.equal(session.credential.length,43);assert.equal(session.login,'tester');assert.equal(session.userId,101);
  assert.equal((await fixture.call('finish',{state:start.state,verifier:secret,code:'valid'})).status,400);
  assert.equal(session.access_token,undefined);assert.equal(session.refresh_token,undefined);
  const tokenRequest=fixture.state.calls.find(call=>call.url.endsWith('/access_token'));
  const body=new URLSearchParams(tokenRequest.options.body);assert.equal(body.get('code_verifier'),secret);assert.equal(body.get('redirect_uri'),'https://app.example/');
});
test('过期state、未知账号、公开仓库、多仓库授权和无写权限拒绝',async()=>{
  const invalid=[['userId',999,'wrong_account'],['private',false,'wrong_vault'],['repoId',999,'wrong_vault'],['selection','all','scope_too_wide'],['repositoryCount',2,'scope_too_wide'],['push',false,'wrong_vault']];
  for(const [field,value,code]of invalid){const fixture=cloudFixture();fixture.state[field]=value;const result=await fixture.login();assert.equal(result.error,code);assert.equal(fixture.state.writes,0);}
  const fixture=cloudFixture(),verifier='v'.repeat(43);const start=await(await fixture.call('start',{challenge:await pkce(verifier)})).json();fixture.advance(600001);
  assert.equal((await fixture.call('finish',{state:start.state,verifier,code:'valid'})).status,400);
});
test('服务端存储加密令牌，浏览器仅取得限定会话，退出后立即失效',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  const storage=JSON.stringify([...fixture.store.rows]);
  assert.equal(storage.includes('ghu_'),false);assert.equal(storage.includes('ghr_'),false);assert.equal(storage.includes(session.credential),false);
  const response=await fixture.call('session',{},session.credential);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
  await fixture.call('logout',{},session.credential);
  assert.equal((await fixture.call('session',{},session.credential)).status,401);
});
test('来源严格、无cookie依赖、只允许JSON和固定API',async()=>{
  const fixture=cloudFixture();
  assert.equal((await fixture.call('start',{},'',{headers:{Origin:'https://other.example','Content-Type':'application/json'}})).status,403);
  assert.equal((await fixture.call('start',{},'',{headers:{'Content-Type':'application/json'}})).status,403);
  assert.equal((await fixture.call('start',{},'',{headers:{Origin:'https://app.example','Content-Type':'text/plain'}})).status,415);
  assert.equal((await fixture.call('arbitrary?url=https://evil.example')).status,404);
  const preflight=await fixture.service(new Request('https://cloud.example/api/cloud/read',{method:'OPTIONS',headers:{Origin:'https://app.example'}}));
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-credentials'),null);assert.equal(preflight.headers.get('access-control-allow-origin'),'https://app.example');
});
test('过期access自动刷新；并发刷新串行，撤销授权后停止',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();fixture.advance(28800*1000);fixture.state.paused=true;
  const first=fixture.call('session',{},session.credential),second=fixture.call('session',{},session.credential);
  while(!fixture.state.refreshes)await new Promise(resolve=>setImmediate(resolve));fixture.release();
  assert.equal((await first).status,200);assert.equal((await second).status,200);assert.equal(fixture.state.refreshes,1);
  fixture.state.revoked=true;assert.equal((await fixture.call('read',{},session.credential)).status,401);
  assert.equal((await fixture.call('session',{},session.credential)).status,401);
});
test('刷新中退出不会复活会话，也不能继续写入',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();fixture.advance(28800*1000);fixture.state.paused=true;
  const pending=fixture.call('session',{},session.credential);
  while(!fixture.state.refreshes)await new Promise(resolve=>setImmediate(resolve));
  await fixture.call('logout',{},session.credential);fixture.release();
  assert.equal((await pending).status,401);assert.equal(fixture.state.writes,0);
});
test('代理仅写固定加密文件，不接受明文、任意路径、恶意sha',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  assert.deepEqual(await(await fixture.call('read',{},session.credential)).json(),{file:null});
  const content=await ciphertext(oneTask('first'));
  for(const bad of [{content,path:'other.json'},{content,sha:'evil'},{content:btoa('plain personal note')}])assert.equal((await fixture.call('write',bad,session.credential)).status,400);
  assert.equal(fixture.state.writes,0);
  assert.equal((await fixture.call('write',{content},session.credential)).status,200);
  const remote=await(await fixture.call('read',{},session.credential)).json();assert.equal(remote.file.content,content);assert.equal(remote.file.sha.length,40);
  assert.equal((await fixture.call('write',{content,sha:'0'.repeat(40)},session.credential)).status,409);
  fixture.state.private=false;assert.equal((await fixture.call('read',{},session.credential)).status,403);
});
test('30天到期、登录限流与大请求拒绝',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();fixture.advance(30*86400000+1);assert.equal((await fixture.call('session',{},session.credential)).status,401);
  const challenge=await pkce('v'.repeat(43));
  for(let index=0;index<40;index++)assert.equal((await fixture.call('start',{challenge})).status,200);
  assert.equal((await fixture.call('start',{challenge})).status,429);
  assert.equal((await fixture.call('start',{huge:'a'.repeat(2100)})).status,413);
});
test('服务密钥轮换后旧会话不能解开',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  const handle=createCloudService({env:{...fixture.env,WANXIANG_SESSION_KEY:btoa('abcdefghijklmnopqrstuvwxyz123456')},store:fixture.store,fetcher:fixture.fetcher,now:fixture.now});
  const response=await handle(new Request('https://cloud.example/api/cloud/session',{method:'POST',headers:{Origin:'https://app.example','Content-Type':'application/json',Authorization:`Bearer ${session.credential}`},body:'{}'}));
  assert.equal(response.status,401);
});
test('新登录同步与旧加密格式互通，错误口令不覆盖，冲突重读合并',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  const fetcher=async(url,options)=>fixture.service(new Request(url,{...options,headers:{...options.headers,Origin:'https://app.example'}}));
  let first=oneTask('phone'),second=oneTask('desktop');
  const key=await unlockKey(password);assert.equal(key.extractable,false);
  const config={origin:'https://cloud.example',credential:session.credential,account:session,key,fetcher};
  await new CloudSync({...config,allowCreate:true}).sync(()=>first,merged=>first=merged);
  const original=fixture.state.cloud;
  await assert.rejects(new CloudSync({...config,key:await unlockKey('different-long-password')}).sync(()=>second,()=>{}),/口令/);
  assert.equal(fixture.state.cloud,original);assert.equal(fixture.state.writes,1);
  fixture.state.conflict=1;
  await new CloudSync(config).sync(()=>second,merged=>second=merged);
  assert.equal(materialize(second).tasks.length,2);assert.equal(fixture.state.writes,2);
  await new CloudSync(config).sync(()=>first,merged=>first=merged);
  assert.deepEqual(first,second);
  const closed=new CloudSync(config);closed.close();await assert.rejects(closed.sync(()=>first,()=>{}));
});
test('云请求限制响应大小并不发送password，400/401/429提示准确',async()=>{
  let sent;
  await cloudRequest('https://cloud.example','session',{},'session',{fetcher:async(url,options)=>{sent=options;return Response.json({okay:true});}});
  assert.equal(sent.credentials,'omit');assert.equal(sent.redirect,'error');assert.equal(sent.body,'{}');
  await assert.rejects(cloudRequest('https://cloud.example','read',{},'',{fetcher:async()=>new Response('a'.repeat(1500001))}));
  await assert.rejects(cloudRequest('https://cloud.example','session',{},'',{fetcher:async()=>Response.json({error:'login_required'},{status:401})}),/重新登录/);
});
test('GitHub跳转一律拒绝，不向未知域名携带令牌',async()=>{
  const fixture=cloudFixture();
  const service=createCloudService({env:fixture.env,store:memoryStore(),fetcher:async(url,options)=>{
    assert.equal(options.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://unexpected.example'}});
  }});
  const request=(operation,body)=>service(new Request(`https://cloud.example/api/cloud/${operation}`,{method:'POST',headers:{Origin:'https://app.example','Content-Type':'application/json'},body:JSON.stringify(body)}));
  const verifier='v'.repeat(43),start=await(await request('start',{challenge:await pkce(verifier)})).json();
  const response=await request('finish',{state:start.state,verifier,code:'valid'});assert.equal(response.status,502);assert.equal((await response.json()).error,'unexpected_redirect');
});
test('SQLite存储适配器与Node/DO使用相同过期语义',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=sessionStore((statement,...params)=>db.prepare(statement).all(...params));
    const fixture=cloudFixture({store}),session=await fixture.login();
    const rows=db.prepare('SELECT value FROM entries').all();assert.equal(JSON.stringify(rows).includes('ghu_'),false);
    assert.equal((await fixture.call('session',{},session.credential)).status,200);
    store.sweep(fixture.now()+31*86400000);
    assert.equal(db.prepare('SELECT COUNT(*) as count FROM entries').get().count,0);
    assert.equal((await fixture.call('session',{},session.credential)).status,401);
  }finally{db.close();}
});
test('同时回调只兑换一次；单设备请求洪水被限制',async()=>{
  const fixture=cloudFixture(),verifier='v'.repeat(43),start=await(await fixture.call('start',{challenge:await pkce(verifier)})).json();
  const results=await Promise.all([fixture.call('finish',{state:start.state,verifier,code:'valid'}),fixture.call('finish',{state:start.state,verifier,code:'valid'})]);
  assert.deepEqual(results.map(response=>response.status).sort(),[200,400]);assert.equal(fixture.state.exchanges,1);
  const session=await results.find(response=>response.status===200).json();
  for(let index=0;index<120;index++)assert.equal((await fixture.call('session',{},session.credential)).status,200);
  assert.equal((await fixture.call('session',{},session.credential)).status,429);
  assert.equal((await fixture.call('logout',{},session.credential)).status,200);
});
test('服务器端拒绝过大的body和非法密文字段，防止明文附加信息',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  assert.equal((await fixture.call('write',{content:'a'.repeat(1301001)},session.credential)).status,413);
  const valid=await encrypt(emptyState(),password);
  const content=toBase64(new TextEncoder().encode(JSON.stringify({...valid,notes:'private plain notes'})));
  assert.equal((await fixture.call('write',{content},session.credential)).status,400);
  assert.equal(fixture.state.writes,0);
});
test('客户端严格校验账号、密文描述与响应类型，不把未知云档当作空档',async()=>{
  const account={userId:101,repoId:202,expiresAt:12345678,login:'tester',repo:'wanxiang-vault'};
  assert.deepEqual(profile(account),account);
  for(const patch of [{login:undefined},{login:['tester']},{repo:undefined},{repo:['wanxiang-vault']},{userId:0},{repoId:-1},{expiresAt:0}])assert.throws(()=>profile({...account,...patch}));
  assert.equal(archiveFile({file:null}),null);
  for(const invalid of [null,{},[],{file:{}},{file:{encoding:'base64',size:10,content:'valid',sha:['0'.repeat(40)]}}])assert.throws(()=>archiveFile(invalid));
  for(const data of [null,[],true,'okay'])await assert.rejects(cloudRequest('https://cloud.example','read',{},'',{fetcher:async()=>Response.json(data)}));
  const fixture=cloudFixture();assert.equal((await fixture.call('start',{challenge:['v'.repeat(43)]})).status,400);
});
test('后续同步重新确认安装范围，扩大仓库授权会阻止写入',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  fixture.state.selection='all';
  const response=await fixture.call('session',{},session.credential);
  assert.equal(response.status,403);assert.equal((await response.json()).error,'scope_too_wide');
  const fetcher=async(url,options)=>fixture.service(new Request(url,{...options,headers:{...options.headers,Origin:'https://app.example'}}));
  const client=new CloudSync({origin:'https://cloud.example',credential:session.credential,account:session,key:await unlockKey(password),fetcher});
  await assert.rejects(client.sync(()=>oneTask('unsent'),()=>{}),/仅选定仓库/);
  assert.equal(fixture.state.writes,0);
  fixture.state.selection='selected';assert.equal((await fixture.call('session',{},session.credential)).status,200);
});
test('已有云档消失时不自动建档；仅明确确认后的首次同步可创建一次',async()=>{
  const fixture=cloudFixture(),session=await fixture.login();
  const fetcher=async(url,options)=>fixture.service(new Request(url,{...options,headers:{...options.headers,Origin:'https://app.example'}}));
  const config={origin:'https://cloud.example',credential:session.credential,account:session,key:await unlockKey(password),fetcher};
  const local=oneTask('personal');
  await assert.rejects(new CloudSync(config).sync(()=>local,()=>{}),/没有找到/);
  assert.equal(fixture.state.writes,0);
  const client=new CloudSync({...config,allowCreate:true});
  await client.sync(()=>local,()=>{});assert.equal(fixture.state.writes,1);
  fixture.state.cloud=null;fixture.state.sha=null;
  await assert.rejects(client.sync(()=>local,()=>{}),/没有找到/);
  assert.equal(fixture.state.writes,1);
});
