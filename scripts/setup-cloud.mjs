import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,mkdir,writeFile,chmod} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolve} from 'node:path';
import {cloudOrigin} from '../app/js/cloud-client.js';

const run=promisify(execFile);
function argument(name,fallback){
  const position=process.argv.indexOf(name);
  if(position<0)return fallback;
  const value=process.argv[position+1];
  if(!value||value.startsWith('--'))throw new Error(`${name} 需要一个值。`);
  return value;
}
const requestedSite=argument('--site','https://yiy1x.github.io/wanxiang-archive/');
const project=argument('--repo','yiy1x/wanxiang-archive'),vault=argument('--vault',`${project.split('/')[0]}/wanxiang-vault`);
if(![project,vault].every(value=>/^[a-zA-Z0-9-]{1,39}\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value)))throw new Error('仓库必须是 owner/repo 格式。');
const site=new URL(requestedSite);
if(site.protocol!=='https:'||site.username||site.password||site.search||site.hash||!site.pathname.endsWith('/'))throw new Error('站点必须是末尾带 / 的 HTTPS 根页面，不带密钥或查询参数。');
const publicSite=site.href;
const accounts=process.argv.includes('--accounts');
const config=accounts?'cloud/accounts.toml':'cloud/wrangler.toml';
const root=resolve('.local'),savePath=resolve(root,accounts?'accounts-setup.json':'cloud-setup.json');
const port=Number(process.env.WANXIANG_SETUP_PORT||(accounts?4339:4329)),origin=`http://127.0.0.1:${port}`;
if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error('向导端口需要在1024到65535之间。');
const setupToken=randomBytes(32).toString('hex'),registrationState=randomBytes(32).toString('hex');
const tool=argument('--wrangler',null);
const wrangler=tool?resolve(tool):null;
const dryRun=process.argv.includes('--dry-run');
await mkdir(root,{recursive:true,mode:0o700});
await chmod(root,0o700);
let saved={};if(!dryRun)try{saved=JSON.parse(await readFile(savePath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error(`本机部署配置无法读取，请先备份 .local/${accounts?'accounts-setup':'cloud-setup'}.json 后检查文件，不会覆盖。`);}
if(saved.clientId&&((saved.site||'https://yiy1x.github.io/wanxiang-archive/')!==publicSite||(saved.project||'yiy1x/wanxiang-archive')!==project||!accounts&&(saved.vault||'yiy1x/wanxiang-vault')!==vault))throw new Error('已保存配置属于另一个站点或仓库。请在独立项目目录中配置，不会覆盖已有服务。');
let metadata;
if(dryRun)metadata={id:202,owner:{id:101,login:'synthetic'},private:true};
else{
  const {stdout}=await run('gh',accounts?['api','user','--jq','{owner:{id:.id,login:.login}}']:['api',`repos/${vault}`,'--jq','{id:.id,owner:{id:.owner.id,login:.owner.login},private:.private}']);
  metadata=JSON.parse(stdout);
}
if(!Number.isSafeInteger(metadata.owner.id)||typeof metadata.owner.login!=='string'||!/^[a-zA-Z0-9-]{1,39}$/.test(metadata.owner.login)||!accounts&&(!metadata.private||!Number.isSafeInteger(metadata.id)))throw new Error('GitHub账号或私有库配置不正确。');
let registrationPending=false,busy=false,message='',authorization='',deployed=saved.deployed||'';
const appName=`wanxiang-${accounts?'login':'sync'}-${metadata.owner.login.slice(0,11)}-${randomBytes(3).toString('hex')}`;
const workerName=saved.workerName||`wanxiang-${accounts?'accounts':'cloud'}-${metadata.owner.id}-${randomBytes(4).toString('hex')}`;
const manifest={name:appName,url:publicSite,description:accounts?'万象档案登录与按账号隔离的加密同步':'仅为万象档案同步加密个人存档',redirect_url:`${origin}/callback`,callback_urls:[publicSite],setup_url:publicSite+'#settings',public:accounts,default_permissions:accounts?{}:{contents:'write',metadata:'read'},default_events:[],hook_attributes:{url:publicSite,active:false},request_oauth_on_install:false};
const escaped=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const credentials=()=>({WANXIANG_CLIENT_SECRET:saved.clientSecret,WANXIANG_SESSION_KEY:saved.sessionKey||randomBytes(32).toString('base64')});
async function persist(){saved={...saved,site:publicSite,project,...(accounts?{}:{vault})};await writeFile(savePath,JSON.stringify(saved,null,2),{mode:0o600});await chmod(savePath,0o600);}
function executeWrangler(args,{input}={}){
  if(!wrangler)throw new Error('先通过 --wrangler 指定固定版本 Wrangler。');
  return new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,[wrangler,...args],{cwd:process.cwd(),env:{...process.env,WRANGLER_SEND_METRICS:'false'},timeout:180000,maxBuffer:1024*1024},(error,stdout,stderr)=>{
      if(error){reject(new Error('Cloudflare 操作未完成。检查账号授权、Free plan 配额与网络后重试。'));return;}
      resolve({stdout,stderr});
    });
    if(input)child.stdin.end(input);
  });
}
function status(){return {demo:dryRun,accounts,registered:Boolean(saved.clientId),appName:saved.slug||appName,install:!accounts&&saved.slug?`https://github.com/apps/${saved.slug}/installations/new`:'',busy,message,authorization,deployed};}
async function configure(request){
  if(request.headers.origin!==origin||request.headers['content-type']!=='application/json'||!request.headers['x-setup-token']||
    Buffer.byteLength(request.headers['x-setup-token'])!==Buffer.byteLength(setupToken)||!timingSafeEqual(Buffer.from(request.headers['x-setup-token']),Buffer.from(setupToken)))throw new Error('仅允许本机向导。');
  let text='';for await(const chunk of request){text+=chunk;if(text.length>2048)throw new Error('输入过长。');}
  return JSON.parse(text||'{}');
}
async function loginCloudflare(){
  if(dryRun)throw new Error('演示模式不登录 Cloudflare。');
  if(!wrangler)throw new Error('未指定 Wrangler。');
  busy=true;authorization='';message='正在生成 Cloudflare 授权页，请在打开后两分钟内确认。超时可重新打开。';
  let output='';
  const child=execFile(process.execPath,[wrangler,'login','--browser=false','--scopes','account:read','user:read','workers_scripts:write'],{cwd:process.cwd(),env:{...process.env,WRANGLER_SEND_METRICS:'false'},timeout:600000,maxBuffer:1024*1024},error=>{
    busy=false;message=error?'Cloudflare 授权未完成或已超时。请先登录 Cloudflare，再点击重新打开授权。':'Cloudflare 登录完成。可部署独立登录服务。';authorization='';
  });
  child.stdout.on('data',part=>{
    output=(output+part).slice(-32768);
    const match=output.match(/https:\/\/dash\.cloudflare\.com\/oauth2\/auth\?[^\s\x1b]+(?=[\s\x1b])/);
    if(match)authorization=match[0];
  });
}
async function deploy(){
  if(dryRun)throw new Error('演示模式不部署。');
  if(!saved.clientId||!saved.clientSecret)throw new Error('请先注册 GitHub App。');
  busy=true;message='正在部署 Cloudflare SQLite 会话服务…';
  try{
    const secrets=credentials();saved.sessionKey=secrets.WANXIANG_SESSION_KEY;saved.workerName=workerName;await persist();
    const args=['deploy','--config',config,'--name',workerName,'--var',`WANXIANG_WEB_URL:${publicSite}`,'--var',`WANXIANG_CLIENT_ID:${saved.clientId}`,...(accounts?['--var',`WANXIANG_ALLOWED_USER_IDS:${metadata.owner.id}`]:['--var',`WANXIANG_USER_ID:${metadata.owner.id}`,'--var',`WANXIANG_REPO_ID:${metadata.id}`,'--var',`WANXIANG_VAULT_NAME:${vault.split('/')[1]}`,'--var',`WANXIANG_APP_SLUG:${saved.slug}`])];
    const result=await executeWrangler(args);
    const matches=[...result.stdout.matchAll(/https:\/\/[a-z0-9.-]+\.workers\.dev\b/g)];
    if(!matches.length)throw new Error('部署输出没有服务地址，请在Cloudflare控制台查看。');
    const url=cloudOrigin(matches.at(-1)[0]);
    await executeWrangler(['secret','bulk','--config',config,'--name',workerName],{input:JSON.stringify(secrets)});
    const health=await fetch(url+'/health',{redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!health.ok||(await health.json()).service!=='wanxiang-cloud')throw new Error('服务部署后健康检查未通过。');
    const challenge=randomBytes(32).toString('base64url');
    const ready=await fetch(url+'/api/cloud/start',{method:'POST',redirect:'error',headers:{Origin:new URL(publicSite).origin,'Content-Type':'application/json'},body:JSON.stringify({challenge}),signal:AbortSignal.timeout(15000)});
    const confirmation=await ready.json();
    if(!ready.ok||confirmation.clientId!==saved.clientId||confirmation.redirectUri!==publicSite||accounts!==(confirmation.mode==='accounts'))throw new Error('服务配置检查未通过，未关联公开网站。');
    deployed=url;saved.deployed=url;await persist();
    message=accounts?'账号服务已部署并验证，暂仅为你的 GitHub 账号开通云同步。确认关联后，在电脑、手机分别登录即可。':`登录服务已部署并验证。最后安装GitHub App，仅选 ${vault}；再关联网站即可。`;
  }finally{busy=false;}
}
async function publish(){
  if(!deployed)throw new Error('请先部署服务。');
  if(dryRun)throw new Error('只读演示模式不关联网站。');
  busy=true;
  try{
    await run('gh',['variable','set',accounts?'WANXIANG_ACCOUNT_ORIGIN':'WANXIANG_CLOUD_ORIGIN','--repo',project,'--body',deployed]);
    await run('gh',['workflow','run','verify.yml','--repo',project,'--ref','main']);
    message='已将登录服务关联网站，并触发自动测试与发布。部署完成后在游戏中点击 GitHub 登录。';
  }finally{busy=false;}
}
const markup=()=>`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>万象档案 · ${accounts?'多人账号同步':'个人仓库同步'}</title><link rel="stylesheet" href="/style.css"></head><body><main><p>仅在你的电脑运行 · 不读取学习笔记</p><h1>开启${accounts?'多人账号同步':'个人仓库同步'}</h1><p>管理员只需设置一次。未启用时，游戏仍可在本机完整使用。</p><p>目标项目：<b>${escaped(project)}</b><br>游戏地址：${escaped(publicSite)}</p>
<section><h2>1. 注册自己的 GitHub App</h2><p>${accounts?'注册公开登录 App，不申请仓库权限，只验证玩家身份。这个步骤只由站点管理员做一次，访客不需要配置。':'仅请求存档库 Contents 读写权限。'}注册的最终确认由你本人完成。</p><form action="${dryRun?'#':`https://github.com/settings/apps/new?state=${registrationState}`}" method="POST"><input type="hidden" name="manifest" value="${escaped(JSON.stringify(manifest))}"><button type="submit" id="registration" ${dryRun?'disabled':''}>${dryRun?'演示模式 · 不注册':'打开 GitHub 注册页'}</button></form><p id="registered"></p><a id="install" target="_blank" rel="noopener noreferrer"></a>${accounts?'<p>不要增加 Contents、邮件或组织权限，登录后无需安装到仓库。</p>':`<p>安装时选择 <b>Only select repositories</b>，只选 <b>${escaped(vault)}</b>。</p>`}</section>
<section><h2>2. 登录 Cloudflare</h2><p>先在新标签页<a href="https://dash.cloudflare.com/login" target="_blank" rel="noopener noreferrer">登录或注册 Cloudflare</a>，可用 GitHub 登录，使用免费方案即可。完成后回到这里继续。</p><button data-operation="login">我已登录，打开 Cloudflare 授权</button><p>点击后才生成链接并自动打开，需在两分钟内确认；超时可回这里重新打开。仅请求账号、用户信息读取和 Workers 脚本管理权限，不申请账单、邮件、域名或其他产品权限。脚本权限可管理账号内的 Workers，并非仅限本项目；本向导只部署独立的万象同步服务。</p><p><a id="authorization" target="_blank" rel="noopener noreferrer"></a></p></section>
<section><h2>3. 部署${accounts?'账号同步':'登录'}服务</h2><p>会创建独立 Worker <b>${escaped(workerName)}</b> 和 SQLite-backed Durable Object，并上传 GitHub App 的 client secret 及会话加密密钥。名称带随机后缀，避免覆盖其他项目。${accounts?`首批只允许 <b>${escaped(metadata.owner.login)}</b> 登录云同步，其他访客仍可在本机使用。按 GitHub 数字编号校验身份，学习口令不交给服务；不会把学习记录放到公开源码库。以后向更多账号开放前须检查配额、备份、隐私和删除申请流程。`:'模型 API、学习口令、笔记不会上传。'}</p><button data-operation="deploy">确认部署到我的 Cloudflare 账号</button><p id="deployed"></p></section>
<section><h2>4. 关联游戏网站</h2><p>会为指定 GitHub 项目设置公开服务地址并触发测试发布，不创建令牌，不上传个人存档。${accounts?'发布后访客在存档页看到账号登录。尚未开启的站点继续本机游玩，不显示无效登录按钮。':''}</p><button data-operation="publish">确认关联网站并发布</button></section><p id="message" role="status"></p><a href="${publicSite}" target="_blank" rel="noopener noreferrer">打开游戏</a></main><script src="/setup.js"></script></body></html>`;
const script=`const token=${JSON.stringify(setupToken)};let openAuthorization=false,refreshVersion=0;async function refresh(){const version=++refreshVersion;const state=await(await fetch('/api/status')).json();if(version!==refreshVersion)return;document.getElementById('registered').textContent=state.registered?'已注册：'+state.appName:'';document.getElementById('registration').disabled=state.demo||state.registered;const install=document.getElementById('install');install.href=state.install;install.textContent=state.install?'安装 GitHub App（仅选存档库）':'';const auth=document.getElementById('authorization');auth.href=state.authorization;auth.textContent=state.authorization?'打开 Cloudflare 授权页':'';document.getElementById('deployed').textContent=state.deployed?'服务：'+state.deployed:'';document.getElementById('message').textContent=state.message;for(const button of document.querySelectorAll('[data-operation]'))button.disabled=state.demo||state.busy||(button.dataset.operation==='deploy'&&!state.registered)||(button.dataset.operation==='publish'&&!state.deployed);if(openAuthorization&&state.authorization){openAuthorization=false;location.assign(state.authorization);}else if(!state.busy)openAuthorization=false;}for(const button of document.querySelectorAll('[data-operation]'))button.addEventListener('click',async()=>{button.disabled=true;refreshVersion++;openAuthorization=false;try{const response=await fetch('/api/'+button.dataset.operation,{method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':token},body:'{}'});if(!response.ok)document.getElementById('message').textContent=(await response.json()).error;else openAuthorization=button.dataset.operation==='login';await refresh();}catch{openAuthorization=false;button.disabled=false;document.getElementById('message').textContent='无法连接本机向导，请保持它运行后重试。';}});refresh();setInterval(refresh,2000);`;
const style='body{margin:0;background:#eef3f5;color:#24465a;font:15px/1.8 system-ui}main{max-width:740px;margin:45px auto;padding:0 24px}h1{font-size:31px}h2{font-size:20px}section{margin:20px 0;padding:25px;border:1px solid #c2d5de;border-radius:12px;background:white}button{border:0;border-radius:7px;color:white;background:#205971;padding:11px 17px;font:inherit;cursor:pointer}button:disabled{opacity:.45}a{color:#165c7c}#message{white-space:pre-wrap}';
createServer(async(request,response)=>{
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'"};
  const reply=(status,body,type='application/json')=>{response.writeHead(status,{...headers,'Content-Type':type});response.end(type==='application/json'?JSON.stringify(body):body);};
  if(request.headers.host!==`127.0.0.1:${port}`)return reply(403,{error:'仅允许回环主机。'});
  try{
    const url=new URL(request.url,origin);
    if(url.pathname==='/callback'){
      if(dryRun)throw new Error('演示模式不创建 GitHub App。');
      if(!registrationPending||url.searchParams.get('state')!==registrationState||!/^[A-Za-z0-9]{1,256}$/.test(url.searchParams.get('code')||''))throw new Error('注册回调无效，请重新打开本机向导。');
      registrationPending=false;
      const remote=await fetch(`https://api.github.com/app-manifests/${url.searchParams.get('code')}/conversions`,{method:'POST',redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'Wanxiang-Cloud-Setup'},signal:AbortSignal.timeout(15000)});
      if(!remote.ok)throw new Error('注册换取配置未完成，请在GitHub App设置中手动获取Client ID和Secret。');
      const app=await remote.json();
      if(typeof app.client_id!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(app.client_id)||typeof app.client_secret!=='string'||app.client_secret.length<20||typeof app.slug!=='string'||!/^[a-z0-9-]{1,100}$/.test(app.slug)||app.owner?.id!==metadata.owner.id)throw new Error('注册账号不匹配，请检查。');
      saved={...saved,clientId:app.client_id,clientSecret:app.client_secret,slug:app.slug};await persist();
      message='GitHub App已注册；不需要的私钥和Webhook secret未保存。';
      response.writeHead(303,{...headers,Location:origin+'/'});response.end();return;
    }
    if(url.pathname==='/api/status')return reply(200,status());
    if(url.pathname.startsWith('/api/')){
      if(request.method!=='POST')throw new Error('需要POST。');await configure(request);if(busy)throw new Error('上一项操作还在进行。');
      const op=url.pathname.slice(5);
      if(op==='login')await loginCloudflare();else if(op==='deploy')await deploy();else if(op==='publish')await publish();else throw new Error('操作不存在。');
      return reply(200,{okay:true});
    }
    if(request.method!=='GET')return reply(405,{error:'只允许GET。'});
    if(url.pathname==='/'){registrationPending=!saved.clientId;return reply(200,markup(),'text/html; charset=utf-8');}
    if(url.pathname==='/setup.js')return reply(200,script,'text/javascript; charset=utf-8');
    if(url.pathname==='/style.css')return reply(200,style,'text/css; charset=utf-8');
    reply(404,{error:'未找到页面。'});
  }catch(error){message=error.message;reply(400,{error:error.message});}
}).listen(port,'127.0.0.1',()=>console.log(`本机一次性向导 ${origin} · 私密配置只保存在 .local/${accounts?'accounts-setup':'cloud-setup'}.json`));
