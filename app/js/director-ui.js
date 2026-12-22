import { TASKS, CAREERS } from './catalog.js';
import { ruleDraft, draftTask, fullBrief, parseQuest, askDirector, directorPrompt, endpointUrl } from './director.js';

export function setupDirector({createTask,manual,toast,confirm,refresh}) {
  const element=id=>document.getElementById(id);
  const dialog=element('director-dialog'),settings=element('director-settings');
  const idea=element('director-idea'),preview=element('director-preview'),accept=element('director-accept');
  const local=element('director-rule'),ai=element('director-ai'),input=element('director-import');
  const connect=element('director-connect-form');
  let draft=null,connection=null,active=null,template=null,resumeComposer=true;

  function controls(){
    local.className=connection?'quiet':'primary';
    local.textContent=connection?'本地生成':'生成委托';
    ai.className=connection?'primary':'quiet';
    ai.textContent=active?'取消生成':connection?'请 AI 出题':'连接 AI';
    local.parentElement.prepend(connection?ai:local);
    element('director-mode').textContent=connection?`AI 服务 · ${new URL(connection.endpoint).host}`:'本地规则 · 离线可用';
  }
  function invalidate(){
    active?.abort();active=null;draft=null;preview.hidden=true;controls();
  }
  function display(value,credit){
    draft=draftTask(value);
    const type=TASKS[draft.kind];
    element('director-credit').textContent=credit;
    element('director-draft-title').textContent=draft.title;
    const reward=draft.kind==='project'?`首步 +24 XP · 全卷 ${type.xp} XP`:`+${type.xp} XP`;
    element('director-draft-tags').textContent=`${type.name} · ${reward} · ${CAREERS.find(career=>career.id===draft.career).name}`;
    element('director-goal').textContent=draft.prompt;
    element('director-draft-steps').replaceChildren(...draft.steps.map(step=>{
      const item=document.createElement('li');item.textContent=step;return item;
    }));
    element('director-draft-deliverable').textContent=`交付：${draft.deliverable}`;
    element('director-chat').open=false;
    preview.hidden=false;
    element('director-draft-title').focus({preventScroll:true});
    preview.scrollIntoView({block:'nearest'});
  }
  function open(preset){
    invalidate();template=preset;idea.value=preset?.title||'';input.value='';
    element('director-chat').open=false;
    dialog.showModal();dialog.scrollTop=0;idea.focus();idea.select();
    if(preset)display(preset.steps?preset:ruleDraft(idea.value,preset),'档案馆委托');
  }
  function importQuest(raw){
    invalidate();template=null;
    try{display(parseQuest(raw),'外部委托');}
    catch(error){toast(error.message,true);}
  }
  function showSettings({compose=true}={}){
    resumeComposer=compose;
    connect.reset();
    connect.elements.endpoint.value=connection?.endpoint||(['127.0.0.1','localhost'].includes(location.hostname)?`${location.origin}/api/director`:'');
    element('director-disconnect').hidden=!connection;
    settings.showModal();
  }
  element('director-form').addEventListener('submit',event=>{
    event.preventDefault();invalidate();
    try{display(ruleDraft(idea.value,template),'本地委托');}catch(error){toast(error.message,true);}
  });
  idea.addEventListener('input',()=>{template=null;invalidate();});
  input.addEventListener('input',invalidate);
  dialog.addEventListener('close',()=>{if(!dialog.open)invalidate();});
  settings.addEventListener('close',()=>{connect.elements.token.value='';});
  ai.addEventListener('click',()=>{
    if(active){invalidate();return;}
    if(!connection){showSettings();return;}
    const topic=idea.value.trim();
    if(!topic){idea.focus();toast('先写下想探索的主题。');return;}
    const selected=connection;
    confirm(`将以下主题发给 ${new URL(selected.endpoint).host}，模型调用可能计费：\n\n${topic}`,async()=>{
      if(!dialog.open||topic!==idea.value.trim()||selected!==connection)return;
      invalidate();
      const request=new AbortController();active=request;controls();
      const timer=setTimeout(()=>request.abort(),45000);
      try{
        const result=await askDirector(topic,{...selected,signal:request.signal});
        if(active===request&&dialog.open)display(result,'AI 委托');
      }catch(error){
        if(active===request)toast(request.signal.aborted?'生成超时，稍后重试。':error instanceof TypeError?'无法连接 AI 服务，请检查地址和网络。':error.message,true);
      }finally{
        clearTimeout(timer);
        if(active===request){active=null;controls();}
      }
    });
  });
  accept.addEventListener('click',async()=>{
    if(!draft||accept.disabled)return;
    accept.disabled=true;
    const current=draft;
    try{
      await createTask(current);
      if(current===draft)dialog.close();
      toast(`已接取「${current.title}」`);
    }catch(error){toast(error.message,true);}finally{accept.disabled=false;}
  });
  element('director-adjust').addEventListener('click',()=>{
    if(!draft)return;
    dialog.close();manual({...draft,prompt:fullBrief(draft)});
  });
  element('director-manual').addEventListener('click',()=>{
    dialog.close();manual(idea.value?{title:idea.value.slice(0,160),kind:'glimpse',career:'intel'}:null);
  });
  element('director-copy').addEventListener('click',async()=>{
    const topic=idea.value.trim();
    if(!topic){idea.focus();toast('先写下想探索的主题。');return;}
    try{await navigator.clipboard.writeText(directorPrompt(topic));toast('已复制，发给聊天助手即可。');}
    catch{input.value=directorPrompt(topic);input.focus();input.select();toast('请手动复制选中的请求。');}
  });
  element('director-import-button').addEventListener('click',()=>importQuest(input.value));
  connect.addEventListener('submit',event=>{
    event.preventDefault();
    try{
      const endpoint=endpointUrl(connect.elements.endpoint.value.trim());
      const token=connect.elements.token.value.trim();
      if(/^(sk-|github_pat_|gh[pousr]_)/i.test(token))throw new Error('这里只能填写桥接口令。');
      if(token&&!/^[\x21-\x7e]{16,256}$/.test(token))throw new Error('桥接口令需为 16–256 位可见英文字符。');
      connection={endpoint,token};connect.elements.token.value='';invalidate();settings.close();refresh();document.dispatchEvent(new Event('director-connection-changed'));toast('已设置服务，首次出题时验证连接。');
      if(!dialog.open&&resumeComposer)open();
    }catch(error){toast(error.message,true);}
  });
  element('director-disconnect').addEventListener('click',()=>{
    connection=null;invalidate();settings.close();refresh();document.dispatchEvent(new Event('director-connection-changed'));toast('AI 服务已断开。');
  });
  return {open,settings:showSettings,connected:()=>Boolean(connection),connection:()=>connection?{...connection}:null,receive:raw=>{open();importQuest(raw);}};
}
