import { ReviewMap, valid, rings, areaM2, xy } from './map.js';
const $=id=>document.getElementById(id);
const studies={'rosario':'Rosario','los-hornos':'Los Hornos','papa-francisco':'Papa Francisco','pergamino':'Pergamino','argentina':'Across Argentina'};
const statuses=['pending','accepted','rejected'];
const fc=features=>({type:'FeatureCollection',features});
const polygon=vertices=>({type:'Polygon',coordinates:[[...vertices,vertices[0]]]});
const button=(id,fn)=>$(id).onclick=fn;
let db, current=null, changed=false, undo=[], examples=[], tagsDirty=false;
const map=new ReviewMap({message,pick,reshape,finish});
function message(s){$('message').textContent=s;}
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
  db=data;current=null;changed=false;undo=[];tagsDirty=false;
  $('undo').disabled=true;$('filter').value='pending';$('frame').checked=true;
  $('eyebrow').textContent=entry?studies[entry.group]:'Local project';
  $('title').textContent=db.name||'Footprint review';
  let date=db.date;
  if(date && /^\d{4}-\d{2}-\d{2}$/.test(date))date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date));
  const source=entry?.group==='rosario'?'Esri · Vantor':db.source;
  $('source').textContent=[source,date].filter(Boolean).join('  ·  ');
  $('description').textContent=db.description||'Inspect the imagery and each outline. Verify existing OSM features before contributing.';
  if(entry?.group==='rosario')$('description').textContent='The 2024 draft is shown over a 2022 aerial photo. Some roofs may have changed between dates.';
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
  $('dialog').close();$('scroll').scrollTop=0;message('');map.tool='select';map.load(db);layers();tool('select');panel();
  history.replaceState(null,'',entry?'?example='+entry.group+'/'+entry.id:location.pathname);
}
function layers(){
  $('layer').replaceChildren();
  db.references.forEach((v,i)=>$('layer').add(new Option(v.name||'Reference '+(i+1),i)));
  $('layer').value=String(map.layer);$('layer').hidden=!db.references.length;
  $('refRow').hidden=!db.references.length;
  for(const b of $('mode').children){
    b.hidden=!db.references.length&&['ref','swipe','overlay'].includes(b.dataset.view);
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
    openData(normalize(d,entry.name),entry);
  } catch(e){alert('Cannot open this example. '+e.message)}
}
async function get(path) {
  const response=await fetch(path);
  if(!response.ok)throw Error('Could not load '+path);
  return response.json();
}
function catalog(){
  modal('Explore the experiments');
  el('p','Pick a saved map. Changes stay in your browser until you save a copy.');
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
  $('undo').disabled=false;changed=true;
}
function record(f) {
  const features=db.draft.features,i=features.indexOf(f),old=structuredClone(f);
  checkpoint(()=>{features[i]=old;current=old});
}
function progress(){
  const all=db.draft.features, n=all.filter(f=>f.properties.status!=='pending').length;
  $('progress').textContent=n.toLocaleString('en-US')+' of '+all.length.toLocaleString('en-US');
  const count=n=>n.toLocaleString('en-US')+(n===1?' roof':' roofs');
  $('draftCount').textContent=count(all.length);
  $('uncCount').textContent=count(all.filter(f=>f.properties.uncertain).length);
  $('empty').querySelector('h3').textContent=!all.length?'No roofs yet':n===all.length?'Review complete':'Select a roof to inspect it';
  $('empty').querySelector('p').textContent=!all.length?'Draw a roof, or export the boundary to prepare a mapping job.':n===all.length?'Check the gaps, then export your decisions. You can reopen any outline.':'Click a draft outline or choose Next roof. Check the gaps between roofs, too.';
  $('bar').style.width=(all.length?100*n/all.length:0)+'%';
  const enabled=all.some(matches);
  $('next').disabled=$('prev').disabled=!enabled;
}
function matches(f){
  const filter=$('filter').value,p=f.properties;
  return filter==='all'||(filter==='flagged'?p.uncertain:p.status===filter);
}
function next(direction=1,auto=false) {
  const all=db.draft.features;
  const i=current?all.indexOf(current):(direction>0?-1:0);
  for(let n=1;n<=all.length;n++){
    const f=all[(i+n*direction+all.length)%all.length];
    if(matches(f)&&(!auto||current!==f)){pick(f,true);return}
  }
  pick(null);
}
function pick(f,focus=false){
  if(!flush())return;
  if(map.tool!=='select')tool('select');
  current=f??null;
  if(focus)$('scroll').scrollTop=0;
  if(current&&map.mode!=='draft'&&map.mode!=='overlay'){map.mode='draft';layers()}
  if(current&&focus)map.fit(current.geometry);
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
  $('status').textContent='Pending';message('');progress();map.draw();return true;
}
function panel(){
  if(location.search.includes('example=')){
    const url=new URL(location.href);
    if(current&&!String(current.id).startsWith('manual-'))url.searchParams.set('roof',current.id);
    else url.searchParams.delete('roof');
    history.replaceState(null,'',url.pathname+url.search.replace('%2F','/'));
  }

  tagsDirty=false;map.selection=current;map.draw();progress();
  if(!current)$('scroll').scrollTop=0;
  $('inspection').hidden=!current;$('empty').hidden=!!current;
  $('scroll').classList.toggle('editing',!!current);
  if(!current)return;
  const p=current.properties;
  $('roofID').textContent='Roof '+current.id;
  $('areaValue').textContent=areaM2(current.geometry).toFixed(1)+' m²';
  $('evidence').textContent=[p.note,...(Array.isArray(p.flags)?p.flags:[])].filter(Boolean).join(' · ')||'Check corners, shared edges and neighboring roofs.';
  $('status').textContent=({accepted:'Approved',pending:'Pending',rejected:'Rejected'})[p.status];
  $('notes').value=p.reviewNote||'';$('flag').checked=p.uncertain;
  $('tags').replaceChildren();for(const [k,v] of Object.entries(p.tags))tagRow(k,v);
}
function decide(status) {
  if(!current||!flush())return;
  if(status==='accepted'&&!current.properties.tags.building)return message('Confirm a building tag before approval.');
  record(current);current.properties.status=status;
  if(status!=='pending'&&$('filter').value==='pending')next(1,true);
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
  download('review.tandem.json',db);changed=false;message('Saved a local review session.');
}
function exportMenu(){
  if(!flush())return;
  modal('Export locally');
  const approved=db.draft.features.filter(f=>f.properties.status==='accepted');
  el('p',approved.length+' approved out of '+db.draft.features.length+'. Check for duplicate or intersecting buildings against current OSM data. No changes are sent to OSM.');
  item('Approved GeoJSON',()=>download('approved.geojson',fc(approved.map(f=>({type:'Feature',geometry:f.geometry,properties:f.properties.tags})))),'Only approved polygons and their OSM tags.').disabled=!approved.length;
  item('Review GeoJSON',()=>download('review.geojson',db.draft),'Every draft with decisions, flags and notes.');
  item('Boundary GeoJSON',()=>download('boundary.geojson',fc([{type:'Feature',geometry:db.boundary,properties:{name:db.name}}])),'Use this area with the preparation script.').disabled=!db.boundary;
  item('Save complete session',save,'Keep the comparison layers and photo for later.');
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
        map.layer=db.references.length-1;map.mode='swipe';changed=true;layers();return;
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
button('examples',()=>{if(flush())catalog()});button('open',openMenu);
button('save',save);button('export',exportMenu);button('close',()=>$('dialog').close());
button('flights',()=>{$('layerPanel').hidePopover();flights()});
button('addRef',()=>{$('layerPanel').hidePopover();file('ref')});
button('plus',()=>map.zoom(1.4));button('minus',()=>map.zoom(1/1.4));button('fit',()=>map.fit());
button('next',()=>next());button('prev',()=>next(-1));button('addTag',()=>tagRow());
button('accept',()=>decide('accepted'));button('reject',()=>decide('rejected'));button('hold',()=>decide('pending'));
button('undo',undoLast);button('finish',finish);button('cancel',()=>tool('select'));
for(const k of ['trace','select','area'])button(k,()=>tool(k));
for(const b of $('mode').children)b.onclick=()=>{
  if(map.tool!=='select')return message('Finish or cancel the current drawing first.');
  map.mode=b.dataset.view;map.draw();
};
$('layer').onchange=e=>{map.layer=+e.target.value;layers()};
$('filter').onchange=()=>{progress();next()};
$('frame').onchange=()=>map.draw();
$('streets').onchange=e=>{map.streets=e.target.checked;map.draw()};
$('flag').onchange=e=>{if(!flush())return;record(current);current.properties.uncertain=e.target.checked;current.properties.status='pending';panel()};
$('notes').onchange=flush;
$('tags').onfocusout=e=>{if(!$('tags').contains(e.relatedTarget))flush()};
button('help',()=>{
  modal('Mapping with Tandem');
  el('p','Compare the reference on the left with the reviewed draft on the right. Dashed outlines need attention. Swipe to inspect the same roof, then select it on the draft side.');
  el('p','Drag corner handles, insert a point with a midpoint or right-click a corner to remove it. To split or merge, reject the old outlines and draw replacements. Changes return a roof to pending. Blue means approved and red means rejected.');
  el('p','Draw a new area under Open or start. Export a boundary for your agent, then open its reviewed.tandem.json here. To compare against existing OSM buildings, add a reference GeoJSON from your editor.');
  el('p','Aerial photos can have different dates and alignment. Inspect the gaps between polygons as well as the outlines. Save work before closing this tab. The browser does not run agents or send edits to OSM.');
});
window.addEventListener('beforeunload',e=>{
  if(changed||tagsDirty||map.points.length||current&&$('notes').value!==(current.properties.reviewNote||'')){e.preventDefault();e.returnValue=''}
});
window.addEventListener('keydown',e=>{
  if($('dialog').open||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName))return;
  if(e.key==='Escape')tool('select');
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undoLast()}
  if(e.key==='Enter'&&map.points.length)finish();
});
try{
  examples=await get('../examples/index.json');
  const params=new URLSearchParams(location.search);
  const query=params.get('example'),roof=params.get('roof');
  await loadExample(examples.find(e=>e.group+'/'+e.id===query)||examples[0]);
  const match=roof && db?.draft.features.find(f=>f.id===roof);
  if(match)pick(match,true);
}catch(e){
  $('title').textContent='Start the local server';
  message('From the repository folder run python -m http.server 8000 --bind 127.0.0.1 and open http://127.0.0.1:8000/ui/');
}
