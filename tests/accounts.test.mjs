import test from 'node:test';
import assert from 'node:assert/strict';
import {accountFixture} from './helpers/account-fixture.mjs';
import {createCloudService} from '../cloud/service.mjs';
import {CloudSync,profile,pkce,verifier} from '../app/js/cloud-client.js';
import {append,emptyState} from '../app/js/engine.js';
import {encrypt,toBase64,unlockKey} from '../app/js/crypto.js';

function fixture(context){const service=accountFixture();context.after(service.close);return service;}
const entry=id=>append(emptyState(),'task.put',{id,title:`账号隔离合成任务 ${id}`,kind:'glimpse',prompt:'演示用途',career:'intel',parents:[],archived:false},'fake');
const password='synthetic-player-archive-password';
async function encrypted(id){return toBase64(new TextEncoder().encode(JSON.stringify(await encrypt(entry(id),password))));}
const config=(service,session,key)=>({origin:'https://accounts.example',account:session,credential:session.credential,key,
  fetcher:(url,options)=>service.service(new Request(url,{...options,headers:{...options.headers,Origin:'https://app.example'}})),
});
test('多人同步必须显式开启并使用独立数据库，不混用私人仓库配置',context=>{
  const {env,store,archives}=fixture(context);
  assert.throws(()=>createCloudService({env,store}),/独立/);
  for(const field of ['WANXIANG_USER_ID','WANXIANG_REPO_ID','WANXIANG_VAULT_NAME','WANXIANG_APP_SLUG'])assert.throws(()=>createCloudService({env:{...env,[field]:'123'},store,archives}),/个人仓库/);
  assert.throws(()=>createCloudService({env:{...env,WANXIANG_MODE:'unknown'},store,archives}),/WANXIANG_MODE/);
});
test('账号登录仅使用 GitHub 身份，不索取仓库安装或公开令牌',async context=>{
  const service=fixture(context);
  const challenge=await pkce(verifier());
  const start=await(await service.call('start',{challenge})).json();
  assert.equal(start.mode,'accounts');assert.equal(start.installUrl,undefined);
  const user=await service.login('alice');
  assert.equal(user.mode,'accounts');assert.equal(user.userId,101);assert.equal(user.repo,undefined);
  assert.deepEqual(profile(user),{login:'alice',userId:101,mode:'accounts',expiresAt:user.expiresAt});
  assert.throws(()=>profile({...user,repoId:123}));
  assert.equal((await service.login('unauthorized')).error,'login_required');
  assert.equal(service.state.calls.some(call=>call.url.includes('repos/')||call.url.includes('installations')),false);
  const stored=JSON.stringify(service.query('SELECT * FROM entries'));
  assert.equal(stored.includes('ghu_')||stored.includes('ghr_')||stored.includes(user.credential),false);
});
test('两人同名设备各有独立密文；指定他人编号、路径、版本或跨账号凭证都不能访问',async context=>{
  const service=fixture(context);
  const [first,second]=await Promise.all([service.login('alice'),service.login('bob')]);
  const content=await encrypted('only-a'),other=await encrypted('only-b');
  assert.equal((await service.call('write',{content},first.credential)).status,200);
  assert.equal((await service.call('read',{})).status,401);
  assert.deepEqual(await(await service.call('read',{},second.credential)).json(),{file:null});
  const {file}=await(await service.call('read',{},first.credential)).json();
  assert.equal(file.content,content);
  for(const bad of [{userId:first.userId},{owner:'alice'},{path:'another'},{login:'alice'}]){
    assert.equal((await service.call('read',bad,second.credential)).status,400);
    assert.equal((await service.call('write',{content:other,...bad},second.credential)).status,400);
  }
  assert.equal((await service.call('write',{content:other,sha:file.sha},second.credential)).status,409);
  assert.equal((await service.call('write',{content:other},second.credential)).status,200);
  assert.equal((await service.call('write',{content:btoa('not encrypted')},first.credential)).status,400);
  assert.equal(service.archives.read(101).content,content);assert.equal(service.archives.read(202).content,other);
  assert.equal(service.query('SELECT COUNT(*) AS count FROM player_archives')[0].count,2);
  const key=await unlockKey(password);
  await assert.rejects(new CloudSync({...config(service,second,key),account:first}).sync(()=>entry('third'),()=>{}),/账号/);
  assert.equal(service.archives.read(101).content,content);assert.equal(service.archives.read(202).content,other);
});
test('同一账号两设备条件写入只有一方成功，重试合并后相同；过期清理不删除玩家进度',async context=>{
  const service=fixture(context),key=await unlockKey(password);
  const [phone,desktop]=await Promise.all([service.login('alice'),service.login('alice')]);
  const clients=[phone,desktop].map(session=>new CloudSync({...config(service,session,key),allowCreate:true}));
  const records=[entry('phone'),entry('desktop')];
  const sync=index=>clients[index].sync(()=>records[index],combined=>records[index]=combined);
  await Promise.all([sync(0),sync(1)]);await Promise.all([sync(1),sync(0)]);
  assert.equal(records[0].events.length,2);assert.deepEqual(records[0],records[1]);
  const file=service.archives.read(101);
  const writes=await Promise.all([phone,desktop].map(session=>service.call('write',file,session.credential)));
  assert.deepEqual(writes.map(response=>response.status).sort(),[200,409]);
  service.advance(28800000);assert.equal((await service.call('session',{},phone.credential)).status,200);assert.equal(service.state.refreshes,1);
  await service.call('logout',{},desktop.credential);assert.equal((await service.call('session',{},desktop.credential)).status,401);
  service.store.sweep(Date.now()+31*86400000);
  assert.equal((await service.call('read',{},phone.credential)).status,401);
  assert.equal(service.archives.read(101).content,file.content);
  assert.equal(JSON.stringify(service.query('SELECT * FROM player_archives')).includes('账号隔离合成任务'),false);
});
test('账号撤销、身份变化、错误口令均不覆盖云档案',async context=>{
  const service=fixture(context),session=await service.login('alice');
  const content=await encrypted('keep');
  await service.call('write',{content},session.credential);
  const wrong=new CloudSync(config(service,session,await unlockKey('another-long-secret')));
  await assert.rejects(wrong.sync(()=>entry('wrong'),()=>{}),{code:'unlock_failed'});
  service.state.swapped=true;assert.equal((await service.call('read',{},session.credential)).status,401);
  service.state.swapped=false;assert.equal((await service.call('session',{},session.credential)).status,401);
  const another=await service.login('alice');service.state.revoked.add('alice');
  assert.equal((await service.call('write',{content},another.credential)).status,401);
  assert.equal(service.archives.read(101).content,content);
});
