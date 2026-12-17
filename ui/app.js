import {connect,philadelphia} from './imagery.js';
import {agentDialog,detectAgent} from './agent.js';
const home={point:[-57.96140737,-34.97559045],name:'Los Hornos, La Plata, Argentina'};
import { ReviewMap, valid, rings, areaM2, xy } from './map.js';
import { sample, prompt, covered, sizeLabel, catalogURL, checkArea, makeTask } from './task.js';
const $=id=>document.getElementById(id);
const studies={'rosario':'Rosario','los-hornos':'Los Hornos','papa-francisco':'Papa Francisco','pergamino':'Pergamino','argentina':'Across Argentina'};
const statuses=['pending','accepted','rejected'];
const fc=features=>({type:'FeatureCollection',features});
const polygon=vertices=>({type:'Polygon',coordinates:[[...vertices,vertices[0]]]});
const button=(id,fn)=>$(id).onclick=fn;
let canRun=false;
let db, planning=false, current=null, changed=false, undo=[], examples=[], tagsDirty=false;
const map=new ReviewMap({message,pick,reshape,finish,planning:()=>planning});
const compact = window.matchMedia('(max-width: 950px)');
let queue=[], messageTimeout, overviewMode='swipe', resumeAfter=null;
function message(s){
  clearTimeout(messageTimeout);
  $('message').textContent=s;
  if(s)messageTimeout=setTimeout(()=>{$('message').textContent=''},5200);
}
function collapse(folded){
  $('summary').classList.toggle('collapsed',folded);
  $('fold').setAttribute('aria-expanded',String(!folded));
  $('scroll').hidden=folded;
}
function dirty(value){
  changed=value;
  $('save').classList.toggle('dirty',changed);
}
const fmt = n => n.toLocaleString('en-US');
const short = (s,max=24) => s.length>max?s.slice(0,max-1)+'…':s;
function el(type,text,host=$('body')){
  const node=document.createElement(type);node.textContent=text;host.append(node);return node;
}
function modal(title){
  $('body').replaceChildren();$('modalTitle').textContent=title;
  $('dialog').showModal();$('dialog').scrollTop=0;
}
function item(text,fn,hint=''){
  const b=el('button',text);b.className='item';b.onclick=fn;
  if(hint)el('small',hint,b);return b;
}
function checkGeometry(g){
  if(!g||!['Polygon','MultiPolygon'].includes(g.type)||!rings(g).length)throw Error('Use GeoJSON polygons.');
  for(const r of rings(g)){
    if(r.length<4||r[0].join()!==r.at(-1).join()||r.some(([x,y])=>!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>85.05))
      throw Error('Use closed WGS84 rings in longitude, latitude order.');
  }
}
function checkCollection(collection,editable=false){
  if(collection?.type!=='FeatureCollection'||!Array.isArray(collection.features))throw Error('Expected a GeoJSON FeatureCollection.');
  const ids=new Set();
  for(const [i,f] of collection.features.entries()){
    if(f.type!=='Feature')throw Error('Expected GeoJSON features.');
    checkGeometry(f.geometry);
    if(!editable)continue;
    if(f.geometry.type!=='Polygon'||f.geometry.coordinates.length>1)throw Error('Drafts require simple Polygon roofs without holes. Add complex geometry as a reference layer instead.');
    const p=f.properties??={};
    f.id=String(f.id??p.id??('roof-'+(i+1)));
    if(ids.has(f.id))throw Error('Duplicate ID '+f.id);
    ids.add(f.id);
    if(!valid(f.geometry.coordinates[0].slice(0,-1)))throw Error('Check roof '+f.id+' for invalid edges.');
    if(!statuses.includes(p.status))p.status='pending';
    p.uncertain=!!p.uncertain;
    if(!p.tags)p.tags={building:typeof p.building==='string'?p.building:'yes'};
    if(typeof p.tags!=='object'||Array.isArray(p.tags))throw Error('Expected a tags object.');
    if(p.status==='accepted'&&(!p.tags.building||Object.entries(p.tags).some(([k,v])=>!k.trim()||typeof v!=='string'||!v.trim())))p.status='pending';
  }
}
function normalize(input,name) {
  const d=input.type==='FeatureCollection'?{name,source:'Imported GeoJSON',draft:input}:input;
  if(d.boundary)checkGeometry(d.boundary);
  // Only saved Tandem sessions carry review decisions across visits.
  if(input.type==='FeatureCollection' && Array.isArray(input.features)){
    for(const f of input.features){
      const p=f.properties??={};
      p.status='pending';
      if(!p.tags){
        const tags=Object.fromEntries(Object.entries(p).filter(([k,v])=>
          typeof v==='string' && /^(building|roof:|addr:|name$|height$|levels$|amenity$|shop$|access$|material$)/.test(k)));
        p.tags={building:'yes',...tags};
      }
    }
  }
  checkCollection(d.draft,true);
  d.references??=[];
  for(const l of d.references)checkCollection(l);
  if(d.photo){
    if(!/^data:image\/(jpeg|webp|png);base64,/.test(d.photo.data)||d.photo.corners?.length!==3||
       !d.photo.corners.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw Error('Invalid local image or corners.');
  }
  return d;
}
function openData(data,entry=null,plan=false) {
  if((changed||map.points.length)&&!confirm('Discard unsaved changes and open a different map?'))return;
  planning=plan;
  stopSearch();
  document.body.classList.toggle('planning',planning);
  $('project').hidden=!planning;
  $('open').textContent=planning?'Open draft':'Open';
  $('open').title=planning?'Open a returned draft or saved session':'Open or start a project';
  document.title=planning?'OSM Tandem · Map an area':'OSM Tandem · Footprint review';
  db=data;current=null;
  $('edgeFilter').hidden=!db.references.some(r=>r.kind==='edge-proposals');
  resumeAfter=null;dirty(false);undo=[];tagsDirty=false;
  $('undo').disabled=true;$('filter').value='pending';$('frame').checked=$('footprints').checked=true;
  const place=db.study?({
    rosario:'Rosario, Argentina',pergamino:'Pergamino, Argentina',
    'los-hornos':'La Plata, Argentina','papa-francisco':'Merlo, Argentina',argentina:'Argentina'
  })[db.study]||'Local project':'Local project';
  $('title').textContent=db.name||'Footprint review';
  let date=db.date;
  if(date && /^\d{4}-\d{2}-\d{2}$/.test(date))date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date));
  $('eyebrow').textContent=[place,date].filter(Boolean).join('   /   ');
  $('credit').replaceChildren();
  if((entry||planning)&&db.imageryURL?.startsWith('https://')){
    const link=el('a',db.credit.split(' · © OpenStreetMap')[0],$('credit'));link.href=db.imageryURL;link.target='_blank';link.rel='noopener';
  } else $('credit').textContent=db.credit||db.source||'Local project';
  if(entry?.group==='rosario'){
    const a=el('a',' · © OpenStreetMap contributors (ODbL)',$('credit'));a.href='https://www.openstreetmap.org/copyright';a.target='_blank';a.rel='noopener';
  }
  if(db.credit?.includes('CC-BY')||db.credit?.includes('CC BY')){
    const a=el('a',' · License',$('credit'));a.href='https://creativecommons.org/licenses/'+(db.credit.includes('SA')?'by-sa':'by')+'/4.0/';a.target='_blank';a.rel='noopener';
  }
  $('dialog').close();
  $('scroll').scrollTop=0;
  document.body.classList.remove('loading');
  collapse(compact.matches);
  message('');
  map.tool='select';
  map.load(db,entry);
  if(!db.study&&!db.photo&&!planning)map.setBase('esri');
  overviewMode=map.mode;
  layers();
  tool('select');
  panel();
  history.replaceState(null,'',entry?'?example='+entry.group+'/'+entry.id:location.pathname);
}
// The photo under the outlines can differ from the imagery used for tracing.
// Keep the study ID in saved sessions. Imported layers keep their own names.
function comparison(r,i){
  if(r.kind==='edge-proposals')return {name:'Suggested edges',tab:'Suggested',origin:'Small adjustments supported by the target and at least two older images.'};
  const name=String(r.name||('Layer '+(i+1)));
  const number=name.slice(-1);
  if(db.study==='rosario'){
    if(name==='OSM snapshot')return {name,tab:'OSM',origin:'Buildings from OpenStreetMap contributors.'};
    if(name==='First pass')return {name,tab:name,origin:'The first AI draft, before checks against older imagery.'};
  }
  if(db.study==='papa-francisco'&&/^\d{4} outlines$/.test(name)){
    const year=name.slice(0,4);
    return {name,tab:year,origin:'AI traces from '+year+' Esri satellite imagery.'};
  }
  if(['pergamino','argentina'].includes(db.study)){
    if(/^Aerial read [12]$/.test(name)){
      const drone=db.credit?.includes('OpenAerialMap');
      const tab=(drone?'Drone ':'Aerial ')+number;
      return {tab,name:tab+' · AI trace',photo:drone?'open drone':'IGN aerial',origin:drone
        ?'AI trace · OpenAerialMap drone'
        :'AI trace · IGN aerial photo'};
    }
    if(/^Standard [12]$/.test(name))return {name:'Satellite '+number+' · Original instructions',tab:name,origin:'AI traces from Esri satellite imagery using the original instructions.'};
    if(/^Before [12]$/.test(name))return {name:'Satellite '+number+' · Before review',tab:'Before '+number,origin:'AI traces from Esri satellite imagery before historical review.'};
    if(name==='Satellite run 2')return {name:'Satellite 2 · AI trace',tab:'Run 2',origin:'A second AI reading of the same Esri satellite imagery.'};
  }
  return {name,tab:'Imported',origin:'Read-only comparison from '+name+'.'};
}
function sources(active){
  const draft=db.study?'AI draft':'Draft';
  const draftTab=active?.photo?'Satellite':draft;
  const date=String(db.date||'').slice(0,4);
  const description=map.autoSource&&map.base!=='local'?'Custom background. Choose Match each tracing source in Layers to restore the original views.'
    :db.study==='rosario'?'OSM uses the 2022 IGN photo. The AI draft uses a current Esri preview, which may differ from 2024.'
    :map.autoSource&&active?.photo?'Swipe compares the '+(active.tab.startsWith('Drone')?'drone':'aerial')+' photo with the coarser Esri image. Overlay uses Esri.'
    :map.autoSource?'Both passes used Esri satellite imagery.':db.description||'';

  $('refName').textContent=active?short(active.name.split(' · ')[0],18):'';
  $('draftName').textContent=draftTab;
  $('refLabel').dataset.name=active?.tab||'';
  $('draftLabel').dataset.name=map.autoSource&&map.base==='local'&&active?.photo?'Esri satellite':draftTab;
  $('refSource').hidden=!active;
  $('refSource').textContent=active?.origin||'';
  $('draftSource').textContent=db.study?'AI trace · Esri satellite '+date:db.source||'Editable draft';
  const evidence=db.evidence;
  $('description').textContent=description;
  if(evidence&&Array.isArray(evidence.history)){
    const dates=evidence.history.join(', ')||'none reported';
    $('description').textContent='History · '+dates+'\nNDVI · '+(evidence.ndviDate||'none reported')+'\n'+(db.description||'');
  }
  $('refView').textContent=active?.tab||'Comparison';
  $('refView').title='Show only the comparison outlines. '+(active?.origin||'');
  $('draftView').textContent=draftTab;
  $('draftView').title='Show only the editable draft. '+$('draftSource').textContent;
}
function selectLayer(i){
  map.layer=i;
  if(map.mode==='draft')map.mode='swipe';
  layers();
}
function layers(){
  const refs=db.references, active=refs[map.layer];
  const choices=refs.map(comparison);
  map.aerialRef=!!choices[map.layer]?.photo||db.study==='rosario'&&choices[map.layer]?.tab==='OSM';
  const segmented=refs.length===2 && choices.every(v=>v.name.length<14);
  $('layer').replaceChildren();
  $('choices').replaceChildren();
  refs.forEach((v,i)=>{
    const label=choices[i].name;
    $('layer').add(new Option(label,i));
    if(segmented){
      const b=el('button',label,$('choices'));
      b.setAttribute('aria-pressed',String(i===map.layer));
      b.onclick=()=>{selectLayer(i);$('choices').children[i].focus({preventScroll:true})};
    }
  });
  $('choices').hidden=!segmented;
  $('layer').value=String(map.layer);
  $('layer').hidden=segmented||refs.length<2;
  $('refRow').hidden=refs.length<2;
  $('referenceStat').hidden=!active;
  $('uncStat').hidden=!!active;
  sources(choices[map.layer]);
  $('refCount').textContent=active?fmt(active.features.length):'';
  for(const b of $('mode').children){
    b.hidden=!refs.length&&['ref','swipe','overlay'].includes(b.dataset.view);
  }
  map.draw();
}
async function loadExample(entry) {
  try {
    const d=await get('../examples/'+entry.file);
    if(d.photo){
      const res=await fetch('../examples/'+d.photo.file);
      if(!res.ok)throw Error('Missing local photo.');
      const blob=await res.blob();d.photo.data=await new Promise((ok,fail)=>{
        const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(blob);
      });
      delete d.photo.file;
    }
    d.study=entry.group;
    openData(normalize(d,entry.name),entry);

  } catch(e){
    document.body.classList.remove('loading');
    alert('Cannot open this example. '+e.message);
  }
}
async function get(path) {
  const response=await fetch(path);
  if(!response.ok)throw Error('Could not load '+path);
  return response.json();
}
function catalog(){
  modal('Explore the experiments');
  if(!examples.length)return el('p','Example maps are unavailable. You can still map an area or open a draft.');
  el('p','Pick a saved map. Save work downloads a copy of your review.');
  const group=el('select','');group.ariaLabel='Experiment';
  for(const [key,label] of Object.entries(studies))group.add(new Option(label,key));
  group.value=new URLSearchParams(location.search).get('example')?.split('/')[0]||'rosario';
  const list=el('div','');
  function show(){
    list.replaceChildren();
    for(const entry of examples.filter(t=>t.group===group.value)){
      const b=el('button',entry.name,list);b.className='item';b.onclick=async()=>{await loadExample(entry);if(db&&!planning)offerTour()};
    }
  }
  group.onchange=show;show();
}
function checkpoint(change) {
  undo.push(change);if(undo.length>80)undo.shift();
  $('undo').disabled=false;dirty(true);
}
function record(f) {
  const features=db.draft.features,i=features.indexOf(f),old=structuredClone(f);
  checkpoint(()=>{features[i]=old;current=old});
}
const areas = new WeakMap();
function area(g){
  if(!areas.has(g))areas.set(g,areaM2(g));
  return areas.get(g);
}
function progress(){
  const all=db.draft.features;
  const approved=all.filter(f=>f.properties.status==='accepted').length;
  const rejected=all.filter(f=>f.properties.status==='rejected').length;
  const uncertain=all.filter(f=>f.properties.uncertain).length;
  $('progress').textContent=fmt(approved+rejected)+' / '+fmt(all.length);
  $('draftCount').textContent=fmt(all.length);
  $('uncCount').textContent=fmt(uncertain);
  $('flagged').textContent=uncertain?'Review '+fmt(uncertain)+' flagged':'No flagged outlines';
  $('flagged').disabled=!uncertain;
  $('flagged').title='Review uncertain outlines';
  $('approvedLabel').dataset.count=approved;
  $('rejectedLabel').dataset.count=rejected;
  $('done').max=Math.max(1,all.length);
  $('done').value=approved+rejected;
  queue=all.filter(matches);
  $('next').disabled=$('prev').disabled=!queue.length;
  $('next').firstChild.textContent=queue.length?'Next':'None';
  $('next').ariaLabel=queue.length?'Next roof':'No roofs in this filter';
  $('next').title=queue.length?'Next roof':'No roofs in this filter';
  $('queue').hidden=map.tool!=='select'||!all.length;
  if(!planning&&!all.length&&map.tool==='select')message('No outlines. Check the imagery and use Draw roof to add buildings.');
  if(all.length && approved+rejected===all.length && !current)message('Review complete. Use Export to save the approved outlines.');
}
function matches(f){
  const filter=$('filter').value,p=f.properties;
  if(filter==='edges')return !!f.properties.edgeMoves?.length;
  return filter==='all'||(filter==='flagged'?p.uncertain:p.status===filter);
}
function next(direction=1,auto=false) {
  const all=db.draft.features;
  const start=current||resumeAfter;
  const i=start?all.indexOf(start):(direction>0?-1:0);
  for(let n=1;n<=all.length;n++){
    const f=all[(i+n*direction+all.length)%all.length];
    if(matches(f)&&(!auto||current!==f)){pick(f,true);return}
  }
  pick(null);
}
function pick(f,focus=false){
  if(!flush())return;
  if(map.tool!=='select')tool('select');
  if(planning)return;
  if(f)$('footprints').checked=true;
  if(f&&!current){overviewMode=map.mode;message('')}
  current=f??null;resumeAfter=null;
  if(focus||current)$('scroll').scrollTop=0;
  if(current)collapse(false);
  else if(compact.matches)collapse(true);
  if(current?.properties.edgeMoves?.length&&db.references[map.layer]?.kind==='edge-proposals'){map.mode='overlay';layers()}
  else if(current&&map.mode!=='draft'&&map.mode!=='overlay'){map.mode='draft';layers()}
  if(current&&focus)map.fit(current.geometry,true);
  else if(current)map.reveal(current.geometry);
  panel();
}
function tagRow(k='',v=''){
  const row=el('div','',$('tags'));
  const a=el('input','',row),b=el('input','',row);
  a.value=k;b.value=v;a.placeholder='Key';b.placeholder='Value';a.ariaLabel='Tag key';b.ariaLabel='Tag value';
  a.oninput=b.oninput=()=>{tagsDirty=true};
  const remove=el('button','×',row);remove.ariaLabel='Remove tag';remove.onclick=()=>{row.remove();tagsDirty=true};
}
function flush(){
  if(!current)return true;
  const note=$('notes').value;
  if(!tagsDirty&&note===(current.properties.reviewNote||''))return true;
  const tags=Object.create(null);
  for(const row of $('tags').children){
    const [key,value]=Array.from(row.querySelectorAll('input'),i=>i.value.trim());
    if(!key&&!value)continue;
    if(!key||!value||key in tags||[key,value].some(x=>x.length>255||/[\u0000-\u001f]/.test(x))){
      message('Finish each tag, using each key only once.');return false;
    }
    tags[key]=value;
  }
  record(current);const p=current.properties;
  p.tags=tags;p.reviewNote=note;p.status='pending';tagsDirty=false;
  showStatus('pending');message('');progress();map.draw();return true;
}
function showStatus(status){
  const pending=status==='pending';
  $('status').textContent=({accepted:'Approved',pending:'Pending',rejected:'Rejected'})[status];
  $('hold').textContent=pending?'Return to queue':'Mark pending';
  $('hold').title=pending?'Keep this roof pending and go back to the map':'Undo this decision and return to the pending queue';
}
// A proposal applies only to the exact outline the agent reviewed.
function edgeChange(){
  if(!current?.properties.edgeMoves?.length)return null;
  const alt=db.references.find(r=>r.kind==='edge-proposals')?.features.find(f=>f.id===current.id);
  if(!alt?.properties?.original||alt.geometry.type!=='Polygon'||alt.geometry.coordinates.length!==1)return null;
  const ring=JSON.stringify(current.geometry.coordinates);
  if(ring===JSON.stringify(alt.properties.original.coordinates))return {shape:alt.geometry,restore:false};
  if(ring===JSON.stringify(alt.geometry.coordinates)&&alt.properties.original.type==='Polygon'&&alt.properties.original.coordinates?.length===1)return {shape:alt.properties.original,restore:true};
  return null;
}
button('applyEdges',()=>{
  const move=edgeChange();
  if(!move)return;
  checkGeometry(move.shape);
  reshape(structuredClone(move.shape.coordinates[0].slice(0,-1)));
});
function panel(){
  if(location.search.includes('example=')){
    const url=new URL(location.href);
    if(current&&!String(current.id).startsWith('manual-'))url.searchParams.set('roof',current.id);
    else url.searchParams.delete('roof');
    const dest=url.pathname+url.search.replace('%2F','/');
    if(dest!==location.pathname+location.search)history.replaceState(null,'',dest);
  }

  tagsDirty=false;map.selection=current;progress();map.draw();
  if(!current)$('scroll').scrollTop=0;
  $('inspection').hidden=$('overview').hidden=!current;
  $('context').hidden=!!current;
  $('panelLabel').textContent=current?'Roof review':'Footprint review';
  $('summary').classList.toggle('editing',!!current);
  if(!current)return;
  const p=current.properties;
  $('roofID').textContent='Roof '+current.id;
  $('areaValue').textContent=area(current.geometry).toFixed(1)+' m²';
  $('evidence').textContent=[p.note,...(Array.isArray(p.flags)?p.flags:[])].filter(Boolean).join(' · ')||'Check corners, shared edges and neighboring roofs.';
  const move=edgeChange();
  $('applyEdges').hidden=!move;
  if(move)$('applyEdges').textContent=move.restore?'Restore original edges':'Use suggested edges';
  showStatus(p.status);
  $('notes').value=p.reviewNote||'';$('flag').checked=p.uncertain;
  $('tags').replaceChildren();for(const [k,v] of Object.entries(p.tags))tagRow(k,v);
}
function decide(status) {
  if(!current||!flush())return;
  if(status==='accepted'&&!current.properties.tags.building)return message('Confirm a building tag before approval.');
  record(current);current.properties.status=status;
  if($('filter').value==='pending')next(1,true);
  else panel();
}
function reshape(v) {
  if(!flush())return;
  if(!valid(v))return message('That edit would create a crossing, repeated vertex or empty roof.');
  message('');record(current);current.geometry=polygon(v);current.properties.status='pending';panel();
}
function tool(t){
  if(!flush())return;
  document.body.classList.toggle('drawing',t!=='select');
  map.tool=t;map.points=[];$('undo').disabled=!undo.length;message('');
  for(const k of ['select','trace','area'])$(k).setAttribute('aria-pressed',String(t===k));
  $('tip').hidden=t==='select';
  $('queue').hidden=t!=='select'||!db.draft.features.length;
  if(t!=='select')collapse(true);
  if(t==='trace')$('footprints').checked=true;
  $('tip').querySelector('span').textContent=(t==='area'?'Boundary':'Roof')+' · Click corners, then Finish.';
  map.el.style.cursor=t==='select'?'grab':'crosshair';
  if(t!=='select'){current=null;map.mode='draft';layers();panel()}
  map.draw();
}
function finish(){
  const pts=map.points;
  if(!valid(pts))return message('Use at least three corners with no crossed edges.');
  if(map.tool==='area'){
    if(planning){
      const shape=polygon(pts);
      try{checkArea(shape)}catch(e){return message(e.message)}
      db.boundary=shape;dirty(true);
      $('frame').checked=true;
      tool('select');planStep(1);map.fit(null,false,true);
      return;
    }
    const old=db.boundary;checkpoint(()=>{db.boundary=old});
    db.boundary=polygon(pts);$('frame').checked=true;tool('select');
    message('Boundary saved. Choose Export to download it.');
  }else if(map.tool==='trace'){
    const f={type:'Feature',id:'manual-'+Date.now(),geometry:polygon(pts),properties:{status:'pending',uncertain:false,tags:{building:'yes'},note:'Drawn during review.'}};
    const features=db.draft.features;
    checkpoint(()=>{features.pop();current=null});
    features.push(f);tool('select');pick(f);
  }
}
function undoLast(){
  if(map.points.length){map.points.pop();$('undo').disabled=!map.points.length&&!undo.length;map.draw();return}
  if(!flush())return;
  if(map.tool!=='select')tool('select');
  const before=current?.id;
  resumeAfter=null;
  if(undo.length)undo.pop()();
  if(current&&current.id!==before)map.fit(current.geometry);
  $('undo').disabled=!undo.length;panel();
}
function download(name,data,type='application/json'){
  const url=URL.createObjectURL(new Blob([typeof data==='string'?data:JSON.stringify(data)],{type}));
  const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function save(){
  if(!flush())return;
  download('review.tandem.json',db);dirty(false);message('JSON session downloaded. Use Open to resume your review.');
}
function exportMenu(){
  if(!flush())return;
  modal('Export locally');
  const approved=db.draft.features.filter(f=>f.properties.status==='accepted');
  el('p',approved.length+' approved out of '+db.draft.features.length+'. Check for duplicate or intersecting buildings against current OSM data. No changes are sent to OSM.');
  item('Approved GeoJSON',()=>download('approved.geojson',fc(approved.map(f=>({type:'Feature',geometry:f.geometry,properties:f.properties.tags})))),'Only approved polygons and their OSM tags.').disabled=!approved.length;
  item('Review GeoJSON',()=>download('review.geojson',db.draft),'Every draft with decisions, flags and notes.');
  item('Boundary GeoJSON',()=>download('boundary.geojson',fc([{type:'Feature',geometry:db.boundary,properties:{name:db.name}}])),'Use this area with the preparation script.').disabled=!db.boundary;
  item('Save complete session',()=>{$('dialog').close();save()},'Download a JSON file with the photo, outlines and review decisions.');
}
function file(kind){
  $('file').value='';
  $('file').onchange=async()=>{
    try{
      const f=$('file').files[0];if(!f)return;
      const data=JSON.parse(await f.text());
      if(kind==='ref'){
        checkCollection(data);
        db.references.push({...data,name:f.name});
        map.layer=db.references.length-1;map.mode='swipe';dirty(true);layers();return;
      }
      if(kind==='boundary'){
        const rows=data.type==='FeatureCollection'?data.features:[data];
        const geometries=rows.map(v=>v.geometry||v);
        geometries.forEach(checkGeometry);
        const area=geometries.length===1?geometries[0]:{type:'MultiPolygon',coordinates:geometries.flatMap(g=>g.type==='Polygon'?[g.coordinates]:g.coordinates)};
        checkArea(area);
        return startArea({name:f.name,boundary:area});
      }
      const review=normalize(data,f.name);
      openData(review);
      if(db===review)offerTour();
    }catch(error){alert(error.message)}
  };
  $('file').click();
}
// A task starts with a boundary. The editor only opens after a draft arrives.
function setMap(name){
  map.setBase(name);
  $('activeMap').textContent=({local:db.photo?'Drone photo':'No background',osm:'OSM streets',esri:'Esri World Imagery',raster:map.raster?.info.title})[name];
  if(name==='raster')$('imageryCredit').textContent=map.raster.info.title+(map.raster.info.license?' · '+map.raster.info.license:'');
  if(planning&&db.boundary&&!$('prepare').hidden)planStep(1);
  if(!planning)layers();
  map.draw();
}
function useFile(){
  $('orthoFile').value='';$('orthoFile').click();
}
function imageryMenu(){
  modal('Choose imagery');
  const use=name=>{$('dialog').close();setMap(name)};
  if(db.photo)item(map.autoSource?'Match each tracing source':'Project photo',()=>use('local'),map.autoSource?'Switch the background with the outlines.':db.credit||'Original image');
  item('Esri World Imagery',()=>use('esri'),'Current imagery for selecting an area and reviewing edits.');
  item('OpenStreetMap streets',()=>use('osm'),'Street map for orientation.');
  if(map.raster)item('Return to '+map.raster.info.title,()=>use('raster'));
  item('Open GeoTIFF',useFile,'Choose a local 8-bit RGB orthophoto.');
  item('Add imagery URL',remoteMenu,'Open a cloud optimized GeoTIFF or a STAC catalog.');
  if(planning&&!db.boundary)item('Try the Pergamino drone photo',()=>startArea({demo:true}),'OpenAerialMap · 1 Aug 2022 · includes a sample for tracing.');
}
function remoteMenu(){
  modal('Add imagery URL');
  el('p','Paste a public HTTPS link to a cloud optimized GeoTIFF or a STAC catalog, collection or item.');
  const url=el('input','');url.placeholder='https://…/catalog.json';url.ariaLabel='Imagery URL';
  url.focus();
  const go=()=>{if(url.value.trim())openImagery(url.value.trim());else url.focus()};
  url.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}};
  item('Connect to imagery',go);
  item('Try Philadelphia aerial imagery',()=>openImagery(philadelphia),'Source Cooperative · 2024 and 2025');
}
async function openImagery(input,root){
  modal('Opening imagery');
  const progress=el('p','Reading the image metadata…');
  try{
    const source=await connect(input,root);
    if(!progress.isConnected||!$('dialog').open)return;
    if(source.children){
      modal(source.title||'Choose a collection');
      el('p','Select a collection to load its imagery index.');
      for(const row of source.children.slice().reverse())item(row.name,()=>openImagery(row.url,source.root));
      return;
    }
    const empty=planning&&!db.boundary;
    const here=map.coords(),camera=map.center,scale=map.scale;
    const keep=empty&&source.overlaps([...here,...here]).length;
    if(empty){
      startArea({name:source.info.title,blank:true});
      if(!$('project').hidden&&db.name!==source.info.title)return;
    }
    map.raster=source;
    $('captured').value=$('attribution').value='';
    $('includeFile').checked=false;
    $('dialog').close();
    setMap('raster');
    if(keep)map.fly(camera,scale,false);
    else if(empty)map.fit();
    if(source.info.kind==='stac')message(fmt(source.items.length)+' images indexed. Only visible areas load.');
  }catch(e){
    if(!progress.isConnected)return;
    $('modalTitle').textContent='Could not open imagery';
    progress.textContent=e.message;
    item('Choose another source',imageryMenu);
  }
}
$('orthoFile').onchange=e=>{const f=e.target.files[0];if(f)openImagery(f)};
button('pickSource',imageryMenu);
button('localFile',useFile);
button('remoteURL',remoteMenu);
button('layerFile',()=>{$('layerPanel').hidePopover();useFile()});
button('layerURL',()=>{$('layerPanel').hidePopover();remoteMenu()});
button('layerBoundary',()=>{$('layerPanel').hidePopover();file('boundary')});
button('aerialSearch',flights);
button('chooseSource',imageryMenu);
button('chooseBackground',()=>{$('layerPanel').hidePopover();imageryMenu()});
for(const k of ['attribution','captured','includeFile'])$(k).oninput=()=>dirty(true);
async function requestSource(area,attach=false){
  if(map.base==='esri'){
    const view=await map.currentView(area).catch(()=>null);
    if(view)return view;
    message('Current view unavailable. The agent will check other sources.');
    return {imagery:{kind:'editor',title:'Esri World Imagery',usage:'No crop available. Check current Esri and other imagery sources.'}};
  }
  if(map.base!=='raster')return {};
  const layer=map.raster;
  const imagery=await layer.task(area);
  if(layer.file){
    imagery.date=$('captured').value||null;
    imagery.credit=$('attribution').value.trim();
    imagery.attached=attach||$('includeFile').checked;
    if(imagery.attached&&layer.file.size>2000000000)throw Error('Attach this large file separately or crop it to the neighborhood first.');
    if(imagery.attached)return {imagery,file:layer.file};
  }
  return {imagery};
}
function foldProject(folded){
  $('projectBody').hidden=folded;
  $('foldProject').setAttribute('aria-expanded',String(!folded));
  $('foldProject').ariaLabel=folded?'Expand task':'Collapse task';
}
function planStep(n){
  for(const [i,name] of ['locate','prepare','handoff'].entries()){
    $(name).hidden=n!==i;
    const li=$('steps').children[i];
    if(n===i)li.setAttribute('aria-current','step');
    else li.removeAttribute('aria-current');
  }
  $('phase').textContent=['New project','Agent task','Review the draft'][n];
  if(n===1){
    $('size').textContent='≈ '+sizeLabel(db.boundary);
    const layer=map.base==='raster'?map.raster:null;
    $('photoDetails').hidden=$('includeLabel').hidden=!layer?.file;
    $('instructions').placeholder=withPhoto()?'Run two independent passes. Flag tin roofs under trees.':'Use imagery from 2023. Run two passes. Flag roofs under trees.';
    $('coverage').textContent=layer?.file?'Local imagery · '+layer.info.title
      :layer?'Using '+layer.info.title+'. Check coverage and permissions.'
      :withPhoto()?'Pergamino · OpenAerialMap drone photo from 1 Aug 2022.'
      :map.base==='esri'?'The agent compares the current Esri view with other available imagery.':'Your agent will check available imagery for this area.';
  }
  if(n===2){
    $('copyPrompt').textContent='Copy prompt';
    $('prompt').textContent=prompt;
  }
  foldProject(false);
  $('project').scrollTop=0;
}
function withPhoto(){
  return !!db.boundary&&db.photo===sample&&map.base==='local'&&covered(db.boundary);
}
function evidenceFiles(){
  const files=[];
  for(const kind of ['history','ndvi']){
    const dates=$(kind+'Dates').querySelectorAll('input');
    for(const [i,blob] of Array.from($(kind+'File').files).entries()){
      if(!dates[i]?.value)throw Error('Add the capture date for '+blob.name+'.');
      files.push({blob,kind,date:dates[i].value});
    }
  }
  return files;
}
function clearEvidence(){
  for(const k of ['history','ndvi']){
    $(k+'File').value='';$(k+'Dates').replaceChildren();
  }
  $('clearEvidence').hidden=true;
}
button('clearEvidence',()=>{clearEvidence();dirty(true)});
for(const k of ['history','ndvi'])$(k+'File').onchange=e=>{
  const list=$(k+'Dates');list.replaceChildren();
  for(const blob of e.target.files){
    const row=el('label',blob.name,list);
    const input=el('input','',row);input.type='date';input.required=true;
    input.value=blob.name.match(/\d{4}-\d\d-\d\d/)?.[0]||'';
  }
  $('clearEvidence').hidden=false;dirty(true);
};
function startArea({boundary,point,name,blank,demo}={}){
  if(!boundary&&!point&&!blank&&!demo){point=home.point;name=home.name}
  if(!flush())return;
  // Keep the mapper's chosen imagery when a GeoJSON supplies the boundary.
  const previous=boundary&&planning?map.base:null;
  const raster=previous==='raster'?map.raster:null;
  const local=demo||boundary&&previous==='local'&&db.photo===sample&&covered(boundary);
  const d={name:name||'New mapping area',draft:fc([]),references:[],boundary};
  if(local){
    d.photo=sample;
    d.credit=sample.credit;
    d.imageryURL=sample.url;
  }
  openData(d,null,true);
  if(db!==d)return;
  $('place').value=$('instructions').value='';
  $('manual').open=!canRun;
  $('evidenceFiles').open=false;
  clearEvidence();
  $('search').reset();
  $('results').replaceChildren();
  $('eyebrow').textContent=local?'Pergamino, Argentina   /   1 Aug 2022':short(name||'Imported boundary',38);
  if(point){
    map.startPoint=point;
  }
  if(!local)$('credit').textContent=name||'Imported boundary';
  if(raster)map.raster=raster;
  setMap(raster?'raster':previous==='osm'?'osm':point||boundary&&!local?'esri':'local');
  planStep(boundary?1:0);
  map.fit();
}
function coordinates(text){
  const pair=text.match(/(?:#map=\d+(?:\.\d+)?\/|@)(-?[\d.]+)[,/](-?[\d.]+)/)
    ||text.match(/^\s*([+-]?[\d.]+)(?:\s*[,;]\s*|\s+)([+-]?[\d.]+)\s*$/);
  if(!pair)return null;
  const lat=+pair[1],lon=+pair[2];
  if(!(lat>=-80&&lat<=84&&Math.abs(lon)<=180))throw Error('Use latitude, longitude between 80° S and 84° N.');
  return [lon,lat];
}
function goToPlace(point,name){
  const raster=map.raster;
  if(raster&&raster.overlaps([...point,...point]).length){
    $('results').replaceChildren();$('place').value='';
    setMap('raster');map.fly(xy(point),2,false);
  }else startArea({point,name});
}
// Keep a local result for the pilot area even when the index misses it.
const bookmarks=[
  {...home,name:'Ex Club Planeadores, Los Hornos, La Plata, Argentina',also:'ex club de planeadores club ex planeadores los hornos buenos aires argentina'},
  {point:[-57.9545,-34.9214],name:'La Plata, Buenos Aires, Argentina'}
];
const fold=q=>q.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const placeCache=new Map();
let searchID=0,searchTimer,request,lastSearch=0;
function stopSearch(){
  clearTimeout(searchTimer);
  request?.abort();request=null;
  searchID++;
}
function places(submit=false){
  stopSearch();
  const q=$('place').value.trim(),dest=$('results'),id=searchID;
  dest.replaceChildren();
  if(!q||!planning)return;
  const show=({name,point})=>{
    if(!Array.isArray(point)||!point.every(Number.isFinite)||Math.abs(point[0])>180||point[1]<-80||point[1]>84)return;
    const b=el('button',name,dest);
    b.type='button';b.onclick=()=>{stopSearch();goToPlace(point,name)};
  };
  try{
    const point=coordinates(q);
    if(point){
      const name=point.slice().reverse().map(v=>v.toFixed(5)).join(', ');
      return submit?goToPlace(point,name):show({point,name});
    }
    if(/^https?:|^[\d\s.,+;-]+$/i.test(q)){
      if(submit)dest.textContent='Enter latitude, longitude or a map link with coordinates.';
      return;
    }
  }catch(e){if(submit)dest.textContent=e.message;return}
  const key=fold(q);
  if(!key||!submit&&key.length<3)return;
  const found=bookmarks.filter(entry=>key.split(' ').every(t=>fold(entry.name+' '+(entry.also||'')).split(' ').some(w=>w.startsWith(t))));
  for(const entry of found.sort((a,b)=>+fold(b.name).startsWith(key)- +fold(a.name).startsWith(key)))show(entry);
  const local=dest.childElementCount;
  const lookup=async()=>{
    if(id!==searchID)return;
    if(!local)dest.textContent='Finding places…';
    try{
      let rows=placeCache.get(key);
      if(!rows){
        lastSearch=Date.now();
        request=new AbortController();
        const response=await fetch('https://photon.komoot.io/api/?limit=5&q='+encodeURIComponent(q),{signal:request.signal,credentials:'omit'});
        if(!response.ok)throw Error();
        rows=(await response.json()).features;
        if(!Array.isArray(rows))throw Error();
        if(placeCache.size>=60)placeCache.delete(placeCache.keys().next().value);
        placeCache.set(key,rows);
      }
      if(id!==searchID||!planning)return;
      if(!local)dest.replaceChildren();
      const names=new Set(Array.from(dest.children,b=>fold(b.textContent)));
      for(const result of rows){
        const p=result.properties;
        const name=[...new Set([p.name,p.district,p.city,p.state,p.country].filter(Boolean))].join(', ');
        if(!name||names.has(fold(name)))continue;
        names.add(fold(name));show({name,point:result.geometry.coordinates});
      }
      if(!dest.childElementCount)dest.textContent='No matches. Try a nearby place or paste coordinates.';
      else if(rows.length){
        const link=el('a','Photon · © OpenStreetMap contributors',dest);
        link.href='https://www.openstreetmap.org/copyright';link.target='_blank';link.rel='noopener';
      }
    }catch{
      if(id===searchID&&!local)dest.textContent='Search unavailable. Paste coordinates or import GeoJSON.';
    }
  };
  searchTimer=setTimeout(lookup,placeCache.has(key)?0:Math.max(submit?0:550,lastSearch+1000-Date.now()));
}
$('search').onsubmit=e=>{e.preventDefault();places(true)};
$('place').oninput=e=>{if(!e.isComposing)places()};
$('place').onkeydown=e=>{
  if(e.key==='ArrowDown'&&$('results').firstElementChild){e.preventDefault();$('results').firstElementChild.focus()}
  if(e.key==='Escape'){stopSearch();$('results').replaceChildren()}
};
button('foldProject',()=>foldProject(!$('projectBody').hidden));
button('draw',()=>{stopSearch();$('results').replaceChildren();tool('area')});
button('redraw',()=>tool('area'));
button('resetArea',()=>{
  const raster=map.base==='raster'?map.raster:null;
  const view=map.center,scale=map.scale;
  if(map.base==='local')return startArea({demo:true});
  startArea({point:map.coords(),name:db.name});
  if(!db.boundary){if(raster){map.raster=raster;setMap('raster')}map.fly(view,scale,false)}
});
button('newTask',()=>startArea());
button('importArea',()=>file('boundary'));
button('openResult',()=>file('open'));
button('editBrief',()=>planStep(1));
$('instructions').oninput=()=>dirty(true);
button('buildTask',async()=>{
  const area=db.boundary;
  $('buildTask').disabled=true;
  $('buildTask').textContent='Preparing ZIP…';
  $('instructions').readOnly=true;
  try{
    const source=await requestSource(area);source.evidence=evidenceFiles();
    const bytes=await makeTask(area,$('instructions').value,withPhoto(),source);
    if(!planning||db.boundary!==area||map.tool!=='select')return;
    download('tandem-task.zip',bytes,'application/zip');
    dirty(false);
    planStep(2);
  }catch(e){message(e.message)}
  finally{
    $('buildTask').disabled=$('instructions').readOnly=false;
    $('buildTask').textContent='Download agent task';
  }
});
button('copyPrompt',async()=>{
  try{
    await navigator.clipboard.writeText(prompt);
    $('copyPrompt').textContent='Prompt copied';
  }catch{
    const range=document.createRange(),selection=window.getSelection();
    range.selectNodeContents($('prompt'));selection.removeAllRanges();selection.addRange(range);
    message('Copy the selected prompt, then paste it in your agent’s chat.');
  }
});
function githubLinks(){
  const p=el('p','');
  for(const [label,path] of [['Methodology','/blob/main/SKILL.md'],['GitHub repository','']]){
    const a=el('a',label+' ↗',p);
    a.href='https://github.com/nlebovits/osm-tandem'+path;
    a.target='_blank';a.rel='noopener';
  }
}
function configure(run){
  agentDialog({
    modal,el,run,esri:map.base==='esri',photo:withPhoto(),raster:map.base==='raster'?map.raster:null,
    task:async()=>{
      const evidence=evidenceFiles(), area=db.boundary;
      const source=await requestSource(area,true);
      return makeTask(area,$('instructions').value,withPhoto(),{...source,evidence});
    },
    receive:result=>{
      const draft=normalize(result,'Agent draft');
      draft.boundary=db.boundary;
      delete draft.study;
      for(const f of draft.draft.features)f.properties.status='pending';
      const raster=map.base==='raster'?map.raster:null;
      dirty(false);openData(draft);
      if(raster&&!draft.photo){map.raster=raster;setMap('raster')}
      collapse(false);dirty(true);if(draft.draft.features.length)message(fmt(draft.draft.features.length)+' footprints ready for review.');
    }
  });
}
button('run',()=>configure(true));
button('setup',()=>configure(false));
function openMenu(){
  if(!flush())return;
  if(planning)return file('open');
  modal('Open a map');
  item('Map a new area',()=>startArea(),'Draw or import a boundary and prepare a task for your agent.');
  item('Open session or draft',()=>file('open'),'Choose a Tandem JSON session or WGS84 GeoJSON roof polygons.');
  item('Import a boundary',()=>file('boundary'),'Start an agent task from a GeoJSON polygon.');
  githubLinks();
}
async function flights(){
  modal('OpenAerialMap');
  if(!db.boundary)return el('p','Draw or import a boundary first.');
  const url=catalogURL(db.boundary);
  el('p','Check the first 50 catalog records near this boundary. The query sends the bounding box to HOT. Check the actual coverage, date and item license before use.');
  item('Search the catalog',async e=>{
    e.currentTarget.disabled=true;
    const dest=el('div','Searching…');
    try{
      const result=await get(url);dest.replaceChildren();
      if(!result.features.length)el('p','No candidates returned.',dest);
      for(const row of result.features){
        const p=row.properties;
        const href='https://api.imagery.hotosm.org/stac/collections/openaerialmap/items/'+encodeURIComponent(row.id);
        const a=el('button','Use '+(p.title||row.id),dest);a.className='item';
        a.onclick=()=>openImagery(href);
        el('p',[(p.start_datetime||p.datetime||'date unknown').slice(0,10),p.gsd?Math.round(p.gsd*100)+' cm':'',p.license].filter(Boolean).join(' · '),dest);
      }
    }catch(e){dest.textContent='The catalog could not be reached. Try the direct query or the local catalog script.'}
  });
  const a=el('a','Open catalog query');a.href=url;a.target='_blank';a.rel='noopener';
}
button('fold',()=>collapse(!$('scroll').hidden));
function backToArea(){
  if(!flush())return;
  map.mode=overviewMode;
  pick(null);
  collapse(compact.matches);
  map.fit(null,true,true);
}
button('overview',backToArea);
button('hold',()=>{
  if(!current||!flush())return;
  const roof=current;
  if(roof.properties.status!=='pending'){
    record(roof);
    roof.properties.status='pending';
  }
  if(!matches(roof))$('filter').value='pending';
  backToArea();
  resumeAfter=roof;
  $('next').focus({preventScroll:true});
  message('Roof '+roof.id+' is still pending.');
});
button('flagged',()=>{
  resumeAfter=null;
  $('filter').value='flagged';
  progress();
  next();
});
button('fullscreen',async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch{message('Use your browser’s full-screen control.')}
});
if(!document.fullscreenEnabled)$('fullscreen').hidden=true;
document.addEventListener('fullscreenchange',()=>{
  const text=document.fullscreenElement?'Exit full screen':'Full screen';
  $('fullscreen').title=text;
  $('fullscreen').setAttribute('aria-label',text);
});
compact.addEventListener('change',()=>collapse(compact.matches&&!current));
button('examples',()=>{if(flush())catalog()});button('open',openMenu);
button('save',save);button('export',exportMenu);button('close',()=>$('dialog').close());
button('flights',()=>{$('layerPanel').hidePopover();flights()});
button('addRef',()=>{$('layerPanel').hidePopover();file('ref')});
button('plus',()=>map.zoom(1.4));button('minus',()=>map.zoom(1/1.4));button('fit',()=>map.fit(null,true));
button('next',()=>next());button('prev',()=>next(-1));button('addTag',()=>tagRow());
button('accept',()=>decide('accepted'));button('reject',()=>decide('rejected'));
button('undo',undoLast);button('finish',finish);button('cancel',()=>tool('select'));
for(const k of ['trace','select','area'])button(k,()=>tool(k));
for(const b of $('mode').children)b.onclick=()=>{
  if(map.tool!=='select')return message('Finish or cancel the current drawing first.');
  if(map.autoSource)setMap('local');
  map.mode=b.dataset.view;map.draw();
};
$('layer').onchange=e=>selectLayer(+e.target.value);
$('filter').onchange=()=>{resumeAfter=null;progress();next()};
$('frame').onchange=$('footprints').onchange=()=>map.draw();
$('flag').onchange=e=>{if(!flush())return;record(current);current.properties.uncertain=e.target.checked;current.properties.status='pending';panel()};
$('notes').onchange=flush;
$('tags').onfocusout=e=>{if(!$('tags').contains(e.relatedTarget))flush()};
// The tour preference is separate from project data. Reviews live in the
// tab until the mapper downloads a session.
const tour=$('tour'),tourKey='tandem.hideTour';
let step=0;
function tourPreference(){
  try{return localStorage.getItem(tourKey)==='yes'}catch{return false}
}
function startTour(){
  $('hideTour').checked=tourPreference();
  showStep(1);
  tour.showModal();
}
function showStep(n){
  step=n;
  tour.dataset.step=n;
  $('tourStep').textContent='Quick tour · '+n+' of 3';
  $('tourTitle').textContent=['Compare outlines','Review one roof at a time','Save a copy'][n-1];
  const copy=$('tourCopy');
  copy.replaceChildren();
  if(n===1){
    if(db.references.length){
      const ref=comparison(db.references[map.layer],map.layer);
      const left=ref.photo?'AI trace from '+ref.photo+' imagery':short(ref.name,40);
      const right=db.study?'Editable AI draft from Esri satellite imagery':'Your editable draft';
      el('p','Drag the divider in Swipe. Choose Overlay to see both sets together, or pick a layer to see it alone.',copy);
      el('p','Left · '+left,copy).className='origin comparison';
      el('p','Right · '+right,copy).className='origin';
    }else{
      el('p',$('draftSource').textContent,copy).className='origin';
      el('p','Add a comparison file under Layers → Import reference GeoJSON to see two sets of outlines side by side.',copy);
    }
  }else if(n===2){
    el('p','Select a draft outline or choose Next in Footprint review. Drag corners to adjust the shape, then approve or reject it.',copy);
    el('p','Return to queue leaves the roof pending so you can come back to it.',copy);
  }else{
    el('p','Edits stay in this tab. Save work downloads a JSON session with the photo, outlines, tags and decisions. Use Open to resume.',copy);
    el('p','Use Export for GeoJSON. Tandem never sends edits to OpenStreetMap.',copy);
  }
  $('tourBack').hidden=n===1;
  $('tourNext').textContent=n===3?'Done':'Next';
  if(tour.open)$('tourNext').focus({preventScroll:true});
  tour.scrollTop=0;
}
button('tourBack',()=>showStep(step-1));
button('tourNext',()=>step===3?tour.close():showStep(step+1));
button('skipTour',()=>tour.close());
$('hideTour').onchange=()=>{
  try{
    if($('hideTour').checked)localStorage.setItem(tourKey,'yes');
    else localStorage.removeItem(tourKey);
  }catch{
    $('hideTour').checked=false;
    message('Allow browser storage to remember this choice.');
  }
};
function offerTour(){
  if(tourPreference()||tour.open||$('dialog').open)return;
  try{
    if(sessionStorage.getItem('tandem.toured'))return;
    sessionStorage.setItem('tandem.toured','yes');
  }catch{} // Storage can be disabled. Review and file downloads still work.
  startTour();
}
button('help',()=>{
  modal('Mapping with Tandem');
  item('Quick tour',()=>{$('dialog').close();startTour()},'Compare outlines, review a roof and save your work.');
  if(db.references.length){
    el('p','Swipe shows the read-only comparison on the left and the editable draft on the right. Overlay shows both. The other buttons isolate a single layer.');
    el('p',$('refSource').textContent,$('body')).className='origin comparison';
  }
  el('p',$('draftSource').textContent,$('body')).className='origin';
  if(db.study)el('p',[db.source,db.date].join(' · '));
  if(db.description)el('p',db.description);
  el('h3','Review and edit');
  el('p','Dashed outlines need attention. Return to queue keeps a roof pending. To reopen an approved or rejected roof, select it and choose Mark pending.');
  el('p','Use Next, Previous or the arrow keys to move through the filter. Reviewed counts approved and rejected roofs. Layers lets you hide footprints without switching imagery.');
  el('p','Choose New area to draw or import a boundary. Run the agent from the local Tandem app, or exchange a task ZIP and draft with a chat agent.');
  githubLinks();
  el('h3','Save and resume');
  el('p','Edits live in this tab. Save work downloads a JSON session with the photo, outlines, tags, notes and decisions. Reopen it with Open. Export downloads GeoJSON for GIS tools. Tandem never sends edits to OSM.');
});
window.addEventListener('beforeunload',e=>{
  if(changed||tagsDirty||map.points.length||current&&$('notes').value!==(current.properties.reviewNote||'')){e.preventDefault();e.returnValue=''}
});
window.addEventListener('keydown',e=>{
  if(tour.open||$('dialog').open||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName))return;
  if(e.key==='Escape'){
    if($('layerPanel').matches(':popover-open'))return;
    if(current)$('overview').click();
    else tool('select');
  }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undoLast()}
  if(e.key==='Enter'&&map.points.length)finish();
  if(!planning&&map.tool==='select'&&e.target!==$('seam')){
    if(e.key==='ArrowRight')next();
    if(e.key==='ArrowLeft')next(-1);
  }
});
try{
  [canRun,examples]=await Promise.all([detectAgent(),get('../examples/index.json').catch(()=>[])]);
  const params=new URLSearchParams(location.search);
  const query=params.get('example'),roof=params.get('roof');
  const example=examples.find(e=>e.group+'/'+e.id===query);
  if(example){
    await loadExample(example);
    const match=roof && db?.draft.features.find(f=>f.id===roof);
    if(match)pick(match,true);
    else if(db&&!roof)offerTour();
  }else startArea();
}catch(e){
  document.body.classList.remove('loading');
  $('title').textContent='Start the local server';
  message('From the repository folder run uv run --locked python scripts/serve.py and open the link it prints.');
}
