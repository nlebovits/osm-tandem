// The browser and the CLI share one local Tandem server.
const $=id=>document.getElementById(id);
const labels={codex:'Codex',claude:'Claude Code',gemini:'Gemini CLI'};
const models={},efforts={};
const launchPrompt='Start OSM Tandem on my computer from https://github.com/nlebovits/osm-tandem. Follow “Open Tandem locally” in SKILL.md, keep the server running and give me the local link. I’ll choose the area in my browser.';
let local,selected;

async function request(path,options){
  const response=await fetch('../api/'+path,{
    mode:'same-origin',credentials:'omit',cache:'no-store',redirect:'error',...options
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.error||'Open the link printed by the Tandem server.');
  return result;
}

export async function detectAgent(){
  if(location.hostname==='127.0.0.1'){
    try{
      const data=await request('agent',{signal:AbortSignal.timeout(2500)});
      if(!data.token||!Array.isArray(data.agents))throw Error('Missing local server.');
      local={token:data.token,agents:data.agents.filter(k=>Object.hasOwn(labels,k))};
      if(!local.agents.includes(selected))selected=local.agents[0];
    }catch{local=null}
  }
  $('run').hidden=$('agentNote').hidden=!local;
  $('setup').textContent=local?'Agent settings':'Run locally';
  $('buildTask').className=local?'secondary wide':'primary wide';
  $('run').textContent=selected?'Run '+labels[selected]+'…':'Find an agent';
  $('areaIntro').textContent=local
    ?'Find a neighborhood, then draw or import a boundary for your agent.'
    :'Run Tandem locally to map with an agent. Here you can review drafts or prepare a task ZIP.';
  return !!local;
}

export function runTask(bytes,agent,model,effort,signal){
  if(!local?.agents.includes(agent))throw Error('Choose an installed agent.');
  const headers={'Content-Type':'application/zip','X-Tandem-Agent':agent,'X-Tandem-Run':local.token};
  if(model)headers['X-Tandem-Model']=model;
  if(effort)headers['X-Tandem-Effort']=effort;
  return request('run',{method:'POST',headers,body:bytes,signal});
}

export function agentDialog({run,modal,el,photo,raster,esri,task,receive}){
  modal(local?(run?'Run agent':'Agent settings'):'Run Tandem locally');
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
    el('p','Paste this into Claude Code, Codex or Gemini CLI on your computer. Open the link it returns to draw your boundary and run the agent.',box);
    const prompt=el('p',launchPrompt,box);prompt.id='setupCommand';
    const copy=action('Copy startup prompt',async()=>{
      try{
        await navigator.clipboard.writeText(launchPrompt);
        copy.textContent='Prompt copied';
      }catch{
        const range=document.createRange(),selection=window.getSelection();
        range.selectNodeContents(prompt);selection.removeAllRanges();selection.addRange(range);
        copy.textContent='Copy the selected prompt';
      }
    });
    if(!$('prepare').hidden)note('This tab stays separate. Download your task ZIP to keep the current selection.');
    return;
  }
  function configure(){
    box.replaceChildren();
    $('modalTitle').textContent=run?'Run agent':'Agent settings';
    if(!local.agents.length){
      note('No CLI found. Install and sign in to Claude Code, Codex or Gemini CLI on this computer, then restart Tandem or check again.');
      action('Check again',async()=>{
        await detectAgent();
        if(!active())return;
        if(local)configure();
        else{box.replaceChildren();note('Restart the local server and open the link it prints.','error')}
      });
      return;
    }
    const agent=field('Agent','agentChoice','select');
    for(const k of local.agents)agent.add(new Option(labels[k],k));
    agent.value=selected;
    const model=field('Model ID · optional','model');
    model.placeholder='Use the agent’s configured model';
    const effort=field('Reasoning effort','effort','select');
    for(const [k,v] of [['','Agent default'],['xhigh','Extra high'],['high','High'],['medium','Medium'],['low','Low']])
      effort.add(new Option(v,k));
    agent.onchange=()=>{
      const k=agent.value;
      selected=k;model.value=models[k]||'';
      $('run').textContent='Run '+labels[k]+'…';
      effort.parentElement.hidden=k==='gemini';effort.value=efforts[k]||'';
    };
    agent.onchange();
    model.oninput=()=>{models[agent.value]=model.value.trim()};
    effort.onchange=()=>{efforts[agent.value]=effort.value};
    note('Most experiments used frontier agents, usually Astra 6.3 at extra-high effort. Try other settings on a familiar block. Results vary by model, effort and imagery.');
    if(run){
      const what=raster?.file?'the entire selected GeoTIFF':photo?'the sample photo':raster?'selected imagery links':esri?'the visible Esri image (if loaded)':'a request to find imagery';
      note('Your agent receives the boundary, notes, attachments and '+what+'. It will use historical imagery and NDVI when available. This run may use account credits.');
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
          const result=await runTask(bytes,id,name,level,session.signal);
          if(active())receive(result);
        }catch(e){
          if(!active())return;
          box.replaceChildren();note(e.name==='TypeError'?'Check that Tandem is still running on this computer.':e.message,'error');action('Back to settings',configure);
        }
      });
    }else action('Done',()=>dialog.close());
  }
  configure();
}
