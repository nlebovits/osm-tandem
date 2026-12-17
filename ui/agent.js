// Both the hosted page and the local page use exactly the same task and API.
// Provider logins stay on the runner. A pairing code lasts for this tab only.
const $=id=>document.getElementById(id);
const labels={codex:'Codex',claude:'Claude Code',gemini:'Gemini CLI'};
const models={},efforts={};
const loopback=url=>['localhost','127.0.0.1','[::1]'].includes(url.hostname);
let connected;

function endpoint(base,path){
  const u=new URL(base);
  if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&loopback(u)))
    throw Error('Use HTTPS or a local runner on 127.0.0.1.');
  u.pathname=u.pathname.replace(/\/$/,'')+'/api/'+path;
  return u.href;
}
async function request(base,path,token,signal,options={}){
  const {headers={},...rest}=options;
  if(token)headers['X-Tandem-Run']=token;
  const response=await fetch(endpoint(base,path),{
    credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
    signal,headers,...rest
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.error||'No Tandem runner at this address. Check the URL and pairing code.');
  return result;
}
export async function connectRunner(base,token,signal){
  const result=await request(base,'agent',token,signal);
  if(!Array.isArray(result.agents)||!(token||result.token))throw Error('Check the runner address.');
  return {base,token:token||result.token,agents:result.agents.filter(k=>Object.hasOwn(labels,k))};
}
export function runTask(runner,bytes,agent,model,effort,signal){
  if(!runner.agents.includes(agent))throw Error('Choose an installed agent.');
  const headers={'Content-Type':'application/zip','X-Tandem-Agent':agent};
  if(model)headers['X-Tandem-Model']=model;
  if(effort)headers['X-Tandem-Effort']=effort;
  return request(runner.base,'run',runner.token,signal,{method:'POST',headers,body:bytes});
}
const localPage=loopback(location);
const own=()=>new URL('../',location.href).href;
const friendly=e=>e.name==='TypeError'?'Cannot reach the runner. Check its address and whether this site can connect.':e.message;

export async function agentDialog({run,modal,el,photo,raster,esri,task,receive}){
  modal(run?'Run agent':'Connect agent');
  const dialog=$('dialog');
  const box=el('div','');
  const session=new AbortController();
  const active=()=>dialog.open&&box.isConnected&&!session.signal.aborted;
  dialog.addEventListener('close',()=>session.abort(),{once:true});
  const note=(text,extra='')=>{const e=el('p',text,box);e.className='notice '+extra;return e};
  const action=(text,fn,style='primary')=>{
    const button=el('button',text,box);button.className=style+' wide';button.onclick=fn;return button;
  };
  const field=(title,id,kind='input')=>{
    const row=el('div','',box);row.className='fieldset';
    const label=el('label',title,row),control=el(kind,'',row);
    label.htmlFor=control.id=id;control.autocomplete='off';control.spellcheck=false;return control;
  };
  function setup(){
    box.replaceChildren();
    $('modalTitle').textContent='Connect agent';
    note('Tandem runs the same mapping skill with Codex, Claude Code or Gemini CLI. Connect once per session, then start jobs and review drafts here.');
    const details=el('details','',box);details.open=true;
    el('summary','Start a runner on your computer',details);
    el('p','Sign in to your preferred agent. From the Tandem repository with Python dependencies installed, run',details);
    const cmd=el('pre',localPage?'python scripts/serve.py':'python scripts/serve.py --origin '+location.origin,details);
    cmd.id='setupCommand';
    const a=el('a','Installation instructions ↗',details);
    a.href='https://github.com/nlebovits/osm-tandem#run-tandem';a.target='_blank';a.rel='noopener';
    const url=field('Runner URL','runnerURL');url.value=localPage?own():'http://127.0.0.1:8000';
    const code=field('Pairing code','runnerCode');code.type='password';
    code.placeholder='From the runner, never a model API key';
    note('For a team runner, use its HTTPS address and code. No code is needed on the runner’s own local page.');
    const error=note('','error');
    const go=action('Connect',async()=>{
      try{
        const base=url.value.trim(),token=code.value.trim();
        const target=new URL(endpoint(base,'agent'));
        if(target.origin!==location.origin&&!token)throw Error('Paste the pairing code printed by your runner.');
        if(!loopback(target)&&!confirm('Connect to '+target.origin+' with this pairing code?'))return;
        go.disabled=true;error.textContent='Checking connection…';
        const found=await connectRunner(base,token,AbortSignal.any([session.signal,AbortSignal.timeout(10000)]));
        if(!active())return;
        connected=found;code.value='';configure();
      }catch(e){go.disabled=false;error.textContent=friendly(e)}
    });
    if(run)action('Export task instead',()=>{dialog.close();$('manual').open=true;$('manual').scrollIntoView({block:'nearest'})},'secondary');
  }
  function configure(){
    box.replaceChildren();
    $('modalTitle').textContent=run?'Run agent':'Agent settings';
    const runner=connected;
    const origin=new URL(runner.base).origin;
    note('Connected to '+origin);
    if(!runner.agents.length){
      note('No agent found. Install and sign in to Codex, Claude Code or Gemini CLI on the runner, then reconnect.','error');
      action('Reconnect',()=>{connected=null;setup()});return;
    }
    const agent=field('Agent','agentChoice','select');
    for(const k of runner.agents)agent.add(new Option(labels[k],k));
    if(runner.agents.includes($('provider').value))agent.value=$('provider').value;
    const model=field('Model ID · optional','model');
    model.placeholder='Use the agent’s configured model';
    const effort=field('Reasoning effort','effort','select');
    for(const [k,v] of [['','Agent default'],['xhigh','Extra high'],['high','High'],['medium','Medium'],['low','Low']])
      effort.add(new Option(v,k));
    agent.onchange=()=>{
      const k=agent.value;
      $('provider').value=k;model.value=models[k]||'';
      effort.parentElement.hidden=k==='gemini';effort.value=efforts[k]||'';
    };
    agent.onchange();
    model.oninput=()=>{models[agent.value]=model.value.trim()};
    effort.onchange=()=>{efforts[agent.value]=effort.value};
    note('Most experiments used frontier agents, usually Astra 6.3 at extra-high effort. Try other settings on a familiar block. Results vary by model, effort and imagery.');
    if(run){
      const what=raster?.file?'the entire selected GeoTIFF':photo?'the sample photo':raster?'selected imagery links':esri?'the visible Esri crop, if loaded':'a request to find imagery';
      note('This sends the boundary, notes, attachments and '+what+' to the runner. Your agent may use account credits. History and NDVI are used when available.');
      const error=note('','error');
      action('Start mapping',async()=>{
        const id=agent.value,name=model.value.trim(),level=effort.value;
        if(name&&!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/.test(name)){
          error.textContent='Enter a model ID supported by this agent.';return;
        }
        box.replaceChildren();
        const status=note('Preparing your task…');
        el('progress','',box);
        action('Cancel run',()=>dialog.close(),'secondary');
        try{
          const bytes=await task();
          if(!active())return;
          status.textContent=labels[id]+' is mapping the area. Keep this tab open. You can follow the work in the runner terminal.';
          const result=await runTask(runner,bytes,id,name,level,session.signal);
          if(active())receive(result);
        }catch(e){
          if(!active())return;
          box.replaceChildren();note(friendly(e),'error');action('Back to settings',configure);
        }
      });
    }else action('Done',()=>dialog.close());
    action('Disconnect',()=>{connected=null;setup()},'secondary');
  }
  if(!connected&&localPage){
    note('Checking local runner…');
    try{connected=await connectRunner(own(),'',AbortSignal.timeout(1500))}catch{ /* Static preview */ }
  }
  if(active())connected?configure():setup();
}
