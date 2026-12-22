import test from 'node:test';
import assert from 'node:assert/strict';
import {encrypt,decrypt,toBase64,fromBase64} from '../app/js/crypto.js';
import {GitHubSync} from '../app/js/sync.js';
import {append,emptyState,merge,materialize} from '../app/js/engine.js';
const password='four-unrelated-words-for-test';
function task(state,id){return append(state,'task.put',{id,title:'模拟测试任务',kind:'glimpse',prompt:'核对某个问题',career:'intel',parents:[],archived:false},'test');}
function server(){let saved=null,sha='0',writes=0;return {get writes(){return writes;},fetcher:async(url,options)=>{
  assert.equal(options.redirect,'error');assert.equal(new URL(url).hostname,'api.github.com');assert.match(options.headers.Authorization,/^Bearer /);
  if(!url.includes('/contents/'))return Response.json({private:true,permissions:{push:true}});
  if(options.method==='PUT'){const body=JSON.parse(options.body);if(saved&&body.sha!==sha)return Response.json({},{status:409});saved=body.content;sha=String(Number(sha)+1);writes++;return Response.json({content:{sha}});}
  if(!saved)return Response.json({},{status:404});return Response.json({content:saved,encoding:'base64',size:saved.length,sha});
},cipher:()=>saved};}
test('加密往返、随机盐、错误口令与篡改拒绝',async()=>{const state=task(emptyState(),'first'),first=await encrypt(state,password),second=await encrypt(state,password);assert.notEqual(first.data,second.data);assert.deepEqual(await decrypt(first,password),state);await assert.rejects(decrypt(first,'wrong-long-password'));const bytes=fromBase64(first.data);bytes[10]^=1;await assert.rejects(decrypt({...first,data:toBase64(bytes)},password));await assert.rejects(encrypt(state,'short'));});
test('两端真实协议模拟：加密上传、下载、增量合并',async()=>{const remote=server();let phone=task(emptyState(),'phone'),desktop=emptyState();const config={owner:'user',repo:'private-vault',token:'test-token',password,fetcher:remote.fetcher};await new GitHubSync(config).sync(()=>phone,combined=>phone=combined);await new GitHubSync(config).sync(()=>desktop,combined=>desktop=combined);assert.deepEqual(desktop,phone);desktop=task(desktop,'desktop');await new GitHubSync(config).sync(()=>desktop,combined=>desktop=combined);await new GitHubSync(config).sync(()=>phone,combined=>phone=combined);assert.equal(materialize(phone).tasks.length,2);assert.equal(remote.writes,2);assert.equal(remote.cipher().includes('模拟测试'),false);});
test('错误口令不得覆盖已有远端',async()=>{const remote=server(),original=task(emptyState(),'first');await new GitHubSync({owner:'user',repo:'vault',token:'token',password,fetcher:remote.fetcher}).sync(()=>original,()=>{});await assert.rejects(new GitHubSync({owner:'user',repo:'vault',token:'token',password:'different-long-password',fetcher:remote.fetcher}).sync(()=>emptyState(),()=>{}));assert.equal(remote.writes,1);});
test('拒绝公开仓库和无权限响应',async()=>{const config={owner:'user',repo:'vault',token:'token',password};await assert.rejects(new GitHubSync({...config,fetcher:async()=>Response.json({private:false})}).sync(()=>emptyState(),()=>{}));await assert.rejects(new GitHubSync({...config,fetcher:async()=>Response.json({},{status:401})}).sync(()=>emptyState(),()=>{}));});
test('并发冲突重新读取合并，不强制覆盖',async()=>{const remote=server();const config={owner:'user',repo:'vault',token:'token',password};let phone=task(emptyState(),'phone'),desktop=task(emptyState(),'desktop'),intervened=false;
  const fetcher=async(url,options)=>{if(options.method==='PUT'&&!intervened){intervened=true;await new GitHubSync({...config,fetcher:remote.fetcher}).sync(()=>desktop,combined=>desktop=combined);}return remote.fetcher(url,options);};
  await new GitHubSync({...config,fetcher}).sync(()=>phone,combined=>phone=combined);assert.equal(materialize(phone).tasks.length,2);assert.equal(remote.writes,2);const ciphertext=JSON.parse(new TextDecoder().decode(fromBase64(remote.cipher())));assert.equal((await decrypt(ciphertext,password)).events.length,2);
});
