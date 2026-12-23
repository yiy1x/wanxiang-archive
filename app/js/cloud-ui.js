import { CLOUD_ORIGIN,ACCOUNT_ORIGIN } from './cloud-config.js';
import { cloudOrigin,cloudRequest,authorizeUrl,verifier,pkce,profile,archiveFile,CloudSync } from './cloud-client.js';
import { unlockKey } from './crypto.js';
import { loadDevice,rememberDevice,forgetDevice } from './trusted-device.js';
import { info,checkBinding } from './storage.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const byId=id=>document.getElementById(id);
const loginKey=`wanxiang-login:${location.pathname.replace(/index\.html$/,'')}`;
const docs='https://github.com/yiy1x/wanxiang-archive/blob/main/docs/CLOUD-LOGIN.md';
const controlKey='wanxiang-cloud-control';
function controlStamp(){try{return localStorage.getItem(controlKey)||'';}catch{return '';}}
function savedOrigin(){try{return localStorage.getItem('wanxiang-cloud-origin')||'';}catch{return '';}}
function savedMode(){try{return localStorage.getItem('wanxiang-cloud-mode')||'';}catch{return '';}}
function archiveBinding(){
  const local=info();
  if(local?.binding)return local.binding;
  if(local?.migratedAt)try{return JSON.parse(localStorage.getItem('wanxiang-cloud-binding')||'null');}catch{}
  return null;
}

export function setupCloud({setClient,stopSync,synchronize,status,toast,render,isCurrent,manualConnection=()=>''}){
  let accountOrigin='';try{if(ACCOUNT_ORIGIN)accountOrigin=cloudOrigin(ACCOUNT_ORIGIN);}catch{}
  const binding=archiveBinding();
  let hosted=Boolean(accountOrigin&&(binding?binding.mode==='accounts':savedMode()==='accounts'||!savedOrigin()&&savedMode()!=='personal'));
  let origin='';try{origin=hosted?accountOrigin:cloudOrigin(savedOrigin()||CLOUD_ORIGIN);}catch{}
  let session=null,key=null,client=null,remember=false,remembered=false,phase='local',detail='',newArchive=null,version=0,saving=null,unlocking=false;
  let lastSynced='',pendingRevocation=null,installUrl='',sessionStamp=controlStamp();
  const control=new AbortController();
  const current=()=>session&&client&&isCurrent(client)&&sessionStamp===controlStamp();
  const updateEntry=()=>{
    const entry=byId('account-entry');
    entry.hidden=!hosted;
    entry.textContent=session?'我的账号':'登录同步';
    entry.setAttribute('aria-label',session?`管理 ${session.account.login} 的账号与同步`:'登录 GitHub，同步手机与电脑');
  };
  const refresh=()=>{updateEntry();if(location.hash==='#settings'){render();if(!hosted&&['authorizing','checking','locked','probe-error'].includes(phase)&&byId('cloud-settings'))byId('cloud-settings').open=true;}};
  const message=(text,error=false)=>{detail=text;if(error)toast(text,true);refresh();};
  function checkAccount(account){
    const bound=archiveBinding();
    if(hosted!==(account.mode==='accounts'))throw new Error('返回的同步服务类型不符，请核对连接设置。');
    checkBinding(bound,{mode:account.mode||'personal',origin,userId:account.userId,repoId:account.repoId});
  }
  function serviceDialog(){
    byId('cloud-service-form').elements.origin.value=hosted?savedOrigin():origin;
    byId('cloud-service-dialog').showModal();
  }
  async function startLogin(){
    if(manualConnection()){message('请先在高级设置断开手动连接，再使用 GitHub 登录。');return;}
    if(!origin){serviceDialog();return;}
    if(session){message('已有登录，请先解锁存档或退出此设备。');return;}
    sessionStamp=controlStamp();
    const request=++version;
    phase='authorizing';detail='正在打开 GitHub 授权…';refresh();
    try{
      const secret=verifier(),challenge=await pkce(secret);
      const result=await cloudRequest(origin,'start',{challenge},'',{signal:control.signal});
      if(hosted!==(result.mode==='accounts')||result.mode&&result.mode!=='accounts')throw new Error('服务类型与当前入口不符，请核对服务设置。');
      const redirect=new URL(result.redirectUri);
      const expected=new URL('./',location.href).href;
      if(redirect.href!==expected)throw new Error('登录服务的回调网址与当前页面不一致，请检查部署配置。');
      const url=authorizeUrl(result,challenge);
      if(request!==version)return;
      installUrl=/^https:\/\/github\.com\/apps\/[a-z0-9-]{1,100}\/installations\/new$/.test(result.installUrl||'')?result.installUrl:'';
      sessionStorage.setItem(loginKey,JSON.stringify({verifier:secret,state:result.state,origin,installUrl,at:Date.now(),stamp:sessionStamp}));
      location.assign(url);
    }catch(error){if(request!==version)return;phase='local';message(error.message,true);}
  }
  async function forget(){
    const previous=session&&{credential:session.credential,origin};
    version++;stopSync();client=null;key=null;session=null;remember=false;remembered=false;newArchive=null;phase='local';detail='此设备已退出，本机学习记录保留。';
    try{localStorage.setItem(controlKey,crypto.randomUUID());}catch{}
    try{sessionStorage.removeItem(loginKey);await forgetDevice();}catch(error){detail=error.message;}
    status('本机存档');refresh();
    if(previous){
      try{await cloudRequest(previous.origin,'logout',{},previous.credential);}
      catch{pendingRevocation=previous;message('此设备已忘记登录。网络恢复后会重试注销云端会话；会话最迟30天失效。');}
    }
  }
  async function connectKey(nextKey,shouldRemember){
    key=nextKey;remember=shouldRemember;
    client=new CloudSync({origin,credential:session.credential,account:session.account,key,allowCreate:newArchive===true});
    setClient(client);phase=navigator.onLine?'syncing':'offline';detail='';refresh();
    await synchronize();
  }
  async function probeArchive(request=version){
    if(!session||key||request!==version)return;
    const credential=session.credential;
    newArchive=null;phase='checking';detail='正在确认云存档…';refresh();
    try{
      const file=archiveFile(await cloudRequest(origin,'read',{},credential));
      if(request!==version||session?.credential!==credential)return;
      newArchive=file===null;phase='locked';
      detail=newArchive?'第一次使用，请设置一份只由你掌握的存档口令。':'输入这份云存档的口令，合并本机进度。';refresh();
    }catch(error){
      if(request!==version)return;
      if(error.status===401){session=null;phase='local';message(error.message,true);return;}
      phase='probe-error';message('云存档暂未读到。请重试确认，本机记录不会改动。',true);
    }
  }
  async function finishLogin(query,request){
    let pending;try{pending=JSON.parse(sessionStorage.getItem(loginKey)||'null');}catch{}
    sessionStorage.removeItem(loginKey);
    if(request!==version)return;
    if(!pending||pending.origin!==origin||pending.stamp!==controlStamp()||Date.now()-pending.at>600000||Date.now()<pending.at||query.get('state')!==pending.state)throw new Error('登录请求已失效，请重新登录。');
    if(query.has('error'))throw new Error(query.get('error')==='access_denied'?'已取消 GitHub 授权，本机记录不受影响。':'GitHub 登录未完成，请重新尝试。');
    installUrl=/^https:\/\/github\.com\/apps\/[a-z0-9-]{1,100}\/installations\/new$/.test(pending.installUrl||'')?pending.installUrl:'';
    const result=await cloudRequest(origin,'finish',{state:pending.state,verifier:pending.verifier,code:query.get('code')});
    if(request!==version){if(typeof result.credential==='string')cloudRequest(origin,'logout',{},result.credential).catch(()=>{});return;}
    const account=profile(result);
    if(typeof result.credential!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(result.credential))throw new Error('登录服务返回格式不正确。');
    try{checkAccount(account);}catch(error){cloudRequest(origin,'logout',{},result.credential).catch(()=>{});throw error;}
    session={account,credential:result.credential};
    await probeArchive(request);
  }
  async function init(){
    updateEntry();
    const query=new URL(location.href).searchParams;
    if(query.has('code')||query.has('error')){
      const clean=new URL(location.href);for(const field of ['code','state','error','error_description'])clean.searchParams.delete(field);
      clean.hash='settings';history.replaceState(null,'',clean.href);
      phase='authorizing';detail='正在验证 GitHub 登录…';refresh();
      const request=version;
      try{await finishLogin(query,request);}catch(error){if(request===version){phase=session?'locked':'local';message(error.message,true);}}
      return;
    }
    if(!origin)return;
    const request=version;
    let saved;
    try{saved=await loadDevice();}catch(error){detail=error.message;refresh();return;}
    if(!saved||request!==version||sessionStamp!==controlStamp())return;
    try{
      if(saved.origin!==origin)throw new Error('记住的设备来自不同的登录服务，请重新连接。');
      const account=profile(saved.account);checkAccount(account);
      session={account,credential:saved.credential};remembered=true;
      await connectKey(saved.key,true);
    }catch(error){phase='local';message(error.message,true);}
  }
  async function synced(target,pending=false){
    if(target!==client||!current())return;
    phase=pending?'pending':'connected';detail='';lastSynced=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    refresh();
    if(!remember||remembered||saving)return;
    const request=version,value={origin,credential:session.credential,account:session.account,key};
    saving=(async()=>{
      try{
        const stored=await rememberDevice(value,()=>request===version&&current());
        if(stored!==false&&request===version){remembered=true;message('已记住此设备，下次打开会自动同步。');}
      }catch(error){if(request===version)message(error.message,true);}
      finally{saving=null;}
    })();
  }
  async function failed(target,error){
    if(target!==client)return;
    if(['wrong_account','account_not_enabled'].includes(error.code)){
      version++;stopSync();client=null;key=null;remember=false;remembered=false;phase='error';
      const credential=session?.credential;session=null;
      if(credential)cloudRequest(origin,'logout',{},credential).catch(()=>{});
      try{await forgetDevice(credential);}catch{}
      status(error.code==='account_not_enabled'?'账号未开通 · 已停止同步':'账号不匹配 · 已停止同步');
    }else if(error.status===401){
      const credential=session?.credential;
      version++;stopSync();session=null;client=null;key=null;remember=false;remembered=false;
      try{await forgetDevice(credential);}catch{}
      phase='local';status('需要重新登录');
    }else if(error.code==='unlock_failed'||error.code==='archive_missing'){
      stopSync();client=null;key=null;remember=false;remembered=false;newArchive=error.code==='archive_missing'?null:false;phase=newArchive===null?'probe-error':'locked';
      try{await forgetDevice(session?.credential);}catch{}
      status('云存档待解锁');
    }else phase=error.code==='network'&&!navigator.onLine?'offline':key?'error':'locked';
    detail=error.message;refresh();
  }
  function panel(){
    const busy=['authorizing','syncing','checking'].includes(phase);
    const manual=manualConnection();
    const titles={local:'本机进度已保存',authorizing:'正在连接 GitHub',checking:'正在确认云存档','probe-error':'云存档等待重试',locked:'云存档等待解锁',pending:'本机已保存 · 等待同步',syncing:'正在同步',connected:'云存档已同步',offline:'离线 · 本机记录保留',error:'同步等待重试'};
    const account=session?.account;
    return `<section class="panel cloud-panel" aria-label="云存档">
      <div class="cloud-heading"><span class="cloud-emblem" aria-hidden="true">⇄</span><div><h2>${hosted?'账号同步':'自建云存档'}</h2><p class="muted">${hosted?'手机与电脑，接着同一段旅程。':'可选的个人 GitHub 私有库同步。'}</p></div><span class="cloud-dot ${phase==='connected'?'cloud-good':''}"></span></div>
      <h3 class="cloud-state">${manual?esc(manual):titles[phase]||titles.local}</h3>
      ${account?`<p class="cloud-account">${esc(account.login)}${hosted?' · 独立云档案':` · ${esc(account.repo)}`}${remembered?' · 此设备已信任':''}</p>`:''}
      ${detail?`<p class="cloud-notice" role="status">${esc(detail)}</p>`:''}
      ${!account&&installUrl?`<p class="cloud-footnote"><a href="${esc(installUrl)}" target="_blank" rel="noopener noreferrer">安装 GitHub App，仅选择存档库</a></p>`:''}
      ${phase==='connected'?`<p class="muted">上次同步 ${esc(lastSynced)} · 探索完成后自动保存到云端</p>`:''}
      ${manual?'<p class="cloud-footnote">当前使用本页手动连接。断开后可以改用 GitHub 登录。</p><button class="quiet" data-cloud="manual">管理手动连接</button>':''}
      ${!account&&!manual?`<button class="primary cloud-primary" data-cloud="login" ${busy?'disabled':''}>${busy?'正在连接…':origin?'使用 GitHub 登录':'配置个人同步'}</button><p class="cloud-footnote">${hosted?'电脑、手机使用同一个 GitHub 账号。首次在每台设备输入同一份存档口令，不需要创建仓库或填写令牌。':origin?'此服务仅支持管理员配置的账号与私有库。':'无需连接也能完整游玩；换设备可以先用加密备份。'}</p>`:''}
      ${account&&!key&&newArchive===null?`<button class="primary" data-cloud="probe" ${busy?'disabled':''}>${busy?'正在确认…':'重试读取云存档'}</button>`:''}
      ${account&&!key&&newArchive!==null?`<form id="cloud-unlock-form"><label>${newArchive?'设置存档口令':'存档口令'}<input name="password" type="password" required minlength="12" maxlength="200" autocomplete="off" placeholder="至少12字符，两台设备使用相同口令"></label>
        ${newArchive?'<label>再次输入口令<input name="confirmation" type="password" required minlength="12" maxlength="200" autocomplete="off"></label>':''}
        <label class="checkline"><input type="checkbox" name="consent" required>${hosted?'同意将本机学习档案加密合并到本站的独立云档案':'同意将本机学习档案加密合并到这个私有仓库'}</label>
        <label class="checkline"><input type="checkbox" name="remember">信任此设备，下次自动解锁与同步</label>
        <p class="cloud-footnote">只在自己的设备勾选。此浏览器可自动解密；存档口令不会发送给同步服务或 GitHub。</p>
        <button class="primary" type="submit" ${busy?'disabled':''}>${newArchive?'创建云存档':'解锁并继续'}</button></form>`:''}
      ${account?`<div class="cloud-actions">${key?`<button class="quiet" data-cloud="sync" ${busy?'disabled':''}>立即同步</button>`:''}<button class="quiet-link" data-cloud="logout">退出并忘记此设备</button></div>`:''}
      <details class="disclosure"><summary>连接与保存说明</summary><p>${hosted?'GitHub 只验证你的身份；学习档案先在本机加密，再交给本站的同步服务，按账号独立保存。':'GitHub App 安装时只选择自己的存档库。'}首次在每台设备输入同一个存档口令；勾选信任后，浏览器保存不可直接导出的解锁密钥和本应用登录凭证，登录最长保持30天。共享设备不要勾选。</p><p>本机学习记录未加密；同源脚本和取得设备访问权的人可能调用解锁密钥。忘记口令无法找回，请另存加密备份。退出不会删除本机或云端档案。</p><p>自动同步在应用打开时运行，关闭或锁屏后不承诺后台上传。服务故障时保留本机数据。${hosted?'本服务不提供密码重置，数据保留与删除由站点运营者管理。':''}</p><p>${hosted?`同步服务：${esc(origin)}`:`<a href="${docs}" target="_blank" rel="noopener noreferrer">一次性启用指南</a> · <button class="quiet-link" data-cloud="service">服务设置</button>${accountOrigin?' · <button class="quiet-link" data-cloud="hosted">返回本站账号同步</button>':''}`}</p></details>
    </section>`;
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-cloud]');if(!button||button.disabled)return;
    const action=button.dataset.cloud;
    if(action==='login')startLogin();
    if(action==='service')serviceDialog();
    if(action==='probe')probeArchive();
    if(action==='manual'){const advanced=byId('advanced-sync');advanced.open=true;advanced.querySelector('summary').focus();}
    if(action==='hosted'){
      if(session||client||manualConnection()||phase==='authorizing'){message('请先退出当前连接，再切换同步方式。',true);return;}
      hosted=true;origin=accountOrigin;version++;installUrl='';detail='';
      try{localStorage.setItem('wanxiang-cloud-mode','accounts');}catch{}
      refresh();
    }
    if(action==='sync')synchronize();
    if(action==='logout'){
      byId('cloud-forget-dialog').showModal();
    }
  });
  byId('cloud-forget-confirm').addEventListener('click',()=>{byId('cloud-forget-dialog').close();forget();});
  document.addEventListener('submit',async event=>{
    if(event.target.id!=='cloud-unlock-form')return;
    event.preventDefault();if(!session||key||newArchive===null||unlocking)return;
    const button=event.target.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;
    unlocking=true;
    const request=version;
    try{
      const form=new FormData(event.target),password=form.get('password');
      if(!form.get('consent'))throw new Error('请确认允许加密同步到上述仓库。');
      if(newArchive&&password!==form.get('confirmation'))throw new Error('两次口令不一致。');
      const material=await unlockKey(password);
      if(request!==version)return;
      event.target.reset();await connectKey(material,form.has('remember'));
    }catch(error){if(request===version)message(error.message,true);}finally{unlocking=false;button.disabled=false;}
  });
  byId('cloud-service-form').addEventListener('submit',event=>{
    event.preventDefault();
    try{
      if(session||client||remembered||phase==='authorizing'||manualConnection())throw new Error('请先完成或退出当前登录，再更换登录服务。');
      const selected=cloudOrigin(new FormData(event.target).get('origin').trim());
      if(selected===accountOrigin)throw new Error('本站账号服务不是私人仓库代理，请使用账号同步入口。');
      localStorage.setItem('wanxiang-cloud-origin',selected);localStorage.setItem('wanxiang-cloud-mode','personal');origin=selected;hosted=false;version++;installUrl='';byId('cloud-service-dialog').close();detail='登录服务已选择。';refresh();
    }catch(error){toast(error.message,true);}
  });
  window.addEventListener('storage',event=>{
    if(event.key!==controlKey)return;
    version++;stopSync();session=null;client=null;key=null;remembered=false;remember=false;phase='local';detail='此设备已在另一个页面退出。';status('本机存档');refresh();
  });
  window.addEventListener('offline',()=>{if(session&&key){phase='offline';refresh();}});
  window.addEventListener('online',async()=>{
    if(pendingRevocation){const pending=pendingRevocation;try{await cloudRequest(pending.origin,'logout',{},pending.credential);if(pending===pendingRevocation)pendingRevocation=null;}catch{}}
  });
  return {panel,init,synced,failed,hasSession:()=>Boolean(session),hosted:()=>hosted,showSettings:()=>!hosted&&Boolean(session||detail||savedOrigin()),
    syncing:target=>{if(target===client){phase='syncing';refresh();}},
    dirty:()=>{if(current()){phase=navigator.onLine?'pending':'offline';status(navigator.onLine?'本机已保存 · 等待同步':'离线 · 本机记录保留');refresh();}},
    stop:()=>{version++;client=null;key=null;phase=session?'locked':'local';},
  };
}
