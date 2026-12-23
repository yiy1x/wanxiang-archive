import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run=promisify(execFile);
const script=resolve('scripts/build.mjs');
async function workspace(context){
  const directory=await mkdtemp(join(tmpdir(),'wanxiang-static-build-'));
  context.after(()=>rm(directory,{recursive:true,force:true}));
  await cp('app',join(directory,'app'),{recursive:true});
  const build=(accounts='',personal='')=>run(process.execPath,[script],{
    cwd:directory,env:{WANXIANG_ACCOUNT_ORIGIN:accounts,WANXIANG_CLOUD_ORIGIN:personal},
  });
  const read=path=>readFile(join(directory,'dist',path),'utf8');
  return {directory,build,read};
}
test('默认静态发布清单只含应用文件；未知输出不删除、不发布',async context=>{
  const {directory,build,read}=await workspace(context);
  await writeFile(join(directory,'app/private-notes.json'),'synthetic-only');
  await writeFile(join(directory,'app/js/.dev.vars'),'synthetic-only');
  await build();
  assert.match(await read('js/cloud-config.js'),/ACCOUNT_ORIGIN=''/);
  const files=await readdir(join(directory,'dist'),{recursive:true});
  assert.equal(files.some(path=>path.includes('private-notes')||path.includes('.dev.vars')),false);
  const tag=JSON.parse(await read('build.json')).version;
  assert.ok((await read('sw.js')).includes(tag));
  await writeFile(join(directory,'dist/unexpected.json'),'synthetic-test-output');
  await assert.rejects(build(),/未列入发布清单/);
  assert.equal(await read('unexpected.json'),'synthetic-test-output');
});
test('仅允许独立 HTTPS 根地址，服务配置更改使应用壳更新，取消配置不留旧地址',async context=>{
  const {build,read}=await workspace(context);
  await build();const local=await read('build.json');
  const accounts='https://accounts.example.test',personal='https://personal.example.test';
  await build(accounts,personal);
  const config=await read('js/cloud-config.js');
  assert.ok(config.includes(accounts)&&config.includes(personal));assert.notEqual(local,await read('build.json'));
  await assert.rejects(build(accounts,accounts),/不同地址/);
  await assert.rejects(build('http://127.0.0.1:9876'),/HTTPS/);
  await assert.rejects(build(accounts+'/?secret=fixture'),/HTTPS/);
  assert.equal(await read('js/cloud-config.js'),config);
  await build();assert.equal(local,await read('build.json'));
  assert.equal((await read('js/cloud-config.js')).includes('example.test'),false);
});
