const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const minute=60000,loginLifetime=10*minute,sessionLifetime=30*24*60*minute;
const api='https://api.github.com';
const savePath='/contents/save.v1.enc.json';
const noncePattern=/^[a-zA-Z0-9_-]{43}$/;
const shaPattern=/^[0-9a-f]{40}$/;
const methods=['start','finish','session','read','write','logout'];

function base64(bytes){
  let binary='';
  for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(binary);
}
function bytes(value){return Uint8Array.from(atob(value),char=>char.charCodeAt(0));}
function urlSafe(value){return base64(value).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
function random(){return urlSafe(crypto.getRandomValues(new Uint8Array(32)));}
async function digest(value){return urlSafe(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))));}

class CloudError extends Error {
  constructor(status,code){super(code);this.status=status;}
}
function reject(status,code){throw new CloudError(status,code);}
function configuration(env){
  const site=new URL(env.WANXIANG_WEB_URL);
  const local=['127.0.0.1','localhost'].includes(site.hostname);
  if((site.protocol!=='https:'&&!(local&&site.protocol==='http:'))||site.username||site.password||site.search||site.hash||!site.pathname.endsWith('/'))throw new Error('WANXIANG_WEB_URL');
  const mode=env.WANXIANG_MODE||'personal';
  if(!['personal','accounts'].includes(mode))throw new Error('WANXIANG_MODE');
  const accounts=mode==='accounts';
  let allowedUsers=null;
  if(env.WANXIANG_ALLOWED_USER_IDS!==undefined){
    if(!accounts||typeof env.WANXIANG_ALLOWED_USER_IDS!=='string'||env.WANXIANG_ALLOWED_USER_IDS.length>2000)throw new Error('WANXIANG_ALLOWED_USER_IDS');
    const values=env.WANXIANG_ALLOWED_USER_IDS.split(',').map(value=>value.trim());
    if(!values.length||values.length>100||values.some(value=>!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))))throw new Error('WANXIANG_ALLOWED_USER_IDS');
    allowedUsers=new Set(values.map(Number));
  }
  const ownerId=Number(env.WANXIANG_USER_ID),repoId=Number(env.WANXIANG_REPO_ID);
  if(accounts&&(env.WANXIANG_USER_ID||env.WANXIANG_REPO_ID||env.WANXIANG_VAULT_NAME||env.WANXIANG_APP_SLUG))throw new Error('独立账号服务不能配置个人仓库。');
  if(!accounts&&![ownerId,repoId].every(value=>Number.isSafeInteger(value)&&value>0))throw new Error('WANXIANG_USER_ID / WANXIANG_REPO_ID');
  const repo=env.WANXIANG_VAULT_NAME||'wanxiang-vault';
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(repo))throw new Error('WANXIANG_VAULT_NAME');
  const clientId=env.WANXIANG_CLIENT_ID,clientSecret=env.WANXIANG_CLIENT_SECRET;
  if(!/^[a-zA-Z0-9_-]{8,100}$/.test(clientId||'')||!clientSecret||clientSecret.length<20)throw new Error('GitHub App credentials');
  const key=bytes(env.WANXIANG_SESSION_KEY||'');
  if(key.length!==32)throw new Error('WANXIANG_SESSION_KEY');
  return {site,ownerId,repoId,repo,clientId,clientSecret,key,accounts,allowedUsers};
}

function envelope(value){
  if(typeof value!=='string'||value.length>1300000)reject(413,'file_size');
  try{
    const decoded=bytes(value);
    if(decoded.length>950000)reject(413,'file_size');
    const raw=JSON.parse(decoder.decode(decoded));
    if(raw.format!=='wanxiang-encrypted'||raw.version!==1||raw.kdf!=='PBKDF2-SHA256'||raw.iterations!==310000||
      ![raw.salt,raw.iv,raw.data].every(part=>typeof part==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(part))||
      bytes(raw.salt).length!==16||bytes(raw.iv).length!==12||bytes(raw.data).length<16||Object.keys(raw).length!==7)reject(400,'file_format');
    return {content:value,encoding:'base64',size:decoded.length};
  }catch(error){if(error instanceof CloudError)throw error;reject(400,'file_format');}
}
async function readBody(request,limit){
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')reject(415,'json_required');
  if(Number(request.headers.get('content-length'))>limit)reject(413,'file_size');
  let size=0,text='';const stream=new TextDecoder('utf-8',{fatal:true});
  try{
    for await(const part of request.body||[]){
      size+=part.byteLength;if(size>limit)reject(413,'file_size');
      text+=stream.decode(part,{stream:true});
    }
    const parsed=JSON.parse(text+stream.decode());
    if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')reject(400,'bad_input');
    return parsed;
  }catch(error){if(error instanceof CloudError)throw error;reject(400,'bad_input');}
}

export function createCloudService({env,store,archives,fetcher=fetch,now=Date.now}){
  const config=configuration(env);
  const {site,ownerId,repoId,repo,clientId,clientSecret,accounts,allowedUsers}=config;
  if(accounts&&(!archives?.read||!archives?.save))throw new Error('需要独立的账号存档库。');
  const key=crypto.subtle.importKey('raw',config.key,'AES-GCM',false,['encrypt','decrypt']);
  const binding=accounts?`${site.href}:${clientId}:accounts`:`${site.href}:${clientId}:${ownerId}:${repoId}:${repo}`;
  const pendingRefresh=new Map();
  function limit(id,maximum,duration){
    const record=store.get(`limit:${id}`,now())||{count:0,expiry:now()+duration};
    if(record.count>=maximum)reject(429,'too_many');
    store.put(`limit:${id}`,{...record,count:record.count+1},record.expiry);
  }
  async function saveSession(id,session,updating=false){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(binding+id)},await key,encoder.encode(JSON.stringify(session)));
    if(updating&&!store.get(id,now()))reject(401,'login_required');
    store.put(id,{iv:base64(iv),data:base64(new Uint8Array(data))},session.expiresAt);
  }
  async function getSession(id){
    const raw=store.get(id,now());
    if(!raw)reject(401,'login_required');
    try{
      const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(raw.iv),additionalData:encoder.encode(binding+id)},await key,bytes(raw.data));
      const session=JSON.parse(decoder.decode(decoded));
      if(session.expiresAt<=now())reject(401,'login_required');
      return session;
    }catch{reject(401,'login_required');}
  }
  async function exchange(params){
    const response=await fetcher('https://github.com/login/oauth/access_token',{
      method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000),
      headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded','User-Agent':'Wanxiang-Archive'},
      body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,...params}).toString(),
    });
    if(response.status>=300&&response.status<400)reject(502,'unexpected_redirect');
    if(response.status===429||response.status>=500)reject(503,'github_busy');
    const token=await response.json();
    if(!response.ok||token.error||!token.access_token?.startsWith('ghu_')||!token.refresh_token?.startsWith('ghr_')||
      (token.scope&&token.scope!=='offline_access')||!Number.isSafeInteger(token.expires_in)||token.expires_in<=0||
      !Number.isSafeInteger(token.refresh_token_expires_in)||token.refresh_token_expires_in<=0)reject(401,'login_required');
    return {access:token.access_token,refresh:token.refresh_token,refreshUntil:now()+token.refresh_token_expires_in*1000,validUntil:now()+token.expires_in*1000};
  }
  async function github(tokens,path,options={}){
    const response=await fetcher(api+path,{
      ...options,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000),
      headers:{'User-Agent':'Wanxiang-Archive',Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',Authorization:`Bearer ${tokens.access}`},
    });
    if(response.status>=300&&response.status<400)reject(502,'unexpected_redirect');
    if(response.status===401)reject(401,'login_required');
    if(response.status===429||response.headers.get('x-ratelimit-remaining')==='0'&&!response.ok||response.status>=500)reject(503,'github_busy');
    if(response.status===403)reject(403,accounts?'identity_failed':'vault_access');
    return response;
  }
  async function checkVault(session){
    const path=`/repos/${session.login}/${repo}`;
    const response=await github(session,path);
    if(!response.ok)reject(403,'vault_access');
    const info=await response.json();
    if(info.private!==true||info.id!==repoId||info.owner?.id!==ownerId||info.full_name?.toLowerCase()!==path.slice(7).toLowerCase()||info.archived||info.disabled||info.permissions?.push!==true)reject(403,'wrong_vault');
    return path;
  }
  async function checkInstallation(tokens){
    const installations=await github(tokens,'/user/installations?per_page=100');
    if(!installations.ok)reject(403,'vault_access');
    const installation=(await installations.json()).installations?.find(item=>item.account?.id===ownerId);
    if(!Number.isSafeInteger(installation?.id)||installation.suspended_at||installation.permissions?.contents!=='write')reject(403,'vault_access');
    if(installation.repository_selection!=='selected')reject(403,'scope_too_wide');
    const selection=await github(tokens,`/user/installations/${installation.id}/repositories?per_page=2`);
    if(!selection.ok)reject(403,'vault_access');
    const list=await selection.json();
    if(list.total_count!==1||list.repositories?.length!==1)reject(403,'scope_too_wide');
    if(list.repositories[0].id!==repoId)reject(403,'wrong_vault');
  }
  async function identity(tokens){
    const account=await github(tokens,'/user');
    if(!account.ok)reject(403,'wrong_account');
    const user=await account.json();
    if(!Number.isSafeInteger(user.id)||user.id<=0||typeof user.login!=='string'||!/^[a-zA-Z0-9-]{1,39}$/.test(user.login))reject(403,'wrong_account');
    return {userId:user.id,login:user.login};
  }
  async function authenticate(tokens){
    const user=await identity(tokens);
    if(accounts){
      if(allowedUsers&&!allowedUsers.has(user.userId))reject(403,'account_not_enabled');
      return {...tokens,...user};
    }
    if(user.userId!==ownerId)reject(403,'wrong_account');
    await checkInstallation(tokens);
    const session={...tokens,login:user.login};
    await checkVault(session);
    return session;
  }
  async function renew(id){
    const session=await getSession(id);
    if(session.validUntil>now()+2*minute)return session;
    if(session.refreshUntil<=now())reject(401,'login_required');
    const tokens=await exchange({grant_type:'refresh_token',refresh_token:session.refresh});
    const refreshed={...session,...tokens};
    await saveSession(id,refreshed,true);
    return refreshed;
  }
  async function authorize(id){
    if(!pendingRefresh.has(id))pendingRefresh.set(id,renew(id).finally(()=>pendingRefresh.delete(id)));
    return pendingRefresh.get(id);
  }
  function profile(session){
    if(accounts)return {mode:'accounts',login:session.login,userId:session.userId,expiresAt:session.expiresAt};
    return {login:session.login,userId:ownerId,repo,repoId,expiresAt:session.expiresAt};
  }
  async function accountRequest(id,session,operation,body){
    const user=await identity(session);
    if(user.userId!==session.userId||!store.get(id,now()))reject(401,'login_required');
    if(allowedUsers&&!allowedUsers.has(user.userId)){store.remove(id);reject(403,'account_not_enabled');}
    if(operation==='session')return profile({...session,login:user.login});
    if(operation==='read'){
      const file=archives.read(user.userId);
      if(!file)return {file:null};
      if(typeof file.sha!=='string'||!shaPattern.test(file.sha))reject(422,'invalid_archive');
      return {file:{...envelope(file.content),sha:file.sha}};
    }
    if(operation!=='write')reject(404,'not_found');
    const {content}=envelope(body.content);
    if(!archives.save(user.userId,content,body.sha,now()))reject(409,'conflict');
    return {saved:true};
  }
  async function processRequest(request,operation,body){
    const allowed={start:['challenge'],finish:['state','code','verifier'],session:[],read:[],write:['content','sha'],logout:[]};
    if(Object.keys(body).some(field=>!allowed[operation].includes(field)))reject(400,'bad_input');
    if('sha' in body&&(typeof body.sha!=='string'||!shaPattern.test(body.sha)))reject(400,'bad_input');
    if(operation==='start'){
      if(typeof body.challenge!=='string'||!noncePattern.test(body.challenge))reject(400,'bad_input');
      store.sweep(now());
      const attempts=store.get('starts',now())||{count:0,expiry:now()+loginLifetime};
      if(attempts.count>=(accounts?240:40))reject(429,'too_many');
      store.put('starts',{...attempts,count:attempts.count+1},attempts.expiry);
      const state=random();
      store.put(`login:${state}`,{challenge:body.challenge},now()+loginLifetime);
      if(accounts)return {state,clientId,redirectUri:site.href,mode:'accounts'};
      const slug=env.WANXIANG_APP_SLUG;
      return {state,clientId,redirectUri:site.href,...(/^[a-z0-9-]{1,100}$/.test(slug||'')?{installUrl:`https://github.com/apps/${slug}/installations/new`}:{})};
    }
    if(operation==='finish'){
      limit('finish',accounts?480:80,loginLifetime);
      if(typeof body.state!=='string'||typeof body.verifier!=='string'||!noncePattern.test(body.state)||!noncePattern.test(body.verifier)||typeof body.code!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(body.code))reject(400,'bad_input');
      const challenge=await digest(body.verifier);
      const pending=store.get(`login:${body.state}`,now());
      if(!pending||challenge!==pending.challenge)reject(400,'invalid_state');
      store.remove(`login:${body.state}`);
      const tokens=await exchange({code:body.code,code_verifier:body.verifier,redirect_uri:site.href});
      const session={...await authenticate(tokens),expiresAt:now()+sessionLifetime};
      const credential=random();
      await saveSession(`session:${await digest(credential)}`,session);
      return {credential,...profile(session)};
    }
    const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')||'');
    if(!match)reject(401,'login_required');
    const id=`session:${await digest(match[1])}`;
    if(operation==='logout'){
      store.remove(id);
      return {loggedOut:true};
    }
    if(!store.get(id,now()))reject(401,'login_required');
    limit(id,120,minute);
    try{
      const session=await authorize(id);
      if(accounts)return await accountRequest(id,session,operation,body);
      const path=await checkVault(session);
      if(!store.get(id,now()))reject(401,'login_required');
      if(operation==='session'){await checkInstallation(session);return profile(session);}
      if(operation==='read'){
        const response=await github(session,path+savePath);
        if(response.status===404)return {file:null};
        if(!response.ok)reject(502,'read_failed');
        const file=await response.json();
        if(file.type!=='file'||file.encoding!=='base64'||typeof file.sha!=='string'||!shaPattern.test(file.sha)||typeof file.content!=='string'||!Number.isSafeInteger(file.size)||file.size<1||file.size>950000)reject(422,'invalid_archive');
        return {file:{...envelope(file.content.replace(/\s/g,'')),sha:file.sha}};
      }
      const {content}=envelope(body.content);
      const response=await github(session,path+savePath,{method:'PUT',body:JSON.stringify({message:'Sync encrypted learning archive',content,...(body.sha?{sha:body.sha}:{})})});
      if([409,422].includes(response.status))reject(409,'conflict');
      if(!response.ok)reject(502,'write_failed');
      return {saved:true};
    }catch(error){
      if(error instanceof CloudError&&error.status===401)store.remove(id);
      throw error;
    }
  }
  return async request=>{
    const url=new URL(request.url),operation=url.pathname.slice('/api/cloud/'.length);
    const origin=request.headers.get('origin');
    const headers={'Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
    if(origin!==site.origin)return Response.json({error:'origin'},{status:403,headers});
    Object.assign(headers,{'Access-Control-Allow-Origin':site.origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'});
    if(!url.pathname.startsWith('/api/cloud/')||!methods.includes(operation)||url.search)return Response.json({error:'not_found'},{status:404,headers});
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST')return Response.json({error:'post_required'},{status:405,headers});
    try{
      const body=await readBody(request,operation==='write'?1301000:2048);
      return Response.json(await processRequest(request,operation,body),{headers});
    }catch(error){
      if(error instanceof CloudError)return Response.json({error:error.message},{status:error.status,headers});
      return Response.json({error:'service_error'},{status:502,headers});
    }
  };
}
