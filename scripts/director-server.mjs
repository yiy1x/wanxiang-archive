import { DIRECTOR_INSTRUCTIONS, DIRECTOR_SCHEMA, PLAN_FORMAT, draftTask } from '../app/js/director.js';
import { timingSafeEqual } from 'node:crypto';
import { reviewInput, reviewResult, REVIEW_SCHEMA, REVIEW_INSTRUCTIONS } from '../app/js/review.js';
import { ACHIEVEMENTS } from '../app/js/catalog.js';

export function createDirectorHandler(){
  let active=0,attempts=[];
  return async function handle(request,response,{host,port,env=process.env,fetcher=fetch,now=Date.now}={}){
    const origin=request.headers.origin;
    const allowed=new Set([`http://${host}:${port}`,'https://yiy1x.github.io',...String(env.WANXIANG_ALLOWED_ORIGINS||'').split(',').map(value=>value.trim()).filter(Boolean)]);
    if(origin&&!allowed.has(origin)){response.writeHead(403,{'Cache-Control':'no-store'});response.end();return;}
    const headers={
      'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',Vary:'Origin',
      ...(origin?{'Access-Control-Allow-Origin':origin}:{}),
      'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization',
    };
    const reply=(status,body)=>{
      if(response.destroyed)return;
      response.writeHead(status,headers);response.end(JSON.stringify(body));
    };
    if(request.method==='OPTIONS'){response.writeHead(204,headers);response.end();return;}
    if(request.method!=='POST')return reply(405,{error:'POST required'});
    if(request.headers['content-type']?.split(';')[0].trim()!=='application/json')return reply(415,{error:'JSON required'});
    if(origin!==`http://${host}:${port}`){
      const secret=String(env.WANXIANG_DIRECTOR_TOKEN||'');
      const authorization=String(request.headers.authorization||'');
      const provided=Buffer.from(authorization.startsWith('Bearer ')?authorization.slice(7):'');
      const expected=Buffer.from(secret);
      if(!/^[\x21-\x7e]{16,256}$/.test(secret)||expected.length!==provided.length||!timingSafeEqual(expected,provided))return reply(401,{error:'Bridge authorization required'});
    }
    if(!env.WANXIANG_OPENAI_API_KEY||!env.WANXIANG_OPENAI_MODEL)return reply(503,{error:'Configure a server-side key and model.'});
    if(Number(request.headers['content-length'])>128000)return reply(413,{error:'Input too large'});
    let body,size=0;
    try{
      const chunks=[];
      for await(const chunk of request){
        const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;
        if(size>128000)return reply(413,{error:'Input too large'});
        chunks.push(bytes);
      }
      body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }catch{return reply(size>8000?413:400,{error:'Invalid JSON'});}
    const reviewing=body?.operation==='review';
    if(!reviewing&&Math.max(size,Number(request.headers['content-length'])||0)>8000)return reply(413,{error:'Input too large'});
    if(body?.operation&&!reviewing)return reply(400,{error:'Unsupported operation'});
    let input;
    if(reviewing){try{input=reviewInput(body);}catch{return reply(400,{error:'Invalid review input'});}}
    else if(!body||typeof body.idea!=='string'||!body.idea.trim()||body.idea.length>1000)return reply(400,{error:'Invalid learning intent'});
    const time=now();attempts=attempts.filter(timestamp=>time-timestamp<3600000);
    if(active>=2||attempts.length>=24)return reply(429,{error:'Request limit reached; try later.'});
    attempts.push(time);active++;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),40000);
    const cancel=()=>controller.abort();response.once('close',cancel);
    try{
      const remote=await fetcher('https://api.openai.com/v1/responses',{
        method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${env.WANXIANG_OPENAI_API_KEY}`},signal:controller.signal,
        body:JSON.stringify({model:env.WANXIANG_OPENAI_MODEL,instructions:reviewing?REVIEW_INSTRUCTIONS:`${DIRECTOR_INSTRUCTIONS}\n${PLAN_FORMAT}`,input:JSON.stringify(reviewing?{...input,candidates:ACHIEVEMENTS.filter(item=>input.codes.includes(item.id))}:{idea:body.idea}),store:false,max_output_tokens:reviewing?3000:2200,text:{format:{type:'json_schema',name:reviewing?'learning_review':'learning_task',strict:true,schema:reviewing?REVIEW_SCHEMA:DIRECTOR_SCHEMA}}}),
      });
      controller.signal.throwIfAborted();
      if(!remote.ok)return reply(502,{error:'Model request failed; check server model and quota.'});
      const result=await remote.json();
      controller.signal.throwIfAborted();
      if(result.status!=='completed'||!Array.isArray(result.output))return reply(502,{error:'Model response incomplete.'});
      const content=result.output.flatMap(item=>item.content||[]);
      if(content.some(item=>item.type==='refusal'))return reply(502,{error:'Model declined this request.'});
      const text=content.filter(item=>item.type==='output_text').map(item=>item.text).join('');
      if(text.length>16000)return reply(502,{error:'Model response too long.'});
      return reply(200,reviewing?{review:reviewResult(JSON.parse(text),input)}:{draft:draftTask(JSON.parse(text))});
    }catch{return reply(502,{error:'Model response could not be validated.'});}
    finally{clearTimeout(timer);response.removeListener('close',cancel);active--;}
  };
}

export const handleDirector=createDirectorHandler();
