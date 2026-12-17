import { ReviewMap, valid, rings, areaM2, xy } from './map.js';
const $=id=>document.getElementById(id);
const studies={'rosario':'Rosario','los-hornos':'Los Hornos','papa-francisco':'Papa Francisco','pergamino':'Pergamino','argentina':'Across Argentina'};
const statuses=['pending','accepted','rejected'];
const fc=features=>({type:'FeatureCollection',features});
const polygon=vertices=>({type:'Polygon',coordinates:[[...vertices,vertices[0]]]});
const button=(id,fn)=>$(id).onclick=fn;
let db, current=null, changed=false, undo=[], examples=[], tagsDirty=false;
const map=new ReviewMap({message,pick,reshape,finish});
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
function openData(data,entry=null) {
  if((changed||map.points.length)&&!confirm('Discard unsaved decisions and open a different map?'))return;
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
  if(entry&&db.imageryURL?.startsWith('https://')){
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
  const description=db.study==='rosario'?'The IGN aerial photo is from 2022. Some roofs may have changed.'
    :['pergamino','argentina'].includes(db.study)?'Photo · '+(db.credit?.includes('OpenAerialMap')?'Drone':'IGN aerial')+', '+(db.credit||'').split(' · ').at(-1)
    :db.description||'';
  $('refName').textContent=active?short(active.name.split(' · ')[0],18):'';
  $('draftName').textContent=draft;
  $('refLabel').dataset.name=active?.tab||'';
  $('draftLabel').dataset.name=draftTab;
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
  el('p','Pick a saved map. Save work downloads a copy of your review.');
  const group=el('select','');group.ariaLabel='Experiment';
  for(const [key,label] of Object.entries(studies))group.add(new Option(label,key));
  group.value=new URLSearchParams(location.search).get('example')?.split('/')[0]||'rosario';
  const list=el('div','');
  function show(){
    list.replaceChildren();
    for(const entry of examples.filter(t=>t.group===group.value)){
      const b=el('button',entry.name,list);b.className='item';b.onclick=()=>loadExample(entry);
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
  if(!all.length&&map.tool==='select')message('Draw a roof or export the boundary to prepare a mapping job.');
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
    const old=db.boundary;checkpoint(()=>{db.boundary=old});
    db.boundary=polygon(pts);$('frame').checked=true;tool('select');
    message('Boundary saved. Export it to prepare an agent mapping job.');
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
        return openData(normalize({name:f.name,boundary:area,draft:fc([])}));
      }
      openData(normalize(data,f.name));
    }catch(error){alert(error.message)}
  };
  $('file').click();
}
function openMenu(){
  if(!flush())return;modal('Start a review');
  item('Open session or draft',()=>file('open'),'Choose a Tandem JSON session or a WGS84 GeoJSON file of roof polygons.');
  item('Open a boundary',()=>file('boundary'),'Import a GeoJSON area to check aerial coverage or draw footprints.');
  el('h3','Draw a new area');
  el('p','Start from a location. This loads visible map tiles from OpenStreetMap.');
  const loc=el('input','');loc.placeholder='Latitude, longitude';loc.ariaLabel='Latitude, longitude';
  loc.value=map.coords().reverse().map(v=>v.toFixed(6)).join(', ');
  item('Open street map',()=>{
    const fields=loc.value.split(',');const [lat,lon]=fields.map(Number);
    if(fields.length!==2||fields.some(v=>!v.trim())||!(Math.abs(lat)<=85&&Math.abs(lon)<=180))return alert('Use latitude, longitude.');
    const area=normalize({name:'New mapping area',draft:fc([]),description:'Draw a boundary, then export it as GeoJSON for the agent.'});
    openData(area);if(db!==area)return;
    map.center=xy([lon,lat]);map.scale=1.5;map.streets=true;$('streets').checked=true;tool('area');
  });
}
async function flights(){
  modal('OpenAerialMap');
  if(!db.boundary)return el('p','Draw or import a boundary first.');
  const all=rings(db.boundary).flat(),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]);
  const bbox=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)].join(',');
  const url='https://api.imagery.hotosm.org/stac/search?bbox='+bbox+'&limit=50';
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
  map.mode=b.dataset.view;map.draw();
};
$('layer').onchange=e=>selectLayer(+e.target.value);
$('filter').onchange=()=>{resumeAfter=null;progress();next()};
$('frame').onchange=()=>map.draw();
$('streets').onchange=e=>{map.streets=e.target.checked;map.draw()};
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
  if(tourPreference()||$('dialog').open)return;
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
  el('p','Draw a new area under Open. Export a boundary for your agent, then open its reviewed.tandem.json here. To compare against existing OSM buildings, add a reference GeoJSON from your editor.');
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
  if(map.tool==='select'&&e.target!==$('seam')){
    if(e.key==='ArrowRight')next();
    if(e.key==='ArrowLeft')next(-1);
  }
});
try{
  examples=await get('../examples/index.json');
  const params=new URLSearchParams(location.search);
  const query=params.get('example'),roof=params.get('roof');
  await loadExample(examples.find(e=>e.group+'/'+e.id===query)||examples[0]);
  const match=roof && db?.draft.features.find(f=>f.id===roof);
  if(match)pick(match,true);
  else if(db&&!roof)offerTour();
}catch(e){
  document.body.classList.remove('loading');
  $('title').textContent='Start the local server';
  message('From the repository folder run python -m http.server 8000 --bind 127.0.0.1 and open http://127.0.0.1:8000/ui/');
}
