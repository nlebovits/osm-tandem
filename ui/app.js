import {connect,philadelphia} from './imagery.js';
import { ReviewMap, valid, rings, areaM2, xy } from './map.js';
import { sample, prompt, covered, sizeLabel, catalogURL, checkArea, makeTask } from './task.js';
const $=id=>document.getElementById(id);
const studies={'rosario':'Rosario','los-hornos':'Los Hornos','papa-francisco':'Papa Francisco','pergamino':'Pergamino','argentina':'Across Argentina'};
const statuses=['pending','accepted','rejected'];
const fc=features=>({type:'FeatureCollection',features});
const polygon=vertices=>({type:'Polygon',coordinates:[[...vertices,vertices[0]]]});
const button=(id,fn)=>$(id).onclick=fn;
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
  searchID++;
  document.body.classList.toggle('planning',planning);
  $('project').hidden=!planning;
  $('open').textContent=planning?'Open draft':'Open';
  $('open').title=planning?'Open a returned draft or saved session':'Open or start a project';
  document.title=planning?'OSM Tandem · Map an area':'OSM Tandem · Footprint review';
  db=data;current=null;resumeAfter=null;dirty(false);undo=[];tagsDirty=false;
  $('undo').disabled=true;$('filter').value='pending';$('frame').checked=true;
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
  overviewMode=map.mode;
  layers();
  tool('select');
  panel();
  history.replaceState(null,'',entry?'?example='+entry.group+'/'+entry.id:location.pathname);
}
// The photo under the outlines can differ from the imagery used for tracing.
// Keep the study ID in saved sessions. Imported layers keep their own names.
function comparison(r,i){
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
        ?'AI agents traced high-resolution drone imagery from OpenAerialMap.'
        :'AI agents traced high-resolution aerial photography from IGN Argentina.'};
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
  $('draftName').textContent=draft;
  $('refLabel').dataset.name=active?.tab||'';
  $('draftLabel').dataset.name=map.autoSource&&map.base==='local'&&active?.photo?'Esri satellite':draftTab;
  $('refSource').hidden=!active;
  $('refSource').textContent=active?.origin||'';
  $('draftSource').textContent=db.study?'AI agents traced the draft on '+date+' Esri satellite imagery.':db.source||'Editable draft';
  $('description').textContent=description;
  $('refView').textContent=active?.tab||'Comparison';
  $('refView').title='Show only the comparison outlines. '+(active?.origin||'');
  $('draftView').textContent=draftTab;
  $('draftView').title='Show only the editable draft. '+$('draftSource').textContent;
}
function selectLayer(i){
  map.layer=i;
  if(map.mode==='draft'||map.mode==='photo')map.mode='swipe';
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
// Each bar shows the footprint area of one roof in the filtered review queue.
// Pool adjacent bars at low zoom so even large projects have a bounded SVG.
const areas = new WeakMap();
function area(g){
  if(!areas.has(g))areas.set(g,areaM2(g));
  return areas.get(g);
}
function drawProfile(items){
  const n=items.length;
  const bins=Math.min(100,n);
  const values=Array(bins).fill(0);
  for(const [i,f] of items.entries()){
    const k=Math.floor(i*bins/n);
    values[k]=Math.max(values[k],area(f.geometry));
  }
  const max=Math.max(1,...values),dx=320/Math.max(1,bins);
  const bars=values.map((v,i)=>{
    const h=Math.max(1,Math.round(22*v/max));
    return 'M'+(i*dx).toFixed(2)+' 24v-'+h+'h'+(dx*.78).toFixed(2)+'v'+h+'z';
  });
  $('profile').setAttribute('d',bars.join(''));
  $('ticks').replaceChildren();
  if(!n){el('span','No matches',$('ticks'));return}
  const ticks=Math.min(n,5);
  for(let i=0;i<ticks;i++){
    el('span',fmt(1+Math.round(i*(n-1)/Math.max(ticks-1,1))),$('ticks'));
  }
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
  const items=all.filter(matches);
  if(items.length!==queue.length||!items.length||items.some((f,i)=>f!==queue[i])){
    drawProfile(items);
  }
  queue=items;
  const index=queue.indexOf(current);
  const scrub=$('scrub');
  scrub.max=Math.max(1,queue.length);
  scrub.value=Math.max(index+1,1);
  scrub.style.setProperty('--percent',Math.max(index,0)/Math.max(queue.length-1,1)*100+'%');
  scrub.setAttribute('aria-valuetext',index<0?'Select a roof':(index+1)+' of '+queue.length+', '+current.id);
  scrub.disabled=$('next').disabled=$('prev').disabled=!queue.length;
  $('next').title=queue.length?'Next roof':'No roofs in this filter';
  $('queue').hidden=map.tool!=='select'||!all.length;
  if(!planning&&!all.length&&map.tool==='select')message('Draw a roof or export the boundary to prepare a mapping job.');
  if(all.length && approved+rejected===all.length && !current)message('Review complete. Use Export to save the approved outlines.');
}
function matches(f){
  const filter=$('filter').value,p=f.properties;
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
  if(f&&!current){overviewMode=map.mode;message('')}
  current=f??null;resumeAfter=null;
  if(focus||current)$('scroll').scrollTop=0;
  if(current)collapse(false);
  else if(compact.matches)collapse(true);
  if(current&&map.mode!=='draft'&&map.mode!=='overlay'){map.mode='draft';layers()}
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
function imageryMenu(){
  modal('Choose imagery');
  const use=name=>{$('dialog').close();setMap(name)};
  if(db.photo)item(map.autoSource?'Match each tracing source':'Project photo',()=>use('local'),map.autoSource?'Switch the background with the outlines.':db.credit||'Original image');
  item('Esri World Imagery',()=>use('esri'),'Current imagery for selecting an area and reviewing edits.');
  item('OpenStreetMap streets',()=>use('osm'),'Street map for orientation.');
  if(map.raster)item('Return to '+map.raster.info.title,()=>use('raster'));
  item('Use a local orthophoto',()=>{
    $('orthoFile').value='';$('orthoFile').click();
  },'Open an 8-bit RGB GeoTIFF on this device. The file stays local.');
  el('h3','Remote imagery');
  el('p','Use a public STAC catalog, collection, item or cloud optimized GeoTIFF.');
  const url=el('input','');url.placeholder='https://…/catalog.json';url.ariaLabel='Imagery URL';
  const go=()=>{if(url.value.trim())openImagery(url.value.trim())};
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
button('chooseSource',imageryMenu);
button('chooseBackground',()=>{$('layerPanel').hidePopover();imageryMenu()});
for(const k of ['attribution','captured','includeFile'])$(k).oninput=()=>dirty(true);
async function requestSource(area){
  if(map.base==='esri')return {imagery:{kind:'editor',title:'Esri World Imagery',usage:'Viewed in the editor. No imagery files included.'}};
  if(map.base!=='raster')return {};
  const layer=map.raster;
  const imagery=await layer.task(area);
  if(layer.file){
    imagery.date=$('captured').value||null;
    imagery.credit=$('attribution').value.trim();
    imagery.attached=$('includeFile').checked;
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
  $('phase').textContent=['Choose a boundary','Agent task','Review the draft'][n];
  if(n===1){
    $('size').textContent='≈ '+sizeLabel(db.boundary);
    const layer=map.base==='raster'?map.raster:null;
    $('photoDetails').hidden=!layer?.file;
    $('instructions').placeholder=withPhoto()?'Run two independent passes. Flag tin roofs under trees.':'Use imagery from 2023. Run two passes. Flag roofs under trees.';
    $('coverage').textContent=layer?.file?'Attach the original GeoTIFF to your agent or include it below.':layer?'The task links to '+layer.info.title+' for this area. Check coverage and usage rights.':withPhoto()
      ?'This task includes the open drone photo shown here, captured on 1 Aug 2022.'
      :map.base==='esri'?'Esri is the editor background. The task includes your boundary. The agent will need suitable imagery to trace.':'Your agent will look for suitable imagery. You can also give it a dated RGB GeoTIFF.';
  }
  if(n===2){
    $('copyPrompt').textContent='Copy prompt';
    $('prompt').textContent=prompt;
  }
  foldProject(false);
  $('project').scrollTop=0;
}
function withPhoto(){
  return db.photo===sample&&map.base==='local'&&covered(db.boundary);
}
function startArea({boundary,point,name,blank}={}){
  if(!flush())return;
  // Keep the mapper's chosen imagery when a GeoJSON supplies the boundary.
  const previous=boundary&&planning?map.base:null;
  const raster=previous==='raster'?map.raster:null;
  const local=boundary?previous==='local'&&db.photo===sample&&covered(boundary):!point&&!blank;
  const d={name:name||'New mapping area',draft:fc([]),references:[],boundary};
  if(local){
    d.photo=sample;
    d.credit=sample.credit;
    d.imageryURL=sample.url;
  }
  openData(d,null,true);
  if(db!==d)return;
  $('place').value=$('instructions').value='';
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
const placeCache=new Map();
let searchID=0;
$('search').onsubmit=async e=>{
  e.preventDefault();
  const q=$('place').value.trim(),dest=$('results'),id=++searchID;
  dest.replaceChildren();
  if(!q)return;
  try{
    const point=coordinates(q);
    if(point)return goToPlace(point,point.slice().reverse().map(v=>v.toFixed(5)).join(', '));
    if(/^https?:|^[\d\s.,+;-]+$/i.test(q))throw Error('Enter latitude, longitude or a map link with coordinates.');
    dest.textContent='Finding places…';
    let rows;
    try{
      if(!placeCache.has(q))placeCache.set(q,get('https://photon.komoot.io/api/?limit=5&q='+encodeURIComponent(q)));
      const response=await placeCache.get(q);
      rows=response.features;
    }catch{placeCache.delete(q);throw Error('Place search is unavailable. Paste latitude, longitude or import a GeoJSON boundary.')}
    if(id!==searchID||!planning)return;
    dest.replaceChildren();
    for(const result of rows){
      const p=result.properties, point=result.geometry.coordinates;
      if(Math.abs(point[0])>180||point[1]<-80||point[1]>84)continue;
      const name=[...new Set([p.name,p.city,p.state,p.country].filter(Boolean))].join(', ');
      el('button',name,dest).onclick=()=>goToPlace(point,name);
    }
    if(!dest.childElementCount)dest.textContent='No matches. Try a nearby place or latitude, longitude.';
    else{
      const link=el('a','Photon · © OpenStreetMap contributors',dest);
      link.href='https://www.openstreetmap.org/copyright';link.target='_blank';link.rel='noopener';
    }
  }catch(err){if(id===searchID)dest.textContent=err.message}
};
$('place').oninput=()=>{searchID++;$('results').replaceChildren()};
button('foldProject',()=>foldProject(!$('projectBody').hidden));
button('draw',()=>tool('area'));
button('redraw',()=>tool('area'));
button('resetArea',()=>startArea());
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
    const source=await requestSource(area);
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
button('setup',()=>{
  modal('Use your own agent');
  el('p','Use a coding agent that can inspect images, read files and run Python 3.11 or later. No account connection to Tandem is needed.');
  el('h3','1. Choose an area');
  el('p','Search for a place or paste latitude and longitude. Choose Imagery for Esri, a local orthophoto or a remote catalog. Draw the corners and choose Finish, or import a GeoJSON boundary.');
  el('h3','2. Give the agent the task');
  el('p','Add local context, a target date or preferred settings. Download the ZIP. In a chat, attach it and paste the prompt. In a terminal or IDE, unzip it and start the agent in that folder with the same prompt.');
  el('p','The lead agent uses SKILL.md to divide the area, coordinate tracers and review their work. If it cannot delegate, it runs the passes in sequence. It needs access to suitable imagery or a dated RGB GeoTIFF from you.');
  el('h3','3. Review the result');
  el('p','Open reviewed.tandem.json to check, reshape and approve each outline. Export GeoJSON for your mapping editor. Tandem does not upload to OpenStreetMap.');
  el('h3','Install from GitHub');
  el('p','Optional for repeat use. Run the command once in a terminal, then start a new agent session. The ZIP also works on its own.');
  const tabs=el('div','');tabs.id='installTabs';
  const cmd=el('pre','');cmd.id='setupCommand';
  const copy=el('button','Copy install command');copy.className='wide secondary';
  const options={'Codex':'.agents','Claude Code':'.claude'};
  for(const [agent,root] of Object.entries(options)){
    const tab=el('button',agent,tabs);
    tab.onclick=()=>{
      for(const b of tabs.children)b.setAttribute('aria-pressed',String(tab===b));
      cmd.textContent='git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/'+root+'/skills/osm-tandem"';
      copy.textContent='Copy install command';
    };
  }
  tabs.firstChild.click();
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(cmd.textContent);copy.textContent='Command copied'}
    catch{copy.textContent='Select the command above to copy it'}
  };
  el('h3','Customize the method');
  el('p','Edit SKILL.md inside a task or fork the repository to change the defaults for your team.');
  githubLinks();
});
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
        const a=el('a',p.title||row.id,dest);a.href=href;a.target='_blank';a.rel='noopener';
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
$('scrub').oninput=e=>{
  const roof=queue[Number(e.target.value)-1];
  if(roof)pick(roof,true);
};
$('scrub').onpointerup=()=>{
  const roof=queue[Number($('scrub').value)-1];
  if(roof && roof!==current)pick(roof,true);
};
$('track').onpointermove=e=>{
  const box=$('track').getBoundingClientRect();
  const i=Math.round((e.clientX-box.left)/box.width*(queue.length-1));
  const f=queue[i];
  $('track').title=f?'Roof '+f.id+' · '+area(f.geometry).toFixed(1)+' m²':'';
};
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
  if(map.autoSource&&['draft','ref','swipe','photo'].includes(b.dataset.view))setMap('local');
  map.mode=b.dataset.view;map.draw();
};
$('layer').onchange=e=>selectLayer(+e.target.value);
$('filter').onchange=()=>{resumeAfter=null;progress();next()};
$('frame').onchange=()=>map.draw();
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
      el('p','Add a comparison file under Layers → Add reference GeoJSON to see two sets of outlines side by side.',copy);
    }
  }else if(n===2){
    el('p','Select a draft outline or use the gold arrow below. Drag corners to adjust the shape, then approve or reject it.',copy);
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
  el('p','The gold button steps to the next roof. Drag the slider or use its arrow keys to visit a roof in the filtered queue. Taller bars indicate larger roof areas. On large maps a bar shows the largest roof in a group.');
  el('p','Drag corner handles, insert a point with a midpoint or right-click a corner to remove it. To split or merge, reject the old outlines and draw replacements. Changes return a roof to pending. Blue means approved and red means rejected.');
  el('p','Choose Map a new area to draw or import a boundary. Give the downloaded task to your agent and open its reviewed.tandem.json here. Add a comparison GeoJSON under Layers.');
  githubLinks();
  el('h3','Save and resume');
  el('p','Edits live in this tab. Save work downloads a JSON session with the photo, outlines, tags, notes and decisions. Reopen it with Open. Export downloads GeoJSON for GIS tools. The browser does not run agents or send edits to OSM.');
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
  examples=await get('../examples/index.json').catch(()=>[]);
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
  message('From the repository folder run python -m http.server 8000 --bind 127.0.0.1 and open http://127.0.0.1:8000/ui/');
}
