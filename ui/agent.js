// Both the hosted page and the local page use exactly the same task and API.
// Provider logins stay on the computer running the CLI.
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

// The copied prompt contains only a fingerprint. Probe the one assigned
// loopback port and verify the fingerprint before sending the tab secret.
export async function invitation(){
  const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const token=hex(crypto.getRandomValues(new Uint8Array(32)));
  const hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))));
  const port=49152+crypto.getRandomValues(new Uint16Array(1))[0]%16384;
  const base='http://127.0.0.1:'+port;
  const prompt=[
    'Connect this CLI to my open OSM Tandem tab. Clone https://github.com/nlebovits/osm-tandem.git into a fresh temp directory outside my project.',
    'Inspect scripts/serve.py and install requirements.txt in a Python 3.11+ venv there.',
    'Use that venv to start the following command in the background. Append --prefer claude, --prefer codex or --prefer gemini to match this CLI.',
    'Confirm startup and tell me how to stop it. Leave mapping to me.',
    '`python scripts/serve.py --origin '+location.origin+' --port '+port+' --pair-hash '+hash+'`'
  ].join(' ');
  return {base,token,hash,prompt};
}
export async function pairRunner(link,signal){
  const info=await request(link.base,'pair','',signal);
  if(info.pairHash!==link.hash)throw Error('This connection belongs to another tab.');
  return connectRunner(link.base,link.token,signal);
}

let pending,heartbeat;
function setConnection(runner){
  clearInterval(heartbeat);
  pending=null;
  connected=runner;
  if(runner)runner.agent=runner.agents[0];
  const label=labels[runner?.agent];
  $('setup').textContent=label?label+' connected':'Connect agent';
  $('run').textContent=label?'Run '+label+'…':'Run agent…';
  if(runner?.auto){
    // Keep this session alive while the page is open. An idle helper exits.
    let misses=0;
    heartbeat=setInterval(async()=>{
      try{
        await connectRunner(runner.base,runner.token,AbortSignal.timeout(6000));
        misses=0;
      }catch{
        if(++misses>=2&&connected===runner)setConnection(null);
      }
    },90000);
  }
}
async function waitForAgent(link,message){
  $('setup').textContent='Connecting…';
  const end=Date.now()+10*60*1000;
  while(pending===link&&Date.now()<end){
    let runner;
    try{runner=await pairRunner(link,AbortSignal.timeout(5000))}catch{ /* The CLI may still be installing. */ }
    if(pending!==link)return;
    if(runner){
      setConnection({...runner,auto:true});
      message(runner.agents.length?labels[runner.agents[0]]+' connected.':'No coding agent found.');
      return connected;
    }
    await new Promise(resolve=>setTimeout(resolve,3000));
  }
  if(pending===link){
    $('setup').textContent='Connect agent';
    link.waiting=null;
  }
}

export async function agentDialog({run,modal,el,message,photo,raster,esri,task,receive}){
  modal(run?'Run agent':'Connect agent');
  const dialog=$('dialog');
  const box=el('div','');
  const session=new AbortController();
  const active=()=>dialog.open&&box.isConnected&&!session.signal.aborted;
  dialog.addEventListener('close',()=>session.abort(),{once:true});
  const note=(text,extra='')=>{const e=el('p',text,box);e.className='notice '+extra;return e};
  const action=(text,fn,style='primary',host=box)=>{
    const button=el('button',text,host);button.className=style+' wide';button.onclick=fn;return button;
  };
  const field=(title,id,kind='input',host=box)=>{
    const row=el('div','',host);row.className='fieldset';
    const label=el('label',title,row),control=el(kind,'',row);
    label.htmlFor=control.id=id;control.autocomplete='off';control.spellcheck=false;return control;
  };
  async function setup(){
    box.replaceChildren();
    $('modalTitle').textContent='Connect agent';
    if(window.isSecureContext&&crypto.subtle&&(location.protocol==='https:'||localPage)){
      const link=pending||await invitation();
      if(!active())return;
      pending=link;
      const intro=el('p','Paste one prompt into Claude Code, Codex or Gemini CLI on this computer. Your agent will set up Tandem and connect to this tab.',box);
      const copy=action('Copy prompt',async()=>{
        try{
          await navigator.clipboard.writeText(link.prompt);
          copy.textContent='Copy again';
          intro.textContent='Prompt copied. Paste it into your agent and press Enter. Keep this tab open while it connects.';
        }catch{
          view.open=true;
          const range=document.createRange(),selection=window.getSelection();
          range.selectNodeContents(cmd);selection.removeAllRanges();selection.addRange(range);
          intro.textContent='Copy the selected prompt, then paste it into your agent and press Enter.';
        }
        listen();
      });
      const status=note('You’ll confirm before any mapping starts.');
      status.role='status';
      const view=el('details','',box);view.className='connectionInfo';
      el('summary','View prompt',view);
      const cmd=el('pre',link.prompt,view);cmd.id='setupCommand';
      cmd.oncopy=()=>listen();
      let listening=false;
      function listen(){
        if(listening||pending!==link)return;
        listening=true;
        status.textContent='Waiting for your agent… Allow local network access if your browser asks.';
        link.waiting??=waitForAgent(link,message);
        link.waiting.then(found=>{
          if(!active()||!copy.isConnected)return;
          if(found&&found===connected){
            if(run||!found.agents.length)configure();
            else dialog.close();
          }else if(pending===link){
            listening=false;
            status.textContent='Still waiting. Check your agent and allow local access, then try again.';
            copy.textContent='Try again';
          }
        });
      }
      if(link.waiting){
        intro.textContent='Paste the prompt into Claude Code, Codex or Gemini CLI on this computer. You can close this dialog while your agent connects.';
        copy.textContent='Copy again';
        listen();
      }
    }else note('Open Tandem over HTTPS or on localhost to copy a connection prompt.');
    const manual=el('details','',box);manual.className='connectionInfo';
    el('summary','Manual connection',manual);
    el('p','If you already have a Tandem server, enter its address and pairing code.',manual);
    const url=field('Server URL','runnerURL','input',manual);url.value=localPage?own():'http://127.0.0.1:8000';
    const code=field('Pairing code','runnerCode','input',manual);code.type='password';
    code.placeholder='Never enter an API key';
    const error=el('p','',manual);error.className='notice error';
    const go=action('Connect',async()=>{
      try{
        const base=url.value.trim(),token=code.value.trim();
        const target=new URL(endpoint(base,'agent'));
        if(target.origin!==location.origin&&!token)throw Error('Paste the pairing code printed by your server.');
        if(!loopback(target)&&!confirm('Connect to '+target.origin+' with this pairing code?'))return;
        go.disabled=true;error.textContent='Checking connection…';
        const found=await connectRunner(base,token,AbortSignal.any([session.signal,AbortSignal.timeout(10000)]));
        if(!active()||!go.isConnected)return;
        setConnection(found);code.value='';configure();
      }catch(e){go.disabled=false;error.textContent=friendly(e)}
    },'secondary',manual);
    const help=el('a','Connection help ↗',manual);
    help.href='https://github.com/nlebovits/osm-tandem#run-tandem';help.target='_blank';help.rel='noopener';
  }
  function configure(){
    box.replaceChildren();
    $('modalTitle').textContent=run?'Run agent':'Agent settings';
    const runner=connected;
    if(!runner.auto)note('Connected to '+new URL(runner.base).origin);
    if(!runner.agents.length){
      note('Install and sign in to Claude Code, Codex or Gemini CLI, then reconnect.','error');
      action('Reconnect',()=>{setConnection(null);setup()});return;
    }
    const agent=field('Agent','agentChoice','select');
    for(const k of runner.agents)agent.add(new Option(labels[k],k));
    agent.value=runner.agent;
    const model=field('Model ID · optional','model');
    model.placeholder='Use the agent’s configured model';
    const effort=field('Reasoning effort','effort','select');
    for(const [k,v] of [['','Agent default'],['xhigh','Extra high'],['high','High'],['medium','Medium'],['low','Low']])
      effort.add(new Option(v,k));
    agent.onchange=()=>{
      const k=agent.value;
      runner.agent=k;model.value=models[k]||'';
      $('setup').textContent=labels[k]+' connected';
      $('run').textContent='Run '+labels[k]+'…';
      effort.parentElement.hidden=k==='gemini';effort.value=efforts[k]||'';
    };
    agent.onchange();
    model.oninput=()=>{models[agent.value]=model.value.trim()};
    effort.onchange=()=>{efforts[agent.value]=effort.value};
    note('Most experiments used frontier agents, usually Astra 6.3 at extra-high effort. Try other settings on a familiar block. Results vary by model, effort and imagery.');
    if(run){
      const what=raster?.file?'the entire selected GeoTIFF':photo?'the sample photo':raster?'selected imagery links':esri?'the visible Esri crop, if loaded':'a request to find imagery';
      note('This sends the boundary, notes, attachments and '+what+' to your agent. This may use account credits. History and NDVI are used when available.');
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
          status.textContent=labels[id]+' is mapping the area. Keep this tab open.';
          const result=await runTask(runner,bytes,id,name,level,session.signal);
          if(active())receive(result);
        }catch(e){
          if(!active())return;
          box.replaceChildren();note(friendly(e),'error');action('Back to settings',configure);
        }
      });
    }else action('Done',()=>dialog.close());
    action('Disconnect',()=>{setConnection(null);setup()},'secondary');
  }
  if(!connected&&!pending&&localPage){
    try{
      const local=await connectRunner(own(),'',AbortSignal.timeout(1500));
      if(active())setConnection(local);
    }catch{ /* Static preview */ }
  }
  if(active())connected?configure():setup();
}
