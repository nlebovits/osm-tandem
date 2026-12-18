import { appendOutput,resetOutput } from './output.js';
import { serverError, t } from './i18n.js';
// The browser and the CLI share one local Tandem server.
const $=id=>document.getElementById(id);
const labels={codex:'Codex',claude:'Claude Code',gemini:'Gemini CLI'};
const models={},efforts={};
const launchPrompt='Start OSM Tandem on my computer from https://github.com/nlebovits/osm-tandem. Follow “Open Tandem locally” in SKILL.md, keep the server running and give me the local link. I’ll choose the area in my browser.';
let local,selected;

async function request(path,options,update){
  const response=await fetch('../api/'+path,{
    mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',...options
  });
  if(update)return readRun(response,update);
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.error?serverError(result.error):t('Open the link printed by the Tandem server.'));
  return result;
}

export async function detectAgent(){
  if(location.hostname==='127.0.0.1'){
    try{
      const data=await request('agent',{signal:AbortSignal.timeout(2500)});
      if(!data.token||!Array.isArray(data.agents))throw Error(t('Missing local server.'));
      local={token:data.token,agents:data.agents.filter(k=>Object.hasOwn(labels,k))};
      if(!local.agents.includes(selected))selected=local.agents[0];
    }catch{local=null}
  }
  renderAgentLabels();
  return !!local;
}

export function renderAgentLabels(){
  $('run').hidden=$('agentNote').hidden=!local;
  $('setup').textContent=local?t('Agent settings'):t('Run locally');
  $('buildTask').className=local?'secondary wide':'primary wide';
  $('run').textContent=selected?t('Run {agent}…',{agent:labels[selected]}):t('Find an agent');
  $('areaIntro').textContent=local
    ?t('Find a neighborhood, then draw or import a boundary for your agent.')
    :t('Run Tandem locally to map with an agent. Here you can review drafts or prepare a task ZIP.');
}

export function runTask(bytes,agent,model,effort,signal,update){
  if(!local?.agents.includes(agent))throw Error(t('Choose an installed agent.'));
  const headers={'Content-Type':'application/zip','X-Tandem-Agent':agent,'X-Tandem-Run':local.token};
  if(model)headers['X-Tandem-Model']=model;
  if(effort)headers['X-Tandem-Effort']=effort;
  headers.Accept='application/x-ndjson';
  return request('run',{method:'POST',headers,body:bytes,signal},update);
}

export function agentDialog({run,modal,el,photo,raster,esri,task,start}){
  modal(local?(run?t('Run agent'):t('Agent settings')):t('Run Tandem locally'));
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
  if(!local){
    el('p',t('Paste this into Claude Code, Codex or Gemini CLI on your computer. Open the link it returns to draw your boundary and run the agent.'),box);
    const prompt=el('p',t(launchPrompt),box);prompt.id='setupCommand';
    const copy=action(t('Copy startup prompt'),async()=>{
      try{
        await navigator.clipboard.writeText(t(launchPrompt));
        copy.textContent=t('Prompt copied');
      }catch{
        const range=document.createRange(),selection=window.getSelection();
        range.selectNodeContents(prompt);selection.removeAllRanges();selection.addRange(range);
        copy.textContent=t('Copy the selected prompt');
      }
    });
    if(!$('prepare').hidden)note(t('This tab stays separate. Download your task ZIP to keep the current selection.'));
    return;
  }
  function configure(){
    box.replaceChildren();
    $('modalTitle').textContent=run?t('Run agent'):t('Agent settings');
    if(!local.agents.length){
      note(t('No CLI found. Install and sign in to Claude Code, Codex or Gemini CLI on this computer, then restart Tandem or check again.'));
      action(t('Check again'),async()=>{
        await detectAgent();
        if(!active())return;
        if(local)configure();
        else{box.replaceChildren();note(t('Restart the local server and open the link it prints.'),'error')}
      });
      return;
    }
    const agent=field(t('Agent'),'agentChoice','select');
    for(const k of local.agents)agent.add(new Option(labels[k],k));
    agent.value=selected;
    const model=field(t('Model ID · optional'),'model');
    model.placeholder=t('Use the agent’s configured model');
    const effort=field(t('Reasoning effort'),'effort','select');
    for(const [k,v] of [['',t('Agent default')],['xhigh',t('Extra high')],['high',t('High')],['medium',t('Medium')],['low',t('Low')]])
      effort.add(new Option(v,k));
    agent.onchange=()=>{
      const k=agent.value;
      selected=k;model.value=models[k]||'';
      $('run').textContent=t('Run {agent}…',{agent:labels[k]});
      effort.parentElement.hidden=k==='gemini';effort.value=efforts[k]||'';
    };
    agent.onchange();
    model.oninput=()=>{models[agent.value]=model.value.trim()};
    effort.onchange=()=>{efforts[agent.value]=effort.value};
    note(t('Most experiments used frontier agents, usually Astra 6.3 at extra-high effort. Try other settings on a familiar block. Results vary by model, effort and imagery.'));
    if(run){
      const what=raster?.file?t('the entire selected GeoTIFF'):photo?t('the sample photo'):raster?t('selected imagery links'):esri?t('a georeferenced crop of the visible Esri image'):t('a request to find imagery');
      note(t('Your agent receives the boundary, notes, attachments and {imagery}. It will use historical imagery and NDVI when available. This run may use account credits.',{imagery:what}));
      const error=note('','error');
      action(t('Start mapping'),async()=>{
        const id=agent.value,name=model.value.trim(),level=effort.value;
        if(name&&!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/.test(name)){
          error.textContent=t('Enter a model ID supported by this agent.');return;
        }
        box.replaceChildren();
        note(esri?t('Checking imagery coverage before starting the agent…'):t('Preparing your task…'));
        el('progress','',box);
        action(t('Cancel run'),()=>dialog.close(),'secondary');
        try{
          const bytes=await task();
          if(!active())return;
          dialog.close();
          start({bytes,id,name,level});
        }catch(e){
          if(!active())return;
          box.replaceChildren();note(e.name==='TypeError'?t('Check that Tandem is still running on this computer.'):e.message,'error');action(t('Back to settings'),configure);action(t('Return to map'),()=>dialog.close(),'secondary');
        }
      });
    }else action(t('Done'),()=>dialog.close());
  }
  configure();
}

// Events share a single response. Only the final result enters the editor.
export async function readRun(response,update){
  if(!response.ok||!response.headers.get('content-type')?.includes('application/x-ndjson')){
    const value=await response.json().catch(()=>null);
    if(!response.ok||!value)throw Error(serverError(value?.error||'Check that Tandem is still running on this computer.'));
    return value;
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='';
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split('\n');
      buffer=lines.pop();
      for(const line of lines){
        if(!line)continue;
        const event=JSON.parse(line);
        if(event.type==='result')return event.draft;
        if(event.type==='error')throw Error(serverError(event.error));
        update(event);
      }
    }
    throw Error(t('The connection ended before the draft arrived. Check the server terminal.'));
  }finally{await reader.cancel().catch(()=>{})}
}

const stages={
  crop:'Map crop georeferenced',ready:'Task files checked',started:'Agent started',
  wayback:'Looking for earlier captures',ndvi:'Checking Sentinel-2 vegetation data',
  search:'Checking imagery and dates',align:'Aligning imagery',trace:'Tracing roofs',
  history:'Checking earlier captures',review:'Reviewing outlines',assemble:'Assembling the draft'
};
const duration=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');

export async function watchRun({bytes,id,name,level},map){
  const controller=new AbortController(),start=Date.now(),tiles=new Map();
  let last=start,total=0;
  const locked=['examples','newTask','open','language','layers','setup','save','export'];
  for(const key of locked)$(key).inert=true;
  resetOutput();
  $('live').hidden=false;
  $('learn').hidden=$('prepare').hidden=true;
  $('phase').textContent=labels[id]+' · '+t('Live');
  $('clock').textContent='0:00';
  $('activity').replaceChildren();
  $('tileCount').textContent='';
  $('outlineCount').textContent='0';
  $('lastUpdate').textContent=t('Connecting to the local server…');
  $('project').scrollTop=0;
  $('stopRun').onclick=()=>{controller.abort();$('stopRun').disabled=true};
  function record(label){
    const row=document.createElement('li'),time=document.createElement('span');
    time.textContent=duration(Date.now()-start);
    row.append(time,label);
    $('activity').prepend(row);
    if($('activity').children.length>80)$('activity').lastChild.remove();
  }
  function tick(){
    const now=Date.now();
    $('clock').textContent=duration(now-start);
    $('lastUpdate').textContent=now-last>=45000
      ?t('No new output for {time}.',{time:duration(now-last)})
      :t('Last activity {time} ago',{time:duration(now-last)});
  }
  function update(event){
    if(event.type==='heartbeat')return;
    if(event.type==='output')appendOutput(event,duration(Date.now()-start),labels[id]);
    if(event.type==='phase'&&Object.hasOwn(stages,event.phase))record(t(stages[event.phase]));
    if(event.type==='grid'){
      tiles.clear();total=event.total;
      record(t('Tiles {total} · Earlier dates {history} · NDVI {ndvi}',{...event,ndvi:event.ndvi?t('included'):t('unavailable')}));
    }
    if(event.type==='tile'){
      tiles.set(event.tile,event);
      record(t(event.pass==='first'?'{tile} · Saved {n}':'{tile} · Revised {n}',{tile:event.tile,n:event.rings.length}));
    }
    if(event.type==='grid'||event.type==='tile'){
      map.preview=Array.from(tiles.values()).flatMap(tile=>tile.rings.map(ring=>({
        geometry:{type:'Polygon',coordinates:[ring]},properties:{uncertain:true}
      })));
      $('outlineCount').textContent=String(map.preview.length);
      $('tileCount').textContent=t('Tiles with results · {count} / {total}',{count:tiles.size,total});
      map.draw();
    }
    last=Date.now();tick();
  }
  const timer=setInterval(tick,1000);
  try{
    const result=await runTask(bytes,id,name,level,controller.signal,update);
    controller.signal.throwIfAborted();
    if(!result.blocked){
      const evidence=result.evidence??={};
      evidence.activity=Array.from($('activity').children,row=>row.firstChild.textContent+' · '+row.lastChild.textContent).reverse();
    }
    if(result.blocked)update({type:'output',kind:'error',text:result.reason});
    return result;
  }catch(error){
    update({type:'output',kind:'error',text:error.name==='AbortError'?t('Run cancelled. Your boundary is still open.'):error.message});
    throw error;
  }finally{
    $('lastOutput').hidden=!$('transcript').childElementCount;
    controller.abort();clearInterval(timer);
    $('stopRun').onclick=null;$('stopRun').disabled=false;
    for(const key of locked)$(key).inert=false;
    $('live').hidden=true;
    $('learn').hidden=$('prepare').hidden=false;
    $('phase').textContent=t('Agent task');
    map.preview=null;
    map.draw();
  }
}
