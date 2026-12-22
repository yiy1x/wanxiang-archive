import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createDirectorHandler } from '../scripts/director-server.mjs';
import { ruleDraft } from '../app/js/director.js';

const origin='https://yiy1x.github.io';
const token='synthetic-bridge-secret';
const env={WANXIANG_OPENAI_API_KEY:'synthetic-model-key',WANXIANG_OPENAI_MODEL:'synthetic-model',WANXIANG_DIRECTOR_TOKEN:token};
const success=()=>Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({...ruleDraft('认识工具'),xp:99999})}]}]});
async function run(handler,options={}){
  const request=Readable.from(options.chunks||[JSON.stringify({idea:'认识工具'})]);
  request.method=options.method||'POST';
  request.headers={'content-type':'application/json',origin,authorization:`Bearer ${token}`,...options.headers};
  const response=new EventEmitter();
  response.writeHead=(status,headers)=>{response.status=status;response.headers=headers;};
  response.end=body=>{response.body=body?JSON.parse(body):undefined;};
  await handler(request,response,{host:'127.0.0.1',port:4173,env,fetcher:success,...options});
  return response;
}
test('服务桥接仅转发意图，使用结构化输出且不采纳模型奖励',async()=>{
  const response=await run(createDirectorHandler(),{fetcher:async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body=JSON.parse(options.body);
    assert.deepEqual(JSON.parse(body.input),{idea:'认识工具'});
    assert.equal(body.store,false);assert.equal(body.text.format.strict,true);
    assert.equal(body.tools,undefined);assert.equal(options.redirect,'error');
    return success();
  }});
  assert.equal(response.status,200);assert.equal(response.body.draft.xp,undefined);
  assert.equal(response.headers['Access-Control-Allow-Origin'],origin);
  assert.equal(response.headers['Cache-Control'],'no-store');
});
test('同一桥接支持成果识别，候选条件取自服务端目录',async()=>{
  const input={operation:'review',task:{title:'测试工具',kind:'glimpse'},note:'新工具能整理笔记，但不能核验来源。',source:'原始文档',codes:['B01']};
  const response=await run(createDirectorHandler(),{chunks:[JSON.stringify(input)],fetcher:async(url,options)=>{
    const body=JSON.parse(options.body),submitted=JSON.parse(body.input);
    assert.equal(body.text.format.name,'learning_review');assert.equal(submitted.candidates[0].id,'B01');assert.equal(submitted.note,input.note);
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({summary:'一条建议',suggestions:[{code:'B01',status:'ready',quote:'能整理笔记，但不能核验来源',reason:'写明用途与边界',missing:''}]})}]}]});
  }});
  assert.equal(response.status,200);assert.equal(response.body.review.suggestions.length,1);
  assert.equal((await run(createDirectorHandler(),{chunks:[JSON.stringify({...input,codes:['bad']})]})).status,400);
});
test('未知站点、错误口令、Unicode口令、缺配置不触发模型',async()=>{
  let calls=0;
  const fetcher=()=>{calls++;throw new Error('should not call');};
  for(const [options,status] of [
    [{headers:{origin:'https://untrusted.example'}},403],
    [{headers:{authorization:'Bearer 错'.repeat(30)}},401],
    [{headers:{authorization:'Bearer wrong-but-long-token'}},401],
    [{headers:{origin:undefined,authorization:undefined}},401],
    [{env:{WANXIANG_DIRECTOR_TOKEN:token}},503],
  ])assert.equal((await run(createDirectorHandler(),{...options,fetcher})).status,status);
  assert.equal(calls,0);
});
test('预检、媒体类型、空请求、损坏JSON和过量输入分别拒绝',async()=>{
  const cases=[
    [{method:'OPTIONS'},204],[{method:'GET'},405],
    [{headers:{'content-type':'text/plain'}},415],
    [{chunks:['{broken']},400],[{chunks:['null']},400],
    [{chunks:[JSON.stringify({idea:' '.repeat(30)})]},400],
    [{chunks:[JSON.stringify({idea:'字'.repeat(1001)})]},400],
    [{headers:{'content-length':'9000'}},413],
    [{chunks:[' '.repeat(4000),' '.repeat(4001)]},413],
  ];
  for(const [options,status] of cases)assert.equal((await run(createDirectorHandler(),options)).status,status);
});
test('分块UTF8不损坏中文，跨域只接受显式口令',async()=>{
  const bytes=Buffer.from(JSON.stringify({idea:'中文工具'}));
  const response=await run(createDirectorHandler(),{chunks:[bytes.subarray(0,11),bytes.subarray(11)],fetcher:async(url,options)=>{
    assert.equal(JSON.parse(JSON.parse(options.body).input).idea,'中文工具');return success();
  }});
  assert.equal(response.status,200);
});
test('拒答、不完整、异常方案、模型失败都不退回假AI',async()=>{
  for(const result of [
    {status:'incomplete',output:[]},
    {status:'completed',output:[{content:[{type:'refusal'}]}]},
    {status:'completed',output:[{content:[{type:'output_text',text:'{"xp":999}'}]}]},
    {status:'completed',output:[{content:[{type:'output_text',text:'A'.repeat(16001)}]}]},
  ])assert.equal((await run(createDirectorHandler(),{fetcher:async()=>Response.json(result)})).status,502);
  assert.equal((await run(createDirectorHandler(),{fetcher:async()=>new Response('',{status:429})})).status,502);
});
test('单实例每小时最多24次，过期后恢复',async()=>{
  const handler=createDirectorHandler();let time=10000000,calls=0;
  const options={now:()=>time,fetcher:async()=>{calls++;return success();}};
  for(let index=0;index<24;index++)assert.equal((await run(handler,options)).status,200);
  assert.equal((await run(handler,options)).status,429);assert.equal(calls,24);
  time+=3600001;assert.equal((await run(handler,options)).status,200);
});
test('并发最多两次，关闭页面取消模型请求并释放占用',async()=>{
  const handler=createDirectorHandler();let entered=0;
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const fetcher=async()=>{entered++;await gate;return success();};
  const first=run(handler,{fetcher}),second=run(handler,{fetcher});
  while(entered!==2)await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await run(handler)).status,429);
  release();assert.equal((await first).status,200);assert.equal((await second).status,200);
  const request=Readable.from([JSON.stringify({idea:'认识工具'})]);
  request.method='POST';request.headers={origin,authorization:`Bearer ${token}`,'content-type':'application/json'};
  const response=new EventEmitter();response.writeHead=()=>{};response.end=()=>{};
  let aborted=false;
  await handler(request,response,{host:'127.0.0.1',port:4173,env,fetcher:async(url,options)=>{
    response.destroyed=true;response.emit('close');aborted=options.signal.aborted;throw new Error('aborted');
  }});
  assert.equal(aborted,true);
  assert.equal((await run(handler)).status,200);
});
