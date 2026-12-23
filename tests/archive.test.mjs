import assert from 'node:assert/strict';
import test from 'node:test';
import {append,emptyState,materialize} from '../app/js/engine.js';
import {parseArchive,migrateArchive,assertArchiveSize,MAX_ARCHIVE_BYTES,checkBinding} from '../app/js/storage.js';
import {previewImport} from '../app/js/archive-ui.js';
import {mergeVault} from '../app/js/sync.js';
import {encrypt,decrypt} from '../app/js/crypto.js';

function complete(id){
  const withTask=append(emptyState(),'task.put',{id,title:'离线合成记录',kind:'glimpse',prompt:'',career:'intel',parents:[],archived:false},'demo');
  return append(withTask,'slot.put',{taskId:id,slot:'done',note:'测试用记录',source:'合成来源',active:true},'demo');
}
test('旧档迁入保留事件编号、时间、来源、经验和成就；不读取伪造汇总',()=>{
  const original=complete('valid'),imported=parseArchive(JSON.stringify({...original,xp:9000}));
  assert.deepEqual(imported,original);assert.equal(materialize(imported).xp,12);assert.equal(materialize(imported).awards.size,1);
  assert.deepEqual(parseArchive(JSON.stringify({schema:1,events:[...original.events,...original.events]})),original);
});
test('坏档、旧页冲突与越界存档拒绝，不改变原对象',()=>{
  const original=complete('valid'),before=structuredClone(original);
  for(const raw of ['',null,'{','null','{}'])assert.throws(()=>parseArchive(raw),{code:'legacy_corrupt'});
  assert.throws(()=>parseArchive('{"schema":2,"events":[]}'),{code:'newer'});
  const conflict=structuredClone(original);conflict.events[0].data.title='同号不同内容';
  assert.throws(()=>migrateArchive(original,JSON.stringify(conflict),null),/冲突/);
  assert.deepEqual(original,before);
  assert.throws(()=>assertArchiveSize('x'.repeat(MAX_ARCHIVE_BYTES+1)),{code:'size'});
  assert.throws(()=>assertArchiveSize('字'.repeat(Math.floor(MAX_ARCHIVE_BYTES/3)+1)),{code:'size'});
});
test('同名账号不替代数字身份，不能用其他服务或另一仓库继承本机进度',()=>{
  const binding={mode:'accounts',origin:'https://example.test',userId:10};
  assert.doesNotThrow(()=>checkBinding(binding,{...binding}));
  for(const patch of [{mode:'personal'},{origin:'https://new.example'},{userId:11},{repoId:42}])assert.throws(()=>checkBinding(binding,{...binding,...patch}),{code:'wrong_account'});
  assert.doesNotThrow(()=>checkBinding({userId:10,repoId:5},{mode:'personal',origin:'https://example.test',userId:10,repoId:5}));
});
test('导入预览按合并结果算经验，包含撤回，重复导入不重复计分',()=>{
  const old=complete('stable'),extra=complete('other');
  const original=structuredClone(old);
  assert.deepEqual(previewImport(old,extra),{added:2,tasks:1,oldXp:12,xp:24,awards:1});
  assert.deepEqual(previewImport(old,old),{added:0,tasks:0,oldXp:12,xp:12,awards:1});
  const undo=append(old,'slot.put',{...old.events[1].data,active:false},'other');
  assert.deepEqual(previewImport(old,undo),{added:1,tasks:0,oldXp:12,xp:0,awards:0});
  assert.deepEqual(old,original);
});
test('原版加密格式正常解锁，错误口令或异常封装拒绝',async()=>{
  const original=complete('stable'),secret='safe-synthetic-password';
  const envelope=await encrypt(original,secret);
  assert.equal(envelope.version,1);assert.deepEqual(await decrypt(envelope,secret),original);
  await assert.rejects(decrypt(envelope,secret+'-wrong'),{code:'unlock_failed'});
  await assert.rejects(decrypt({...envelope,iv:[envelope.iv]},secret));
  await assert.rejects(decrypt({...envelope,salt:envelope.salt.repeat(2)},secret));
});
test('云合并等异步本机读取完成；断开时不会应用迟到读取或写回',async()=>{
  const controller=new AbortController();let merges=0,writes=0;
  await assert.rejects(mergeVault({read:async()=>null,write:async()=>writes++,getLocal:async()=>{await Promise.resolve();controller.abort();return emptyState();},applyMerged:()=>merges++,signal:controller.signal}),{name:'AbortError'});
  assert.equal(merges,0);assert.equal(writes,0);
});
test('大档案加密备份超过旧12MB限制仍可往返，不受云同步950KB限制',async()=>{
  const events=[];
  const note='synthetic '.repeat(1000);
  for(let index=0;index<950;index++){
    const id=`large-${index}`,at='2026-12-23T00:00:00Z';
    events.push({id:`task-${index}`,clock:index*2+1,at,device:'fixture',type:'task.put',data:{id,title:'大档案合成任务',kind:'glimpse',career:'intel',prompt:'',parents:[],archived:false}});
    events.push({id:`slot-${index}`,clock:index*2+2,at,device:'fixture',type:'slot.put',data:{taskId:id,slot:'done',note,source:'合成来源',active:true}});
  }
  const value={schema:1,events},secret='synthetic-large-backup-secret';
  assertArchiveSize(JSON.stringify(value));
  const envelope=await encrypt(value,secret);assert.ok(envelope.data.length>12000000);
  const restored=await decrypt(envelope,secret);
  assert.equal(restored.events.length,1900);assert.equal(restored.events.at(-1).data.note,note);
});
