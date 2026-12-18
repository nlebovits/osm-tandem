import { getLanguage, initializeLanguage, locale, t } from './i18n.js';
import {differences,viewCase,decideCase,reviewLog,choiceKey} from './differences.js';
import {connect,philadelphia,isAerialPhoto} from './imagery.js';
import {setupOutput,resetOutput,expandOutput} from './output.js';
import {agentDialog,detectAgent,renderAgentLabels,watchRun} from './agent.js';
const home=[-57.96140737,-34.97559045];
import { ReviewMap, releaseFor, valid, rings, areaM2, xy } from './map.js';
import { sample, prompt, covered, sizeLabel, catalogURL, checkArea, makeTask } from './task.js';
const $=id=>document.getElementById(id);
// The full index also resolves bookmarks for archived comparisons.
const studies={
  rosario:['Rosario','Compare the agent’s draft with buildings mapped by OpenStreetMap contributors.'],
  'papa-francisco':['Papa Francisco','Choose 2023 to compare the roof estimate with ReNaBaP’s field count of buildings.'],
  pergamino:['Pergamino','Compare outlines drawn from satellite imagery with those drawn from drone photos.']
};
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
// Unique markers distinguish the saved state from another edit at the same undo depth.
let revision=Symbol(), savedRevision=revision;
function dirty(value){
  if(value)revision=Symbol();
  else savedRevision=revision;
  showDirty(revision!==savedRevision);
}
function showDirty(value){
  changed=value;
  $('save').classList.toggle('dirty',changed);
}
const fmt = n => n.toLocaleString(locale());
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
  if(!g||!['Polygon','MultiPolygon'].includes(g.type)||!rings(g).length)throw Error(t('Use GeoJSON polygons.'));
  for(const r of rings(g)){
    if(r.length<4||r[0].join()!==r.at(-1).join()||r.some(([x,y])=>!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>85.05))
      throw Error(t('Use closed WGS84 rings in longitude, latitude order.'));
  }
}
function checkCollection(collection,editable=false){
  if(collection?.type!=='FeatureCollection'||!Array.isArray(collection.features))throw Error(t('Expected a GeoJSON FeatureCollection.'));
  const ids=new Set();
  for(const [i,f] of collection.features.entries()){
    if(f.type!=='Feature')throw Error(t('Expected GeoJSON features.'));
    checkGeometry(f.geometry);
    if(!editable)continue;
    if(f.geometry.type!=='Polygon'||f.geometry.coordinates.length>1)throw Error(t('Drafts require simple Polygon roofs without holes. Add complex geometry as a reference layer instead.'));
    const p=f.properties??={};
    f.id=String(f.id??p.id??('roof-'+(i+1)));
    if(ids.has(f.id))throw Error(t('Duplicate ID {id}',{id:f.id}));
    ids.add(f.id);
    if(!valid(f.geometry.coordinates[0].slice(0,-1)))throw Error(t('Check roof {id} for invalid edges.',{id:f.id}));
    if(!statuses.includes(p.status))p.status='pending';
    p.uncertain=!!p.uncertain;
    if(!p.tags)p.tags={building:typeof p.building==='string'?p.building:'yes'};
    if(typeof p.tags!=='object'||Array.isArray(p.tags))throw Error(t('Expected a tags object.'));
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
  if(d.differenceReview){
    for(const entry of Object.values(d.differenceReview)){
      if(entry.parked)checkCollection(fc(entry.parked),true);
    }
  }
  d.references??=[];
  for(const l of d.references)checkCollection(l);
  if(d.photo){
    if(!/^data:image\/(jpeg|webp|png);base64,/.test(d.photo.data)||d.photo.corners?.length!==3||
       !d.photo.corners.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw Error(t('Invalid local image or corners.'));
  }
  return d;
}
function openData(data,entry=null,plan=false,fromRun=false) {
  if((changed||map.points.length)&&!confirm(t('Discard unsaved changes and open a different map?')))return;
  if(!fromRun)resetOutput();
  planning=plan;
  stopSearch();
  document.body.classList.toggle('planning',planning);
  $('project').hidden=!planning;
  db=data;current=null;prepareCases();
  $('edgeFilter').hidden=!db.references.some(r=>r.kind==='edge-proposals');
  resumeAfter=null;dirty(false);undo=[];tagsDirty=false;
  $('undo').disabled=true;$('filter').value='pending';$('frame').checked=$('footprints').checked=true;
  renderProjectLabels(entry);
  $('dialog').close();
  $('scroll').scrollTop=0;
  document.body.classList.remove('loading');
  collapse(compact.matches);
  message('');
  map.tool='select';
  map.load(db,entry);
  if(!map.autoSource&&!db.photo&&!planning)map.setBase('esri');
  overviewMode=map.mode;
  layers();
  tool('select');
  panel();
  history.replaceState(null,'',entry?'?example='+entry.group+'/'+entry.id:location.pathname);
}
let displayedEntry;
function renderProjectLabels(entry=displayedEntry){
  displayedEntry=entry;
  $('methodology').href='https://github.com/nlebovits/osm-tandem'+methodologyPath();
  document.title=planning?t('OSM Tandem · Map an area'):t('OSM Tandem · Footprint review');
  const generatedName=(planning&&db.name==='New mapping area')||['Coverage gaps','Agent draft'].includes(db.name);
  $('title').textContent=(generatedName?t(db.name):db.name)||t('Footprint review');
  const eyebrow=$('eyebrow');
  eyebrow.replaceChildren();
  eyebrow.hidden=!entry;
  if(entry){
    const place={
      rosario:'Rosario, Argentina',pergamino:'Pergamino, Argentina',
      'los-hornos':'Los Hornos, La Plata, Argentina','papa-francisco':'Merlo, Argentina',argentina:'Argentina'
    }[entry.group];
    el('span',place,eyebrow);
    let date=db.date;
    if(date && /^\d{4}-\d{2}-\d{2}$/.test(date))date=new Intl.DateTimeFormat(locale()==='es-AR'?'es-AR':'en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date));
    if(date)el('time',date,eyebrow).dateTime=db.date;
  }
  $('credit').replaceChildren();
  if((entry||planning)&&db.imageryURL?.startsWith('https://')){
    const link=el('a',db.credit.split(' · © OpenStreetMap')[0],$('credit'));link.href=db.imageryURL;link.target='_blank';link.rel='noopener';
  } else $('credit').textContent=db.credit||displaySource(db.source)||t('Local project');
  if(entry?.group==='rosario'){
    const a=el('a',' '+t('· © OpenStreetMap contributors (ODbL)'),$('credit'));a.href='https://www.openstreetmap.org/copyright';a.target='_blank';a.rel='noopener';
  }
  if(db.credit?.includes('CC-BY')||db.credit?.includes('CC BY')){
    const a=el('a',' '+t('· License'),$('credit'));a.href='https://creativecommons.org/licenses/'+(db.credit.includes('SA')?'by-sa':'by')+'/4.0/';a.target='_blank';a.rel='noopener';
  }
}
// The photo under the outlines can differ from the imagery used for tracing.
// Keep the study ID in saved sessions. Imported layers keep their own names.
function comparison(r,i){
  if(r.kind==='edge-proposals')return {name:t('Suggested edges'),tab:t('Suggested'),origin:t('Small adjustments supported by the target and at least two older images.')};
  if(r.kind==='wall-proposals')return {name:t('Suggested walls'),tab:t('Walls'),origin:t('Shared wall corrections for review. The original outlines are unchanged.')};
  if(r.kind==='comparison-pass'){
    const label=t(r.name==='First pass'?'First pass':'Other pass');
    return {name:label,tab:label,origin:t('Compare how each pass divides the same roof area.')};
  }
  if(r.kind==='structures')return {name:t('Structure candidates'),tab:t('Structures'),origin:t('Later review · structural candidates, including multipart outlines.')};
  if(r.kind==='planes')return {name:t('Roof planes'),tab:t('Planes'),origin:t('One structure can have several roof planes.')};
  const name=String(r.name||t('Layer {number}',{number:i+1}));
  const number=name.slice(-1);
  if(db.study==='rosario'){
    if(name==='OSM snapshot')return {name:t(name),tab:'OSM',origin:t('Buildings from OpenStreetMap contributors.')};
    if(name==='First pass')return {name:t(name),tab:t(name),origin:t('The first AI draft, before checks against older imagery.')};
  }
  if(db.study==='papa-francisco'&&/^\d{4} outlines$/.test(name)){
    const year=name.slice(0,4);
    return {name:t('{year} outlines',{year}),tab:year,origin:t('AI traces from {year} Esri satellite imagery.',{year})};
  }
  if(['pergamino','argentina'].includes(db.study)){
    if(/^Aerial read [12]$/.test(name)){
      const drone=db.credit?.includes('OpenAerialMap');
      const tab=t(drone?'Drone {number}':'Aerial {number}',{number});
      return {tab,name:t('{layer} · AI trace',{layer:tab}),photo:drone?'drone':'aerial',origin:drone
        ?t('AI trace · OpenAerialMap drone')
        :t('AI trace · IGN aerial photo')};
    }
    if(/^Standard [12]$/.test(name))return {name:t('Satellite {number} · Original instructions',{number}),tab:t('Standard {number}',{number}),origin:t('AI traces from Esri satellite imagery using the original instructions.')};
    if(/^Before [12]$/.test(name))return {name:t('Satellite {number} · Before review',{number}),tab:t('Before {number}',{number}),origin:t('AI traces from Esri satellite imagery before historical review.')};
    if(name==='Satellite run 2')return {name:t('Satellite 2 · AI trace'),tab:t('Run 2'),origin:t('A second AI reading of the same Esri satellite imagery.')};
  }
  return {name,tab:t('Imported'),origin:t('Read-only comparison from {name}.',{name})};
}
const displaySource = source => ['Imported GeoJSON','No imagery available for tracing'].includes(source) ? t(source) : source;
function displayDescription(data){
  const description=data.description||'';
  if(!data.study)return description;
  if(data.study==='papa-francisco'&&data.evidence?.renabapBuildings){
    return t('Historical review estimated {roofs} roofs. ReNaBaP counted {buildings} buildings on site in 2023. One building can have several roofs.',{roofs:data.reviewedRoofs,buildings:data.evidence.renabapBuildings});
  }
  const counts=/^(\d+) original outlines\. Historical review estimated (\d+) roofs across groups\. Group counts can change without enough evidence to redraw individual boundaries\.$/.exec(description);
  if(counts)return t('{original} original outlines. Historical review estimated {historical} roofs across groups. Group counts can change without enough evidence to redraw individual boundaries.',{original:counts[1],historical:counts[2]});
  const dates=/^Run 1 after historical review\. Other dates: (.+?)\. (NDVI [\d-]+\.|No NDVI\.) Photo aligned to the satellite grid\. Outlines extend past the 60 m frame\.$/.exec(description);
  if(dates)return t('Run 1 after historical review. Other dates: {dates}. {ndvi} Photo aligned to the satellite grid. Outlines extend past the 60 m frame.',{dates:dates[1],ndvi:dates[2]==='No NDVI.'?t(dates[2]):dates[2]});
  return t(description);
}
function sources(active){
  const draft=db.study==='papa-francisco'?t('Original traces'):db.study?t('AI draft'):t('Draft');
  const draftTab=active?.photo?t('Satellite'):draft;
  const date=String(db.date||'').slice(0,4);
  const description=map.autoSource&&map.base!=='local'?t('Custom background. Choose Match each tracing source in Layers to restore the original views.')
    :db.study==='rosario'&&releaseFor(db.source)?(db.references[map.layer]?.kind==='edge-proposals'
      ?t('Suggested changes on {n} outlines. Use the review filter to inspect them.',{n:db.references[map.layer].changed})
      :db.references[map.layer]?.name==='OSM snapshot'?t('OSM uses the 2022 IGN photo. The draft uses the January 2024 satellite image.'):t('Both passes used Esri satellite imagery.'))
    :db.study==='rosario'?t('OSM uses the 2022 IGN photo. The AI draft uses a current Esri preview, which may differ from 2024.')
    :db.study==='papa-francisco'||db.study==='los-hornos'?displayDescription(db)
    :map.autoSource&&active?.photo?t(active.photo==='drone'?'Swipe compares the drone photo with the coarser Esri image. Overlay uses Esri.':'Swipe compares the aerial photo with the coarser Esri image. Overlay uses Esri.')
    :map.autoSource?t('Both passes used Esri satellite imagery.'):displayDescription(db);

  $('refName').textContent=active?(active.tab===t('Imported')?short(active.name,18):active.tab):'';
  $('draftName').textContent=draftTab;
  $('refLabel').dataset.name=active?.tab||'';
  $('draftLabel').dataset.name=map.autoSource&&map.base==='local'&&active?.photo?t('Esri satellite'):draftTab;
  $('refSource').hidden=!active;
  $('refSource').textContent=active?.origin||'';
  $('draftSource').textContent=db.study?t('AI trace · Esri satellite {year}',{year:date}):displaySource(db.source)||t('Editable draft');
  const evidence=db.evidence;
  $('description').textContent=description;
  $('sources').hidden=!evidence||(!db.study&&!Array.isArray(evidence.activity)&&!evidence.outlineGroups&&!evidence.shiftWarnings?.length&&!db.references.some(r=>r.kind==='wall-proposals'));
  if(db.study&&evidence?.weak?.length){
    $('description').textContent+=' '+t('Weak alignment on {dates}.',{dates:evidence.weak.join(', ')});
  }
  if(!db.study&&evidence&&Array.isArray(evidence.history)){
    const dates=evidence.history.join(', ')||t('none reported');
    $('description').textContent=t('History')+' · '+dates+'\nNDVI · '+(evidence.ndviDate||t('none reported'))+'\n'+displayDescription(db);
  }
  $('refView').textContent=active?.tab||t('Comparison');
  $('refView').title=t('Show only the comparison outlines.')+' '+(active?.origin||'');
  $('draftView').textContent=draftTab;
  $('draftView').title=t('Show only the editable draft.')+' '+$('draftSource').textContent;
}
function selectLayer(i){
  map.layer=i;
  if(['edge-proposals','wall-proposals','comparison-pass'].includes(db.references[i]?.kind))map.mode='overlay';
  if(map.mode==='draft')map.mode='swipe';
  layers();
  if(current)renderReviewLabels();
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
async function loadExample(entry,signal) {
  try {
    const d=await get('../examples/'+entry.file,signal);
    if(d.photo){
      const res=await fetch('../examples/'+d.photo.file,{signal});
      if(!res.ok)throw Error(t('Missing local photo.'));
      const blob=await res.blob();d.photo.data=await new Promise((ok,fail)=>{
        const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(blob);
      });
      delete d.photo.file;
    }
    if(signal?.aborted)return;
    d.study=entry.group;
    if(d.study==='pergamino'){
      const groups=await get('../examples/pergamino-differences.json',signal);
      d.evidence.outlineGroups=groups[entry.id]||[];
    }
    const data=normalize(d,entry.name);
    openData(data,entry);
    return db===data;
  } catch(e){
    if(signal?.aborted)return;
    document.body.classList.remove('loading');
    alert(t('Cannot open this example. {detail}',{detail:e.message}));
  }
}
async function get(path,signal) {
  const response=await fetch(path,{signal});
  if(!response.ok)throw Error(t('Could not load {path}',{path}));
  return response.json();
}
let exampleRequest;
function catalog(){
  const group=$('examplePlace');
  group.replaceChildren();
  for(const [key,[name]] of Object.entries(studies)){
    if(examples.some(e=>e.group===key))group.add(new Option(name,key));
  }
  group.hidden=!group.length;
  if(displayedEntry&&Object.hasOwn(studies,displayedEntry.group))group.value=displayedEntry.group;
  group.onchange=showExamples;
  showExamples();
}
function showExamples(){
  exampleRequest?.abort();
  const key=$('examplePlace').value,list=$('exampleList');
  list.replaceChildren();
  list.scrollTop=0;
  $('exampleNote').textContent=key?t(studies[key][1]):t('Example maps are unavailable. You can still map an area or open a draft.');
  const maps=examples.filter(e=>e.group===key);
  if(key==='rosario')maps.sort((a,b)=>Number(a.id)-Number(b.id));
  for(const entry of maps){
    const b=el('button',entry.name,list);
    if(entry===displayedEntry)b.setAttribute('aria-current','true');
    b.onclick=async()=>{
      if(entry===displayedEntry)return tour.hidePopover();
      if(!flush())return;
      exampleRequest?.abort();
      const request=exampleRequest=new AbortController();
      b.disabled=true;
      const opened=await loadExample(entry,request.signal);
      b.disabled=false;
      if(opened){
        tour.hidePopover();
        offerTour();
      }
    };
  }
}
function checkpoint(change) {
  const before=revision;
  undo.push(()=>{change();revision=before;showDirty(revision!==savedRevision)});if(undo.length>80)undo.shift();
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
// Case navigation stays separate from the per-footprint approval queue.
let cases=[],caseIndex=-1,priorView=null,storageKey=null,restore=null;
function prepareCases(){
  caseIndex=-1;priorView=null;storageKey=restore=null;
  $('restoreChoices').hidden=$('difference').hidden=true;
  cases=differences(db);
  if(!cases.length||db.differenceReview||db.draft.features.some(f=>f.properties.status!=='pending'))return;
  const session=db;
  choiceKey(db,cases).then(key=>{
    if(!key||session!==db)return;
    storageKey=key;
    if(db.differenceReview){cacheChoices();return}
    if(undo.length)return;
    const found=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(found)&&found.length===cases.length&&found.some(Boolean)
       &&found.every(v=>v===null||['a','b','unsure'].includes(v))){
      restore=found;
      $('restoreChoices').hidden=false;
    }
  }).catch(()=>{storageKey=null});
}
function cacheChoices(){
  if(!storageKey)return;
  const values=cases.map(c=>db.differenceReview?.[c.index]?.choice??null);
  try{
    if(values.some(Boolean))localStorage.setItem(storageKey,JSON.stringify(values));
    else localStorage.removeItem(storageKey);
  }catch{storageKey=null}
}
function updateDifferences(){
  const open=cases.filter(c=>!['a','b'].includes(db.differenceReview?.[c.index]?.choice));
  $('differences').hidden=!cases.length;
  $('differences').textContent=open.length?t('Review differences · {count}',{count:fmt(open.length)}):t('Revisit choices');
  $('restoreChoices').hidden=!restore||!!db.differenceReview||undo.length>0;
  return open.length;
}
function renderDifference(){
  if(caseIndex<0)return;
  const c=cases[caseIndex];
  const v=viewCase(db,c);
  const first=db.references[c.layer]?.name==='First pass';
  const sample=db.study==='pergamino';
  const aLabel=t(sample?'Run 1':first?'Revised':'Pass A');
  const bLabel=t(sample?'Run 2':first?'First pass':'Pass B');
  const count=(n,name)=>c.a.length===c.b.length?name:
    !n?t('No roof'):n===1?t('1 roof'):t('{count} roofs',{count:fmt(n)});
  $('casePosition').parentElement.hidden=cases.length===1;
  $('casePosition').textContent=t('Case {index} of {count}',{index:fmt(caseIndex+1),count:fmt(cases.length)});
  $('panelLabel').textContent=t('Compare traces');
  $('caseQuestion').textContent=t(!c.a.length?'Possible missing roof':!c.b.length?'Is this a roof?':
    c.a.length===c.b.length?'Which outline fits?':'One roof or several?');
  const question=!c.a.length||!c.b.length?'Check for an eave or a cast shadow. Rule out vehicles and stored materials.':
    c.a.length===c.b.length?'Follow the eaves. Check for shadows and open yards.':
    'Look for a gap, separate eaves or a wall shadow.';
  $('caseHint').textContent=t(question)+(sample&&map.base==='local'&&db.photo?' '+t('Satellite outlines on the drone photo.'):'');
  const [left,right,unsure]=$('caseOptions').children;
  // Match the left and right sides of Swipe, including in the keyboard order.
  left.textContent=count(c.b.length,bLabel);
  right.textContent=count(c.a.length,aLabel);
  left.disabled=!v.canUseOther;
  for(const btn of [left,right,unsure])btn.setAttribute('aria-pressed',String(btn.dataset.side===v.choice));
  $('caseStatus').textContent=t(!v.canUseOther?'Complex outline. Inspect it and draw any changes manually.':
    v.choice==='unsure'?'Still open. You can come back to this case.':
    !v.choice?'Choose what to keep in the draft. Each roof still needs approval.':
    !v.active.length?'Omitted from the draft. You can reverse this choice.':
    v.active.every(f=>f.properties.status==='pending')?'In the draft, awaiting approval.':'In the draft. Review individual decisions in the editor.');
  $('caseEdit').hidden=!v.active.length;
  $('draftView').textContent=$('draftLabel').dataset.name=aLabel;
  $('refView').textContent=$('refLabel').dataset.name=bLabel;
  $('draftView').title=aLabel;
  $('refView').title=bLabel;
  const geometry={type:'MultiPolygon',coordinates:[...v.a,...v.b].flatMap(f=>
    f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates)};
  map.difference={a:v.a,b:v.b,geometry};
  map.draw();
}
function openDifference(n){
  if(!cases.length||!flush()||map.tool!=='select')return;
  message('');
  if(caseIndex<0){
    priorView={layer:map.layer,mode:map.mode,footprints:$('footprints').checked};
    current=map.selection=resumeAfter=null;
    $('footprints').checked=true;
    map.mode='overlay';
  }
  if(!['swipe','overlay'].includes(map.mode))map.mode='overlay';
  caseIndex=(n+cases.length)%cases.length;
  const c=cases[caseIndex];
  if(c.layer>=0)map.layer=c.layer;
  collapse(false);layers();panel();
  map.fit(map.difference.geometry,true);
}
function closeDifference(){
  if(caseIndex<0)return;
  map.layer=priorView.layer;map.mode=priorView.mode;
  $('footprints').checked=priorView.footprints;
  caseIndex=-1;map.difference=null;priorView=null;
  layers();panel();
}
button('differences',()=>{
  const next=cases.findIndex(c=>!db.differenceReview?.[c.index]?.choice);
  const unsure=cases.findIndex(c=>db.differenceReview?.[c.index]?.choice==='unsure');
  openDifference(next>=0?next:Math.max(0,unsure));
});
button('caseNext',()=>openDifference(caseIndex+1));
button('casePrev',()=>openDifference(caseIndex-1));
button('caseEdit',()=>{
  const first=viewCase(db,cases[caseIndex]).active[0];
  closeDifference();map.mode='draft';$('filter').value='pending';pick(first,true);
});
function chooseTraces(choices){
  const undoChoices=[];
  try{
    for(const [c,choice] of choices)undoChoices.push(decideCase(db,c,choice));
  }catch{
    for(const cancel of undoChoices.reverse())cancel();
    return message(t('Check these outlines manually. The draft is unchanged.'));
  }
  const at=caseIndex;
  checkpoint(()=>{
    for(const cancel of undoChoices.reverse())cancel();
    current=null;
    if(at>=0)openDifference(at);
    cacheChoices();
  });
  restore=null;resumeAfter=null;cacheChoices();panel();
}
for(const btn of $('caseOptions').children)btn.onclick=()=>{
  const c=cases[caseIndex],v=viewCase(db,c),choice=btn.dataset.side;
  if(choice===v.choice)return;
  if(v.active.some(f=>f.properties.status!=='pending')&&
    !confirm(t('This will reopen reviewed roofs in this group. Continue?')))return;
  chooseTraces([[c,choice]]);
};
button('restoreChoices',()=>{
  if(!restore||undo.length||db.differenceReview)return;
  chooseTraces(cases.map((c,i)=>[c,restore[i]]).filter(([,choice])=>choice));
});

function progress(){
  const unresolved=updateDifferences();
  const all=db.draft.features;
  const approved=all.filter(f=>f.properties.status==='accepted').length;
  const rejected=all.filter(f=>f.properties.status==='rejected').length;
  const uncertain=all.filter(f=>f.properties.uncertain).length;
  $('progress').textContent=fmt(approved+rejected)+' / '+fmt(all.length);
  $('draftCount').textContent=fmt(all.length);
  $('uncCount').textContent=fmt(uncertain);
  $('flagged').textContent=uncertain?t('Review {count} flagged',{count:fmt(uncertain)}):t('No flagged outlines');
  $('flagged').disabled=!uncertain;
  $('flagged').title=t('Review uncertain outlines');
  $('approvedLabel').dataset.count=approved;
  $('rejectedLabel').dataset.count=rejected;
  $('done').max=Math.max(1,all.length);
  $('done').value=approved+rejected;
  queue=all.filter(matches);
  $('next').disabled=$('prev').disabled=!queue.length;
  $('next').firstChild.textContent=queue.length?t('Next'):t('None');
  $('next').ariaLabel=queue.length?t('Next roof'):t('No roofs in this filter');
  $('next').title=queue.length?t('Next roof'):t('No roofs in this filter');
  $('queue').hidden=caseIndex>=0||map.tool!=='select'||!all.length;
  if(!planning&&!all.length&&!cases.length&&map.tool==='select')message(t('No outlines. Check the imagery and use Draw roof to add buildings.'));
  if(!unresolved && all.length && approved+rejected===all.length && !current)message(t('Review complete. Use Export to save the approved outlines.'));
}
function matches(f){
  const filter=$('filter').value,p=f.properties;
  if(filter==='edges')return !!f.properties.edgeMoves?.length;
  return filter==='all'||(filter==='flagged'?p.uncertain:p.status===filter);
}
function next(direction=1,auto=false) {
  if(caseIndex>=0)return openDifference(caseIndex+direction);
  // Rank flagged cases without reordering the draft or the regular queue.
  const draft=db.draft.features;
  const all=$('filter').value==='flagged'
    ?[...draft].sort((a,b)=>(a.properties.reviewPriority??3)-(b.properties.reviewPriority??3))
    :draft;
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
  const kind=db.references[map.layer]?.kind;
  if(current&&(kind==='wall-proposals'||kind==='comparison-pass'||kind==='edge-proposals'&&current.properties.edgeMoves?.length)){map.mode='overlay';layers()}
  else if(current&&map.mode!=='draft'&&map.mode!=='overlay'){map.mode='draft';layers()}
  if(current&&focus)map.fit(current.geometry,true);
  else if(current)map.reveal(current.geometry);
  panel();
}
function tagRow(k='',v=''){
  const row=el('div','',$('tags'));
  const a=el('input','',row),b=el('input','',row);
  a.value=k;b.value=v;
  a.oninput=b.oninput=()=>{tagsDirty=true};
  const remove=el('button','×',row);remove.onclick=()=>{row.remove();tagsDirty=true};
  renderTagLabels(row);
}
function renderTagLabels(row){
  const [key,value,remove]=row.children;
  key.placeholder=t('Key');value.placeholder=t('Value');key.ariaLabel=t('Tag key');value.ariaLabel=t('Tag value');
  remove.ariaLabel=t('Remove tag');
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
      message(t('Finish each tag, using each key only once.'));return false;
    }
    tags[key]=value;
  }
  record(current);const p=current.properties;
  p.tags=tags;p.reviewNote=note;p.status='pending';tagsDirty=false;
  showStatus('pending');message('');progress();map.draw();return true;
}
function showStatus(status){
  const pending=status==='pending';
  const label=({accepted:'Approved',pending:'Pending',rejected:'Rejected'})[status];
  $('status').textContent=getLanguage()==='es'?t(label+' roof'):label;
  $('hold').textContent=pending?t('Return to queue'):t('Mark pending');
  $('hold').title=pending?t('Keep this roof pending and go back to the map'):t('Undo this decision and return to the pending queue');
}
// A proposal applies only to the exact outline the agent reviewed.
function edgeChange(){
  if(!current)return null;
  const active=db.references[map.layer];
  const layer=active?.kind==='wall-proposals'?active
    :current.properties.edgeMoves?.length?db.references.find(r=>r.kind==='edge-proposals'):null;
  if(!layer)return null;
  const alt=layer.features.find(f=>f.id===current.id);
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
  $('inspection').hidden=!current;
  $('overview').hidden=!current&&caseIndex<0;
  $('context').hidden=!!current||caseIndex>=0;
  $('difference').hidden=caseIndex<0;
  renderReviewLabels();
  $('summary').classList.toggle('editing',!!current||caseIndex>=0);
  if(!current)return;
  const p=current.properties;
  $('notes').value=p.reviewNote||'';$('flag').checked=p.uncertain;
  $('tags').replaceChildren();for(const [k,v] of Object.entries(p.tags))tagRow(k,v);
}
function renderReviewLabels(){
  if(caseIndex>=0)return renderDifference();
  $('panelLabel').textContent=current?t('Roof review'):t('Footprint review');
  if(!current)return;
  const p=current.properties;
  $('roofID').textContent=t('Roof {id}',{id:current.id});
  $('areaValue').textContent=area(current.geometry).toLocaleString(locale(),{minimumFractionDigits:1,maximumFractionDigits:1})+' m²';
  const note=getLanguage()==='es'&&p.noteEs?p.noteEs:current.id.startsWith('manual-')&&p.note==='Drawn during review.'?t(p.note):p.note;
  const flags=Array.isArray(p.flags)?p.flags.map(flag=>{
    if(typeof flag!=='string')return '';
    if(flag.startsWith('Overlaps '))return t('Overlaps {id}',{id:flag.slice(9)});
    return ['Touches image edge','Partial tile coverage'].includes(flag)?t(flag):flag;
  }):[];
  $('evidence').textContent=[note,...flags].filter(Boolean).join(' · ')||t('Check corners, shared edges and neighboring roofs.');
  const facts=[];
  const group=db.reviewGroups?.[p.review_group];
  if(group){
    const reason={stable:'Stable',change:'Change over time',unclear:'Unclear',continuous:'Continuous roof',separate:'Separate roofs',false:'False detection',missed:'Missed roof'}[group.evidence];
    facts.push(t('Group {id} · {original} outlines · {count} estimated roofs',{id:p.review_group,...group}));
    if(reason)facts.push(t(reason));
    if(group.unresolved)facts.push(t('Unresolved'));
  }
  if(p.structure_ids)facts.push(t('Later review · {structures} · {planes} roof planes',{structures:p.structure_ids.join(', ')||t('Withheld'),planes:p.plane_count}));
  if(p.structure_review)facts.push(t('Needs structural review'));
  if(p.action&&db.study==='rosario'){
    const action={keep:'Kept',add:'Added',flag:'Flagged for review',merge:'Merged',split:'Split',redraw:'Redrawn'}[p.action];
    if(action)facts.push([t(action),p.decision,p.source_ids].filter(Boolean).join(' · '));
  }
  if(p.edgeMoves?.length)facts.push(t('Suggested shifts · {cm} cm',{cm:p.edgeMoves.map(m=>Math.round(Math.abs(m.offset_m)*100)).join(', ')}));
  if(db.study==='los-hornos'&&p.cell){
    const num=v=>Number.isFinite(v)?v.toLocaleString(locale(),{maximumFractionDigits:3}):'–';
    facts.push(t('Section {cell} · NDVI {value}',{cell:p.cell,value:num(p.ndvi)}),
      t('Shadow contrast {side} · adjusted {adjusted}',{side:num(p.shadow_side),adjusted:num(p.shadow_adj)}));
  }
  $('measurements').hidden=!facts.length;
  $('measurements').textContent=facts.join('\n');
  const move=edgeChange();
  $('applyEdges').hidden=!move;
  if(move)$('applyEdges').textContent=move.restore?t('Restore original edges'):db.references[map.layer]?.kind==='wall-proposals'?t('Use suggested wall'):t('Use suggested edges');
  showStatus(p.status);
}
function decide(status) {
  if(!current||!flush())return;
  if(status==='accepted'&&!current.properties.tags.building)return message(t('Confirm a building tag before approval.'));
  record(current);current.properties.status=status;
  if($('filter').value==='pending')next(1,true);
  else panel();
}
function reshape(v) {
  if(!flush())return;
  if(!valid(v))return message(t('That edit would create a crossing, repeated vertex or empty roof.'));
  message('');record(current);current.geometry=polygon(v);current.properties.status='pending';panel();
}
function tool(t){
  if(!flush())return;
  document.body.classList.toggle('drawing',t!=='select');
  map.tool=t;map.points=[];$('undo').disabled=!undo.length;message('');
  for(const k of ['select','trace','area'])$(k).setAttribute('aria-pressed',String(t===k));
  $('tip').hidden=t==='select';
  $('queue').hidden=caseIndex>=0||t!=='select'||!db.draft.features.length;
  if(t!=='select')collapse(true);
  if(t==='trace')$('footprints').checked=true;
  renderDrawingTip();
  map.el.style.cursor=t==='select'?'grab':'crosshair';
  if(t!=='select'){current=null;map.mode='draft';layers();panel()}
  map.draw();
}
function renderDrawingTip(){
  $('tip').querySelector('span').textContent=t(map.tool==='area'?'Boundary · Click corners, then Finish.':'Roof · Click corners, then Finish.');
}
function finish(){
  const pts=map.points;
  if(!valid(pts))return message(t('Use at least three corners with no crossed edges.'));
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
    message(t('Boundary saved. Choose Export to download it.'));
  }else if(map.tool==='trace'){
    const f={type:'Feature',id:'manual-'+Date.now(),geometry:polygon(pts),properties:{status:'pending',uncertain:false,tags:{building:'yes'},note:'Drawn during review.'}};
    const features=db.draft.features;
    checkpoint(()=>{features.pop();current=null});
    features.push(f);tool('select');pick(f);
  }
}
function undoLast(){
  if(caseIndex>=0){
    if(!undo.length)return;
    closeDifference();
  }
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
  download('review.tandem.json',db);dirty(false);message(t('JSON session downloaded. Use Open to resume your review.'));
}
function exportMenu(){
  if(!flush())return;
  modal(t('Export locally'));
  const approved=db.draft.features.filter(f=>f.properties.status==='accepted');
  el('p',t('{count} approved out of {total}. Check for duplicate or intersecting buildings against current OSM data. No changes are sent to OSM.',{count:fmt(approved.length),total:fmt(db.draft.features.length)}));
  item(t('Approved GeoJSON'),()=>download('approved.geojson',fc(approved.map(f=>({type:'Feature',geometry:f.geometry,properties:f.properties.tags})))),t('Only approved polygons and their OSM tags.')).disabled=!approved.length;
  if(cases.length)item(t('Review decisions'),()=>download('decisions.json',{date:db.date,name:db.name,cases:reviewLog(db,cases)}),t('Your choices and unresolved cases, with both sets of IDs.'));
  item(t('Review GeoJSON'),()=>download('review.geojson',db.draft),t('Every draft with decisions, flags and notes.'));
  item(t('Boundary GeoJSON'),()=>download('boundary.geojson',fc([{type:'Feature',geometry:db.boundary,properties:{name:db.name}}])),t('Use this area with the preparation script.')).disabled=!db.boundary;
  item(t('Save complete session'),()=>{$('dialog').close();save()},t('Download a JSON file with the photo, outlines and review decisions.'));
}
function file(kind){
  $('file').value='';
  $('file').onchange=async()=>{
    try{
      const f=$('file').files[0];if(!f)return;
      let data;
      const text=await f.text();
      try{data=JSON.parse(text)}
      catch{throw Error(t('This file does not contain valid JSON.'))}
      if(kind==='ref'){
        checkCollection(data);
        const previous=map.layer, mode=map.mode;
        checkpoint(()=>{db.references.pop();map.layer=previous;map.mode=mode;layers()});
        db.references.push({...data,name:f.name});
        map.layer=db.references.length-1;map.mode='swipe';layers();return;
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
  renderImageryLabels();
  if(planning&&db.boundary&&!$('prepare').hidden)planStep(1);
  if(!planning){layers();renderDifference()}
  map.draw();
}
function displayImagery(info){
  return info.kind==='cog'?t('Remote GeoTIFF'):info.title;
}
function renderImageryLabels(){
  const raster=map.raster?.info;
  $('activeMap').textContent=({local:map.autoSource?t('Match each tracing source'):db.photo?t('Drone photo'):t('No background'),osm:t('OSM streets'),esri:'Esri World Imagery',raster:raster&&displayImagery(raster)})[map.base];
  if(map.base==='raster')$('imageryCredit').textContent=displayImagery(raster)+(raster.license?' · '+(raster.license==='unspecified'?t(raster.license):raster.license):'');
}
function useFile(){
  $('orthoFile').value='';$('orthoFile').click();
}
function imageryMenu(){
  modal(t('Choose imagery'));
  const use=name=>{$('dialog').close();setMap(name)};
  if(db.photo||map.autoSource)item(map.autoSource?t('Match each tracing source'):t('Project photo'),()=>use('local'),map.autoSource?t('Switch the background with the outlines.'):db.credit||t('Original image'));
  item('Esri World Imagery',()=>use('esri'),t('Current imagery for selecting an area and reviewing edits.'));
  item(t('OpenStreetMap streets'),()=>use('osm'),t('Street map for orientation.'));
  if(map.raster)item(t('Return to {source}',{source:displayImagery(map.raster.info)}),()=>use('raster'));
  item(t('Open GeoTIFF'),useFile,t('Choose a local 8-bit RGB orthophoto.'));
  item(t('Add imagery URL'),remoteMenu,t('Open a cloud optimized GeoTIFF or a STAC catalog.'));
  if(planning&&!db.boundary)item(t('Try the Pergamino drone photo'),()=>startArea({demo:true}),t('OpenAerialMap · 1 Aug 2022 · includes a sample for tracing.'));
}
function remoteMenu(){
  modal(t('Add imagery URL'));
  el('p',t('Paste a public HTTPS link to a cloud optimized GeoTIFF or a STAC catalog, collection or item.'));
  const url=el('input','');url.placeholder='https://…/catalog.json';url.ariaLabel=t('Imagery URL');
  url.focus();
  const go=()=>{if(url.value.trim())openImagery(url.value.trim());else url.focus()};
  url.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}};
  item(t('Connect to imagery'),go);
  item(t('Try Philadelphia aerial imagery'),()=>openImagery(philadelphia),t('Source Cooperative · 2024 and 2025'));
}
async function openImagery(input,root){
  modal(t('Opening imagery'));
  const progress=el('p',t('Reading the image metadata…'));
  try{
    const source=await connect(input,root);
    if(!progress.isConnected||!$('dialog').open)return;
    if(source.children){
      modal(source.title||t('Choose a collection'));
      el('p',t('Select a collection to load its imagery index.'));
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
    if(source.info.kind==='stac')message(t('{count} images indexed. Only visible areas load.',{count:fmt(source.items.length)}));
  }catch(e){
    if(!progress.isConnected)return;
    $('modalTitle').textContent=t('Could not open imagery');
    progress.textContent=e.message;
    item(t('Choose another source'),imageryMenu);
  }
}
$('orthoFile').onchange=e=>{const f=e.target.files[0];if(f)openImagery(f)};
button('pickSource',imageryMenu);
button('layerFile',()=>{$('layerPanel').hidePopover();useFile()});
button('layerURL',()=>{$('layerPanel').hidePopover();remoteMenu()});
button('layerBoundary',()=>{$('layerPanel').hidePopover();file('boundary')});
button('aerialSearch',flights);
button('chooseSource',imageryMenu);
button('chooseBackground',()=>{$('layerPanel').hidePopover();imageryMenu()});
for(const k of ['attribution','captured','includeFile'])$(k).oninput=()=>dirty(true);
async function requestSource(area,attach=false){
  if(map.base==='esri'){
    const view=await map.currentView(area);
    if(!view?.viewImage?.size)throw Error(t('No image attached. Fit the boundary, wait for the imagery to load and retry, or choose another image.'));
    return view;
  }
  if(map.base==='local'&&db.photo===sample&&!withPhoto())throw Error(t('The boundary extends beyond the sample photo. Redraw it or choose another image.'));
  if(map.base!=='raster')return {};
  const layer=map.raster;
  const imagery=await layer.task(area);
  if(layer.file){
    imagery.date=$('captured').value||null;
    imagery.credit=$('attribution').value.trim();
    imagery.attached=attach||$('includeFile').checked;
    if(imagery.attached&&layer.file.size>2000000000)throw Error(t('Attach this large file separately or crop it to the neighborhood first.'));
    if(imagery.attached)return {imagery,file:layer.file};
  }
  return {imagery};
}
function foldProject(folded){
  $('projectBody').hidden=folded;
  $('foldProject').setAttribute('aria-expanded',String(!folded));
  $('foldProject').ariaLabel=folded?t('Expand task'):t('Collapse task');
}
let projectStep=0;
function planStep(n){
  projectStep=n;
  promptCopied=false;
  for(const [i,name] of ['locate','prepare','handoff'].entries()){
    $(name).hidden=n!==i;
    const li=$('steps').children[i];
    if(n===i)li.setAttribute('aria-current','step');
    else li.removeAttribute('aria-current');
  }
  renderPlanLabels(n);
  foldProject(false);
  $('project').scrollTop=0;
}
function renderPlanLabels(n){
  $('taskHeading').textContent=[t('Map an area'),t('Map buildings'),t('Give the ZIP to your agent')][n];
  $('openDraft').hidden=n===2;
  $('phase').textContent=[t('New project'),t('Agent task'),t('Send to agent')][n];
  if(n===1){
    $('size').textContent='≈ '+sizeLabel(db.boundary);
    const layer=map.base==='raster'?map.raster:null;
    $('photoDetails').hidden=$('includeLabel').hidden=!layer?.file;
    $('instructions').placeholder=withPhoto()?t('Run two independent passes. Flag tin roofs under trees.'):t('Use imagery from 2023. Run two passes. Flag roofs under trees.');
    $('coverage').textContent=layer?.file?t('Local imagery · {source}',{source:displayImagery(layer.info)})
      :layer?t('Using {source}. Check coverage and permissions.',{source:displayImagery(layer.info)})
      :withPhoto()?t('Pergamino · OpenAerialMap drone photo from 1 Aug 2022.')
      :map.base==='esri'?t('The agent compares the current Esri view with other available imagery.'):t('Your agent will check available imagery for this area.');
  }
  if(n===2){
    $('copyPrompt').textContent=t(promptCopied?'Prompt copied':'Copy prompt');
    $('prompt').textContent=t(prompt);
  }
  $('buildTask').textContent=t($('buildTask').disabled?'Preparing ZIP…':'Download agent task');
}
let promptCopied=false;
function withPhoto(){
  return !!db.boundary&&db.photo===sample&&map.base==='local'&&covered(db.boundary);
}
function evidenceFiles(){
  const files=[];
  for(const kind of ['history','ndvi']){
    const dates=$(kind+'Dates').querySelectorAll('input');
    for(const [i,blob] of Array.from($(kind+'File').files).entries()){
      if(!dates[i]?.value)throw Error(t('Add the capture date for {file}.',{file:blob.name}));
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
  if(!boundary&&!point&&!blank&&!demo)point=home;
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
  if(point){
    map.startPoint=point;
  }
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
  if(!(lat>=-80&&lat<=84&&Math.abs(lon)<=180))throw Error(t('Use latitude, longitude between 80° S and 84° N.'));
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
  {point:home,name:'Ex Club Planeadores, Los Hornos, La Plata, Argentina',also:'ex club de planeadores club ex planeadores los hornos buenos aires argentina'},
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
      if(submit)dest.textContent=t('Enter latitude, longitude or a map link with coordinates.');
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
    if(!local)dest.textContent=t('Finding places…');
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
      if(!dest.childElementCount)dest.textContent=t('No matches. Try a nearby place or paste coordinates.');
      else if(rows.length){
        const link=el('a',t('Photon · © OpenStreetMap contributors'),dest);
        link.href='https://www.openstreetmap.org/copyright';link.target='_blank';link.rel='noopener';
      }
    }catch{
      if(id===searchID&&!local)dest.textContent=t('Search unavailable. Paste coordinates or import GeoJSON.');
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
button('openDraft',openMenu);
button('openResult',()=>file('open'));
button('editBrief',()=>planStep(1));
$('instructions').oninput=()=>dirty(true);
button('buildTask',async()=>{
  const area=db.boundary;
  $('buildTask').disabled=true;
  $('buildTask').textContent=t('Preparing ZIP…');
  $('instructions').readOnly=true;
  try{
    const source=await requestSource(area);source.evidence=evidenceFiles();
    const bytes=await makeTask(area,$('instructions').value,withPhoto(),source);
    if(!planning||db.boundary!==area||map.tool!=='select')return;
    download('tandem-task.zip',bytes,'application/zip');
    dirty(false);
    planStep(2);
  }catch(e){
    modal(t('Could not prepare the task'));
    el('p',e.message);
    item(t('Choose imagery'),imageryMenu);
  }
  finally{
    $('buildTask').disabled=$('instructions').readOnly=false;
    $('buildTask').textContent=t('Download agent task');
  }
});
button('copyPrompt',async()=>{
  try{
    await navigator.clipboard.writeText(t(prompt));
    promptCopied=true;
    $('copyPrompt').textContent=t('Prompt copied');
  }catch{
    const range=document.createRange(),selection=window.getSelection();
    range.selectNodeContents($('prompt'));selection.removeAllRanges();selection.addRange(range);
    message(t('Copy the selected prompt, then paste it in your agent’s chat.'));
  }
});
function methodologyPath(){
  return getLanguage()==='es'?'/blob/main/SKILL.es.md':'/blob/main/SKILL.md';
}
function githubLinks(){
  const p=el('p','');
  for(const [label,path] of [[t('Methodology'),methodologyPath()],[t('GitHub repository'),'']]){
    const a=el('a',label+' ↗',p);
    a.href='https://github.com/nlebovits/osm-tandem'+path;
    a.target='_blank';a.rel='noopener';
  }
}
setupOutput();
function configure(run){
  agentDialog({
    modal,el,run,esri:map.base==='esri',
    task:async()=>{
      const evidence=evidenceFiles(), area=db.boundary;
      const source=await requestSource(area,true);
      if(!planning||db.boundary!==area)throw Error(t('The boundary changed. Start the task again.'));
      return makeTask(area,$('instructions').value,withPhoto(),{...source,evidence});
    },
    start:async request=>{
      try{
        const result=await watchRun(request,map);
        receive(result);
      }catch(e){
        if(e.name==='AbortError'){message(t('Run cancelled. Your boundary is still open.'));return}
        modal(t('Mapping stopped'));
        el('p',e.name==='TypeError'?t('Check that Tandem is still running on this computer.'):e.message);
        if($('transcript').childElementCount)item(t('View agent output'),()=>{if($('outputDialog').open)$('dialog').close();else expandOutput()});
        item(t('Back to settings'),()=>{$('dialog').close();configure(false)});
        item(t('Return to map'),()=>$('dialog').close());
      }
    }
  });
}
function receive(result){
  if(result.blocked)throw Error(t('No draft was produced. Your boundary is still open.')+' '+result.reason);
  // Mapping runs cannot supply human decisions.
  delete result.differenceReview;
  const draft=normalize(result,'Agent draft');
  draft.boundary=db.boundary;
  delete draft.study;
  for(const f of draft.draft.features)f.properties.status='pending';
  const raster=map.base==='raster'?map.raster:null;
  dirty(false);openData(draft,null,false,true);
  $('reviewOutput').hidden=!$('transcript').childElementCount;
  if(raster&&!draft.photo){map.raster=raster;setMap('raster')}
  collapse(false);dirty(true);if(draft.draft.features.length)message(t('{count} footprints ready for review.',{count:fmt(draft.draft.features.length)}));
}
button('run',()=>configure(true));
button('setup',()=>configure(false));
function openMenu(){
  if(!flush())return;
  if(planning)return file('open');
  modal(t('Open a map'));
  item(t('Map a new area'),()=>startArea(),t('Draw or import a boundary and prepare a task for your agent.'));
  item(t('Open session or draft'),()=>file('open'),t('Choose a Tandem JSON session or WGS84 GeoJSON roof polygons.'));
  item(t('Import a boundary'),()=>file('boundary'),t('Start an agent task from a GeoJSON polygon.'));
  githubLinks();
}
async function flights(){
  modal('OpenAerialMap');
  if(!db.boundary)return el('p',t('Draw or import a boundary first.'));
  const url=catalogURL(db.boundary);
  el('p',t('Check the first 50 catalog records near this boundary. The query sends the bounding box to HOT. Check the actual coverage, date and item license before use.'));
  const search=item(t('Search the catalog'),async ()=>{
    search.disabled=true;
    dest.textContent=t('Searching…');
    try{
      const result=await get(url);dest.replaceChildren();
      const photos=result.features.filter(isAerialPhoto);
      if(!photos.length)el('p',t('No aerial photos found in these results.'),dest);
      for(const row of photos){
        const p=row.properties;
        const href='https://api.imagery.hotosm.org/stac/collections/openaerialmap/items/'+encodeURIComponent(row.id);
        const a=el('button',t('Use {name}',{name:p.title||row.id}),dest);a.className='item';
        a.onclick=()=>openImagery(href);
        el('p',[(p.start_datetime||p.datetime)?.slice(0,10)||t('date unknown'),p.gsd?Math.round(p.gsd*100)+' cm':'',p.license].filter(Boolean).join(' · '),dest);
      }
    }catch(e){dest.textContent=t('The catalog could not be reached. Try the direct query or the local catalog script.')}
    finally{search.disabled=false}
  });
  const dest=el('div','');
  const a=el('a',t('Open catalog query'));a.href=url;a.target='_blank';a.rel='noopener';
}
button('fold',()=>collapse(!$('scroll').hidden));
function backToArea(){
  if(!flush())return;
  if(caseIndex>=0){closeDifference();map.fit(null,true,true);return}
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
  message(t('Roof {id} is still pending.',{id:roof.id}));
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
  }catch{message(t('Use your browser’s full-screen control.'))}
});
if(!document.fullscreenEnabled)$('fullscreen').hidden=true;
function renderFullscreenLabel(){
  const text=document.fullscreenElement?t('Exit full screen'):t('Full screen');
  $('fullscreen').title=text;
  $('fullscreen').setAttribute('aria-label',text);
}
document.addEventListener('fullscreenchange',renderFullscreenLabel);
compact.addEventListener('change',()=>collapse(compact.matches&&!current&&caseIndex<0));
button('open',openMenu);
button('save',save);button('export',exportMenu);button('close',()=>$('dialog').close());
button('flights',()=>{$('layerPanel').hidePopover();flights()});
button('addRef',()=>{$('layerPanel').hidePopover();file('ref')});
button('plus',()=>map.zoom(1.4));button('minus',()=>map.zoom(1/1.4));button('fit',()=>map.fit(map.difference?.geometry??null,true));
button('next',()=>next());button('prev',()=>next(-1));button('addTag',()=>tagRow());
button('accept',()=>decide('accepted'));button('reject',()=>decide('rejected'));
button('undo',undoLast);button('finish',finish);button('cancel',()=>tool('select'));
for(const k of ['trace','select','area'])button(k,()=>tool(k));
for(const b of $('mode').children)b.onclick=()=>{
  if(map.tool!=='select')return message(t('Finish or cancel the current drawing first.'));
  if(map.autoSource&&caseIndex<0)setMap('local');
  map.mode=b.dataset.view;map.draw();
};
$('layer').onchange=e=>selectLayer(+e.target.value);
$('filter').onchange=()=>{
  resumeAfter=null;
  if($('filter').value==='edges'){
    const index=db.references.findIndex(r=>r.kind==='edge-proposals');
    if(index>=0)selectLayer(index);
  }
  progress();next();
};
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
function tourView(browse){
  exampleRequest?.abort();
  $('guidePane').hidden=browse;
  $('examplePane').hidden=!browse;
  $('guide').setAttribute('aria-pressed',String(!browse));
  $('examples').setAttribute('aria-pressed',String(browse));
  if(browse)catalog();
  tour.scrollTop=0;
}
tour.addEventListener('beforetoggle',event=>{
  if(event.newState==='closed')return exampleRequest?.abort();
  $('hideTour').checked=tourPreference();
  $('tourPreference').hidden=planning;
  tourView(false);
  showStep(1);
});
button('guide',()=>tourView(false));
button('examples',()=>tourView(true));
function showStep(n){
  step=n;
  tour.dataset.step=n;
  $('tourStep').textContent=n+' / 3';
  const titles=planning?['Choose an area','Map with an agent','Review the draft']
    :['Compare outlines','Review one roof at a time','Save a copy'];
  $('tourTitle').textContent=t(titles[n-1]);
  const copy=$('tourCopy');
  copy.replaceChildren();
  if(planning){
    if(n===1){
      el('p',t('Search for a place, choose imagery, then draw a boundary or import a GeoJSON polygon.'),copy);
      el('p',t('To practice on a finished map, pick a place under Examples.'),copy);
    }else if(n===2){
      el('p',canRun?t('Add any instructions and click Start mapping. Watch the outlines appear as your agent works.')
        :t('Run Tandem locally to watch your agent map, or download the task ZIP and give it to your agent.'),copy);
    }else{
      el('p',t('Local drafts open automatically. For a ZIP task, choose Open draft and select the file your agent returned.'),copy);
      el('p',t('Check each roof, adjust its corners and approve or reject it. Export the approved outlines as GeoJSON.'),copy);
    }
  }else if(n===1){
    if(db.references.length){
      const ref=comparison(db.references[map.layer],map.layer);
      const left=ref.photo?t('AI trace from {source} imagery',{source:t(ref.photo==='drone'?'open drone':'IGN aerial')}):short(ref.name,40);
      const right=db.study?t('Editable AI draft from Esri satellite imagery'):t('Your editable draft');
      el('p',t('Drag the divider in Swipe. Choose Overlay to see both sets together, or pick a layer to see it alone.'),copy);
      el('p',t('Left')+' · '+left,copy).className='origin comparison';
      el('p',t('Right')+' · '+right,copy).className='origin';
    }else{
      el('p',$('draftSource').textContent,copy).className='origin';
      el('p',t('Add a comparison file under Layers → Import reference GeoJSON to see two sets of outlines side by side.'),copy);
    }
  }else if(n===2){
    el('p',t('Select a draft outline or choose Next in Footprint review. Drag corners to adjust the shape, then approve or reject it.'),copy);
    el('p',t('Return to queue leaves the roof pending so you can come back to it.'),copy);
  }else{
    el('p',t('Edits stay in this tab. Save work downloads a JSON session with the photo, outlines, tags and decisions. Use Open to resume.'),copy);
    el('p',t('Use Export for GeoJSON. Tandem never sends edits to OpenStreetMap.'),copy);
  }
  $('tourBack').hidden=n===1;
  $('tourNext').textContent=n===3?t('Done'):t('Next');
  if(tour.matches(':popover-open'))$('tourNext').focus({preventScroll:true});
  tour.scrollTop=0;
}
button('tourBack',()=>showStep(step-1));
button('tourNext',()=>step===3?tour.hidePopover():showStep(step+1));
$('hideTour').onchange=()=>{
  try{
    if($('hideTour').checked)localStorage.setItem(tourKey,'yes');
    else localStorage.removeItem(tourKey);
  }catch{
    $('hideTour').checked=false;
    message(t('Allow browser storage to remember this choice.'));
  }
};
function offerTour(){
  if(tourPreference()||tour.matches(':popover-open')||$('dialog').open)return;
  try{
    if(sessionStorage.getItem('tandem.toured'))return;
    sessionStorage.setItem('tandem.toured','yes');
  }catch{} // Storage can be disabled. Review and file downloads still work.
  tour.showPopover();
}
button('sources',()=>{
  modal(t('Imagery and evidence'));
  const e=db.evidence;
  el('p',[db.date,db.source].filter(Boolean).join(' · '));
  if(db.photo&&db.credit)el('p',db.credit);
  if(Array.isArray(e.activity)){
    const details=el('details','');
    el('summary',t('Run activity'),details);
    for(const text of e.activity.slice(-80))el('p',String(text),details);
  }
  el('p',t('History')+' · '+(e.history?.join(', ')||t('none reported')));
  if(e.weak?.length)el('p',t('Weak alignment on {dates}.',{dates:e.weak.join(', ')}));
  el('p','NDVI · '+(e.ndviDates?.join(', ')||e.ndviDate||t('none reported')));
  if(db.study==='papa-francisco'){
    el('p',displayDescription(db));
    el('p',t('The two years are aligned for display only. Exports keep the original coordinates.'));
    if(db.references.some(r=>r.kind==='structures'))el('p',t('The 497 estimate includes 17 roofs without a January trace. The later study mapped 470 structural candidates and 659 roof planes. Select either comparison above the counts.'));
  }
  if(db.study==='los-hornos')el('p',t('Shadow values measure brightness differences. Adjusted contrast accounts for the opposite side. NDVI uses 10 m pixels.'));
  if(db.study==='rosario')el('p',t('The review log includes removed outlines. Suggested edges stay pending until you apply a change and approve the outline.'));
  if(db.reviewGroups||db.decisions||e.outlineGroups||e.shiftWarnings?.length)item(t('Download review log'),()=>download('review-log.json',{date:db.date,evidence:e,groups:db.reviewGroups,decisions:db.decisions}));
  for(const layer of db.references.filter(r=>['structures','planes','edge-proposals','wall-proposals'].includes(r.kind))){
    item(t('Download {layer}',{layer:comparison(layer).name}),()=>download(layer.kind+'.geojson',layer));
  }
});
button('help',()=>{
  modal(t('Mapping with Tandem'));
  item(t('Tutorial'),()=>{$('dialog').close();tour.showPopover()},t('Compare outlines, review a roof and save your work.'));
  if(db.references.length){
    el('p',t('Swipe shows the read-only comparison on the left and the editable draft on the right. Overlay shows both. The other buttons isolate a single layer.'));
    el('p',$('refSource').textContent,$('body')).className='origin comparison';
  }
  el('p',$('draftSource').textContent,$('body')).className='origin';
  if(db.study)el('p',[displaySource(db.source),db.date].join(' · '));
  if(db.description)el('p',displayDescription(db));
  el('h3',t('Review and edit'));
  if(cases.length)el('p',t('Review differences compares one group at a time. Choose either trace or leave it open. Undo reverses a choice. Save work keeps both alternatives and your edits.'));
  el('p',t('Dashed outlines need attention. Return to queue keeps a roof pending. To reopen an approved or rejected roof, select it and choose Mark pending.'));
  el('p',t('Use Next, Previous or the arrow keys to move through the filter. Reviewed counts approved and rejected roofs. Layers lets you hide footprints without switching imagery.'));
  el('p',t('Choose New area to draw or import a boundary. Run the agent from the local Tandem app, or exchange a task ZIP and draft with a chat agent.'));
  githubLinks();
  el('h3',t('Save and resume'));
  el('p',t('Edits live in this tab. Save work downloads a JSON session with the photo, outlines, tags, notes and decisions. Reopen it with Open. Export downloads GeoJSON for GIS tools. Tandem never sends edits to OSM.'));
});
window.addEventListener('beforeunload',e=>{
  if(!$('live').hidden||changed||tagsDirty||map.points.length||current&&$('notes').value!==(current.properties.reviewNote||'')){e.preventDefault();e.returnValue=''}
});
window.addEventListener('keydown',e=>{
  if($('outputDialog').open||!$('live').hidden||tour.matches(':popover-open')||$('dialog').open||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName))return;
  if(e.key==='Escape'){
    if($('layerPanel').matches(':popover-open'))return;
    if(current||caseIndex>=0)$('overview').click();
    else tool('select');
  }
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undoLast()}
  if(e.key==='Enter'&&map.points.length)finish();
  if(!planning&&map.tool==='select'&&e.target!==$('seam')){
    if(e.key==='ArrowRight')next();
    if(e.key==='ArrowLeft')next(-1);
  }
});
initializeLanguage($('language'),()=>{
  renderAgentLabels();
  renderFullscreenLabel();
  if(!db)return;
  renderProjectLabels();
  renderImageryLabels();
  renderDrawingTip();
  if(planning){
    renderPlanLabels(projectStep);
    foldProject($('projectBody').hidden);
  }
  layers();
  renderReviewLabels();
  for(const row of $('tags').children)renderTagLabels(row);
  progress();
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
  $('title').textContent=t('Start the local server');
  message(t('Ask your local agent to open Tandem and follow the link it returns.'));
}
