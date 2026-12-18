import { t } from './i18n.js';
// Display in spherical Mercator. Coordinates in files always stay in WGS84.
const R = 6378137, DEG = Math.PI / 180, world = 2 * Math.PI * R;
const $ = id => document.getElementById(id);
export function xy([lon,lat]) {
  return [lon*DEG*R, -R*Math.asinh(Math.tan(lat*DEG))];
}
export function ll([x,y]) {
  return [x/R/DEG, Math.atan(Math.sinh(-y/R))/DEG];
}
export function rings(g) {
  return g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
}
const dist = ([x,y],[a,b]) => Math.hypot(x-a,y-b);
const clamp = (x,l,h) => Math.max(l,Math.min(x,h));
const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
function touches(a,b,c,d) {
  const box = (a,b,c,d) => Math.max(a,b)>=Math.min(c,d)&&Math.min(a,b)<=Math.max(c,d);
  return box(a[0],b[0],c[0],d[0]) && box(a[1],b[1],c[1],d[1]) &&
    cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0;
}
export function valid(points) {
  if(points.length<3 || new Set(points.map(p=>p.join(','))).size!==points.length) return false;
  const n=points.length;
  let area=0;
  for(let i=0;i<n;i++) {
    const a=points[i], b=points[(i+1)%n], c=points[(i+2)%n];
    area+=cross(points[0],a,b);
    if(cross(a,b,c)===0 && (b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]) < 0) return false;
    for(let j=i+2;j<n;j++) {
      if(i===0&&j===n-1)continue;
      if(touches(a,b,points[j],points[(j+1)%n]))return false;
    }
  }
  return Math.abs(area)>1e-16;
}
export function areaM2(g) {
  const r=g.coordinates[0].map(xy);
  const a=r.slice(1).reduce((s,p,i)=>s+cross(r[0],r[i],p),0);
  return Math.abs(a/2)*Math.cos(g.coordinates[0][0][1]*DEG)**2;
}

// Accept only a numeric release, including when a saved project adds a provider name.
export const releaseFor = source => /^Esri Wayback (\d+)(?:\s|$)/.exec(source)?.[1];

export class ReviewMap {
  constructor(actions) {
    this.actions=actions;
    this.el=$('map'); this.ctx=this.el.getContext('2d');
    this.center=[0,0];this.scale=1;this.split=.5;this.cache=new Map();
    this.tool='select';this.points=[];this.base='local';this.networkBusy=0;this.targets=new Map();
    this.photo=null;this.selection=null;this.pointers=new Map();
    new ResizeObserver(()=>this.resize()).observe($('stage'));
    this.resize();this.events();
  }
  resize() {
    this.w=this.el.clientWidth;this.h=this.el.clientHeight;
    this.dpr=Math.min(devicePixelRatio,2);
    this.el.width=this.w*this.dpr; this.el.height=this.h*this.dpr;
    this.ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
    if(this.data && this.home)this.fit();
    else if(this.difference && this.w<=950)this.fit(this.difference.geometry);
    else if(this.selection && this.w<=950)this.fit(this.selection.geometry);
    else this.draw();
  }
  load(data,entry) {
    this.stop();
    this.data=data;this.difference=null;
    this.startPoint=null;this.tileError=false;
    this.photo=null;
    this.selection=null;
    this.points=[];
    this.context=[];
    this.mode=data.references.length?'swipe':'draft';
    this.layer=0;
    this.setBase('local');
    this.autoSource=!!(data.study && (releaseFor(data.source) ||
      (data.photo && ['pergamino','argentina','rosario'].includes(data.study))));
    this.aerialRef=this.autoSource&&!!data.photo;
    this.raster=null;
    if(data.photo){
      const image=new Image();
      image.onload=()=>this.draw();
      image.onerror=()=>this.actions.message(t('Unable to load background photo.'));
      this.photo=image;
      image.src=data.photo.data;
    }
    // A few Argentine IGN frames overlap. Use their real map coordinates for
    // context outside the active photograph. Only the current draft is editable.
    const adjacent={
      337:[335],335:[333,337],333:[331,335],331:[333],
      334:[336],336:[334,338],338:[336]
    };
    this.frameID=entry?.id;
    this.adjacent=entry?.group==='rosario'?adjacent[entry.id]||[]:[];
    for(const id of this.adjacent)this.loadContext(id,data);
    this.fit();
  }
  async loadContext(id,data) {
    try{
      const response=await fetch('../examples/rosario/'+id+'.json');
      if(!response.ok)return;
      const {photo}=await response.json();
      const image=new Image();
      image.src='../examples/'+photo.file;
      await image.decode();
      if(this.data===data){
        this.context.push({image,corners:photo.corners});
        this.draw();
      }
    }catch{ /* The main image works on its own. */ }
  }
  focusPoint(selected=false){
    if(selected && this.w<=620){
      return [this.w*.46,this.h*.34];
    }
    if(this.w<=950){
      return [this.w*.5+(selected?106:0),this.h*.48];
    }
    const pad=Math.min(145,this.w*.113);
    return [this.w*.5+pad,this.h*.47];
  }
  point(p) {
    const [x,y]=xy(p);
    return [(x-this.center[0])*this.scale+this.w/2,(y-this.center[1])*this.scale+this.h/2];
  }
  at([x,y]) {return ll([this.center[0]+(x-this.w/2)/this.scale,this.center[1]+(y-this.h/2)/this.scale]);}
  coords() {return ll(this.center);}
  stop(){
    if(this.motion)cancelAnimationFrame(this.motion);
    this.motion=0;
    this.home=false;
  }
  fly(center,scale,animate){
    this.stop();
    const from=this.center,initial=this.scale,start=performance.now();
    const move=now=>{
      const t=clamp((now-start)/225,0,1),k=1-(1-t)**3;
      this.center=from.map((v,i)=>v+(center[i]-v)*k);
      this.scale=initial*Math.pow(scale/initial,k);
      this.draw();
      this.motion=t<1?requestAnimationFrame(move):0;
    };
    if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      this.motion=requestAnimationFrame(move);
    }else{
      this.center=center;this.scale=scale;this.draw();
    }
  }
  fit(g,animate=false,overview=false) {
    let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
    const geoms=g?[g]:this.data.boundary?[this.data.boundary]:this.data.draft.features.map(f=>f.geometry);
    for(const geom of geoms)for(const ring of rings(geom))for(const p of ring) {
      const [x,y]=xy(p);a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);d=Math.max(d,y);
    }
    if(!isFinite(a)){
      if(this.raster&&this.base==='raster'){
        const [w,s,e,n]=this.raster.bbox;
        const [l,b]=xy([w,s]),[r,t]=xy([e,n]);
        const scale=Math.min(35,this.w/(r-l),this.h/(b-t))*.84;
        this.fly(xy(this.raster.focus),this.raster.items.length>1?Math.max(scale,1.3):scale,animate);
      }else if(this.startPoint)this.fly(xy(this.startPoint),1.25,animate);
      else if(this.data.photo){
        const [p,q,r]=this.data.photo.corners.map(xy);
        this.fly([(q[0]+r[0])/2,(q[1]+r[1])/2],1.05*Math.max(this.w/dist(p,q),this.h/dist(p,r)),animate);
      }else this.draw();
      this.home=true;
      return;
    }
    const [fx,fy]=this.focusPoint(!!g);
    const w=this.w,h=this.h,compact=w<=950;
    const usableW=Math.max(w*.44,w-(compact?74:411));
    const usableH=g&&w<=620?Math.max(120,Math.min(h*.42,h-350)):Math.max(h*.4,h-(compact?303:285));
    let scale=Math.min(usableW/(c-a||1),usableH/(d-b||1),80);
    let center=[(a+c)/2,(b+d)/2];
    let x=fx,y=fy;
    if(g){
      scale=Math.min(28,scale*.46);
    }else if(this.data.study && !this.actions.planning()){
      // Fit the survey boundary within the usable map, even on a tall photo.
      const top=h<=620?(w<=750?102:65):compact?174:101;
      const bottom=h<=620?46:compact?130:108;
      const left=compact?18:Math.min(w*.33,334),right=compact?64:92;
      scale=Math.min(80,(w-left-right)/(c-a||1),Math.max(64,h-top-bottom)/(d-b||1))*.96;
      x=(w+left-right)/2;
      y=(h+top-bottom)/2;
    }else{
      scale*=.94;
      if(this.actions.planning()){
        if(w<=640){x=w*.49;y=h*.31;scale=Math.min((w-94)/(c-a||1),h*.29/(d-b||1),40)}
        else{x=w*.5+137;y=h*.51;scale=Math.min((w-445)/(c-a||1),(h-215)/(d-b||1),50)*.86}
        if(this.photo&&this.base==='local'){
          const [p,q,r]=this.data.photo.corners.map(xy);
          const pw=dist(p,q),ph=dist(p,r);
          scale=Math.max(scale,Math.max(w/pw,h/ph)*1.05);
          const midX=w/2+((q[0]+r[0])/2-center[0])*scale;
          const midY=h/2+((q[1]+r[1])/2-center[1])*scale;
          x=clamp(x,w-pw*scale/2+10-midX+w/2,pw*scale/2-10-midX+w/2);
          y=clamp(y,h-ph*scale/2+10-midY+h/2,ph*scale/2-10-midY+h/2);
        }
      }
    }
    if(!g)this.split=clamp(x/w,.4,.69);
    center[0]+=(w/2-x)/scale;
    center[1]+=(h/2-y)/scale;
    this.fly(center,scale,animate);
    this.home=!g&&(!animate||overview);
  }
  reveal(g){
    if(this.w<=620){this.fit(g,true);return}
    if(this.w>950)return;
    const pts=g.coordinates[0].map(p=>this.point(p));
    if(pts.some(([x,y])=>x<300||y<130||y>this.h-145))this.fit(g,true);
  }
  zoom(f,p=[this.w/2,this.h/2]) {
    this.stop();
    const before=xy(this.at(p));
    this.scale=clamp(this.scale*f,.00002,220);
    const after=xy(this.at(p));
    this.center=this.center.map((v,i)=>v+before[i]-after[i]);this.draw();
  }
  path(g) {
    const path=new Path2D();
    for(const ring of rings(g)){
      ring.forEach((v,i)=>path[i?'lineTo':'moveTo'](...this.point(v)));path.closePath();
    }
    return path;
  }
  setBase(name){
    this.base=name;this.tileError=false;this.viewKey='';
    this.targets.clear();clearTimeout(this.networkTimer);
    this.raster?.pause();
    $('sourceStatus').hidden=true;
  }
  // Keep the release and crop the matching quadrant of a parent on a missing tile.
  // Shared ancestors use one request even when several children fail.
  paintTile(visible,release,z,i,j,x,y,span){
    for(let depth=0;depth<=Math.min(z,3);depth++){
      const factor=2**depth, row=Math.floor(j/factor), col=Math.floor(i/factor), level=z-depth;
      const key=[this.base,release||'',level,col,row].join('/');
      const tile=this.cache.get(key);
      if(!tile||this.base==='esri'){
        const path=[level,row,col].join('/');
        const url=release?'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/'+release+'/'+path
          :this.base==='osm'?'https://tile.openstreetmap.org/'+[level,col,row].join('/')+'.png'
          :'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'+path;
        visible.set(key,url);
        if(!tile)return;
      }
      if(tile.naturalWidth){
        const size=tile.naturalWidth/factor;
        this.ctx.drawImage(tile,(i%factor)*size,(j%factor)*size,size,size,x,y,span+.5,span+.5);
        return;
      }
      if(!tile.failed)return;
      if(!release)break;
    }
    if(!this.tileError){
      this.tileError=true;
      this.actions.message(t('Some map tiles are unavailable. Try a different source under Layers.'));
    }
  }
  tileMap(visible,release,from,to,[dx,dy]=[0,0]){
    const maxZoom=release?clamp(Number(this.data.maxZoom)||18,0,19):19;
    const z=clamp(Math.round(Math.log2(world*this.scale/256)),0,maxZoom);
    const n=2**z, span=world/n*this.scale;
    const u=this.w/2-(world/2+this.center[0])*this.scale+dx,v=this.h/2-(world/2+this.center[1])*this.scale+dy;
    if(this.base==='esri')this.screen={u,v,z,span,visible};
    this.ctx.save();this.ctx.beginPath();this.ctx.rect(from,0,to-from,this.h);this.ctx.clip();
    for(let i=Math.max(0,Math.floor((from-u)/span));i<n && u+i*span<to;i++){
      for(let j=Math.max(0,Math.floor(-v/span));j<n && v+j*span<this.h;j++){
        this.paintTile(visible,release,z,i,j,u+i*span,v+j*span,span);
      }
    }
    this.ctx.restore();
  }
  queueTiles(visible){
    const key=[...visible.keys()].join(' ');
    if(this.viewKey===key)return;
    this.viewKey=key;
    this.targets.clear();
    clearTimeout(this.networkTimer);
    // Wait until the viewport settles. Drop queued tiles as soon as it changes.
    if(key)this.networkTimer=setTimeout(()=>{this.targets=new Map(visible);this.pump()},180);
  }
  pump(){
    for(const [key,url] of this.targets){
      if(this.networkBusy>=4)break;
      this.targets.delete(key);
      if(this.cache.has(key))continue;
      this.networkBusy++;
      const tile=new Image();
      this.cache.set(key,tile);
      tile.onload=tile.onerror=()=>{
        this.networkBusy--;
        tile.failed=!tile.naturalWidth;
        if(key.startsWith(this.base+'/'))this.requestDraw();
        this.pump();
      };
      if(key.startsWith('esri/'))tile.crossOrigin='anonymous';
      tile.src=url;
    }
    while(this.cache.size>240)this.cache.delete(this.cache.keys().next().value);
  }
  // Use only visible imagery. The view date is not a capture date.
  async currentView(area) {
    if(this.base!=='esri'||!this.w||!this.h)return null;
    const extent=()=>{
      let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
      for(const row of rings(area))for(const point of row){
        const [x,y]=this.point(point);
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      }
      return [l,t,r,b];
    };
    // A previous pan or animated fit can leave screen and corners out of sync.
    this.stop();
    this.draw();
    let [l,t,r,b]=extent();
    if(l<0||t<0||r>this.w||b>this.h){
      this.fit(null,false,true);
      [l,t,r,b]=extent();
    }
    const view=this.screen;
    if(!view||l<0||t<0||r>this.w||b>this.h)return null;
    const {u,v,z,span,visible}=view,scale=256/span;
    const pad=20*this.scale/Math.cos(this.coords()[1]*DEG);
    const x0=Math.floor(Math.max(0,l-pad)),y0=Math.floor(Math.max(0,t-pad));
    const x1=Math.ceil(Math.min(this.w,r+pad)),y1=Math.ceil(Math.min(this.h,b+pad));
    const parts=[];
    for(const key of visible.keys()){
      const [i,j]=key.split('/').slice(-2).map(Number);
      const x=u+i*span,y=v+j*span;
      if(x<x1&&y<y1&&x+span>x0&&y+span>y0)parts.push({key,x,y});
    }
    if(!parts.length)return null;
    const corners=[this.at([x0,y0]),this.at([x1,y0]),this.at([x0,y1])];
    // Prioritize just the visible tiles needed for this crop. Retry a failed load
    // once, keeping the normal four-request limit and the same source.
    const required=new Map(parts.map(({key})=>[key,visible.get(key)]));
    const retry=()=>{
      for(const key of required.keys())if(this.cache.get(key)?.failed)this.cache.delete(key);
      this.viewKey='';
      clearTimeout(this.networkTimer);
      this.targets=new Map([...required,...this.targets]);
      this.pump();
    };
    retry();
    let retried=false;
    const end=Date.now()+30000;
    while(Date.now()<end){
      if(this.base!=='esri'||this.data.boundary!==area)return null;
      if(!retried&&parts.some(p=>this.cache.get(p.key)?.failed)){
        retried=true;retry();
      }
      if(parts.every(p=>this.cache.get(p.key)?.complete))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const canvas=document.createElement('canvas');
    canvas.width=clamp(Math.round((x1-x0)*scale),1,4096);
    canvas.height=clamp(Math.round((y1-y0)*scale),1,4096);
    const ctx=canvas.getContext('2d');
    ctx.scale(canvas.width/(x1-x0),canvas.height/(y1-y0));
    for(const {key,x,y} of parts){
      const tile=this.cache.get(key);
      if(!tile?.naturalWidth)return null;
      ctx.drawImage(tile,x-x0,y-y0,span+.25,span+.25);
    }
    let viewImage;
    try{viewImage=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))}
    catch{throw Error(t('This source did not allow the browser to save a crop. Choose a local image or another source.'))}
    if(!viewImage?.size)return null;
    return {viewImage,imagery:{kind:'view',file:'view.png',corners,zoom:z,
      width:canvas.width,height:canvas.height,title:'Esri World Imagery',credit:'Esri, Vantor, Earthstar Geographics, GIS community',
      viewed:new Date().toISOString(),date:null,usage:'Displayed crop. Check capture date, resolution and alignment against other sources.'}};
  }
  requestDraw() {
    if(!this.tick)this.tick=requestAnimationFrame(()=>{this.tick=null;this.draw()});
  }
  draw() {
    if(!this.data||!this.w)return;
    const c=this.ctx, w=this.w,h=this.h,cut=this.split*w;
    c.fillStyle='#111f21';c.fillRect(0,0,w,h);
    c.fillStyle='#ffffff1a';
    for(let i=12;i<w;i+=24)for(let j=12;j<h;j+=24)c.fillRect(i,j,1.3,1.3);
    const review=this.difference;
    // Compare satellite traces against the same aligned photo when available.
    const auto=this.base==='local'&&this.autoSource&&!(review&&this.photo);
    const reference=this.data.references[this.layer];
    const aerial=auto&&this.aerialRef;
    const earlier=auto&&reference?.kind==='year'?releaseFor(reference.source):null;
    const split=(aerial||earlier)&&this.mode==='swipe';
    const onlyRef=(aerial||earlier)&&this.mode==='ref';
    const satellite=auto&&!onlyRef;
    const remote=satellite||this.base==='esri'||this.base==='osm';
    const release=satellite?releaseFor(this.data.source):null;
    const showLocal=this.base==='local'&&!!this.photo&&(!auto||aerial&&(split||onlyRef));
    // Keep the editable draft in native coordinates. Shift the earlier image and
    // its comparison outlines by the same amount, relative to the selected date.
    const delta=[0,1].map(i=>earlier?((Number(reference.displayOffset?.[i])||0)-
      (Number(this.data.displayOffset?.[i])||0))*this.scale:0);
    if(this.base==='raster')this.raster?.draw(this);
    if(showLocal&&this.photo?.naturalWidth){
      c.save();
      if(split){c.beginPath();c.rect(0,0,cut,h);c.clip()}
      const paint=(image,corners)=>{
        const [p,q,r]=corners.map(v=>this.point(v));
        c.save();c.transform(q[0]-p[0],q[1]-p[1],r[0]-p[0],r[1]-p[1],p[0],p[1]);
        c.drawImage(image,0,0,1,1);c.restore();
      };
      for(const {image,corners} of this.context)paint(image,corners);
      paint(this.photo,this.data.photo.corners);
      c.restore();
    }
    const tiles=new Map(), releases=[];
    if(earlier&&(split||onlyRef)){
      this.tileMap(tiles,earlier,0,split?cut:w,delta);
      releases.push(earlier);
    }
    if(remote){
      this.tileMap(tiles,release,split?cut:0,w);
      if(release)releases.push(release);
    }
    this.queueTiles(tiles);
    const credit=$('imageryCredit');
    if((remote||releases.length)&&this.base!=='osm'){
      const label=(showLocal?' · ':'')+(releases.length?'Esri Wayback '+releases.join(' / '):t('Esri World Imagery · current'))+' · Esri, Vantor, Earthstar Geographics, GIS community';
      if(credit.textContent!==label)credit.textContent=label;
    }
    credit.hidden=this.base!=='raster'&&(!(remote||releases.length)||this.base==='osm');
    $('credit').hidden=!showLocal;
    const visible=$('footprints').checked;
    const showRef=visible&&['swipe','overlay','ref'].includes(this.mode);
    const showDraft=visible&&this.mode!=='ref';
    for(const [id,side] of [['refLabel','Left'],['draftLabel','Right']]){
      const label=$(id);
      const text=(this.mode==='swipe'&&w>620?t(side)+' · ':'')+(label.dataset.name||'');
      if(label.textContent!==text)label.textContent=text;
    }
    $('refLabel').hidden=!showRef;
    $('draftLabel').hidden=$('uncLabel').hidden=!showDraft;
    $('approvedLabel').hidden=!showDraft||!Number($('approvedLabel').dataset.count);
    $('rejectedLabel').hidden=!showDraft||!Number($('rejectedLabel').dataset.count);
    if(review)$('approvedLabel').hidden=$('rejectedLabel').hidden=$('uncLabel').hidden=true;
    $('legend').hidden=this.tool!=='select'||!showRef&&!showDraft||!showRef&&!review&&!this.data.draft.features.length;
    const layer=(features,ref,from,to)=>{
      c.save();c.beginPath();c.rect(from,0,to-from,h);c.clip();
      if(ref&&earlier)c.translate(...delta);
      for(const f of features) {
        const p=f.properties,g=f.geometry;
        // At inspection zoom most polygons are off-screen.
        const first=g.type==='Polygon'?this.point(g.coordinates[0][0]):null;
        if(!(ref&&earlier)&&g.type==='Polygon'&&(first[0]<from||first[0]>to||first[1]<0||first[1]>h)){
          let outside=15;
          for(const pt of g.coordinates[0]){
            const [x,y]=this.point(pt);
            outside&=(x<from-4?1:0)|(x>to+4?2:0)|(y< -4?4:0)|(y>h+4?8:0);
            if(!outside)break;
          }
          if(outside)continue;
        }
        const path=this.path(g);
        const color=ref?'#ffcf75':review?'#68e6bd':p.status==='accepted'?'#86c7ff':p.status==='rejected'?'#fd968f':'#68e6bd';
        const chosen=!ref&&f===this.selection;
        c.setLineDash(!review&&!ref&&p.uncertain?[5,3]:[]);
        c.lineWidth=chosen?5:3.3;c.strokeStyle='#08252499';c.stroke(path);
        c.strokeStyle=chosen?'white':color;c.lineWidth=chosen?3:review?2.5:1.75;c.stroke(path);
        c.fillStyle=color+(chosen?'70':ref?'1c':p.status==='rejected'?'14':'31');
        c.fill(path,'evenodd');
      }
      c.restore();
    };
    if(this.preview&&this.actions.planning())layer(this.preview,false,0,w);
    if(showRef)layer(review?.b??this.data.references[this.layer]?.features??[],true,0,this.mode==='swipe'?cut:w);
    if(showDraft)layer(review?.a??this.data.draft.features,false,this.mode==='swipe'?cut:0,w);
    if(!review&&$('frame').checked&&this.data.boundary){
      const path=this.path(this.data.boundary);
      c.save();
      if(this.actions.planning()){
        c.fillStyle='#ffcb7433';c.fill(path,'evenodd');
        c.strokeStyle='#20150099';c.lineWidth=5;c.stroke(path);
        c.strokeStyle='#ffca6e';c.lineWidth=2.8;c.stroke(path);c.restore();
      }else{
        c.strokeStyle='#081f2155';c.lineWidth=2;c.stroke(path);
        c.setLineDash([6,5]);c.strokeStyle='#ffffffbd';c.lineWidth=1.25;c.stroke(path);c.restore();
      }
    }
    if(this.selection&&this.tool==='select'&&showDraft&&this.mode!=='swipe'){
      for(const v of this.handles()){
        c.beginPath();c.arc(...v.p,v.mid?3.5:5,0,2*Math.PI);
        c.fillStyle=v.mid?'#9ae6cc':'white';c.fill();c.lineWidth=1.6;c.strokeStyle='#00604b';c.stroke();
      }
    }
    if(this.points.length){
      c.save();c.beginPath();
      for(const pt of this.points)c.lineTo(...this.point(pt));
      c.strokeStyle='#fff';c.fillStyle='#12e6ae55';c.lineWidth=2;c.stroke();c.fill();
      for(const pt of this.points){c.beginPath();c.arc(...this.point(pt),5,0,7);c.fillStyle='white';c.fill()}
      c.restore();
    }
    $('seam').hidden=this.mode!=='swipe';$('seam').style.left=cut+'px';
    $('seam').setAttribute('aria-valuenow',Math.round(this.split*100));
    $('osmCredit').hidden=this.base!=='osm'&&!(this.data.study==='rosario'&&!showLocal);
    for(const b of $('mode').children)b.setAttribute('aria-pressed',String(b.dataset.view===this.mode));
    $('mode').hidden=!this.data.references.length&&!review;
    const [lon,lat]=this.coords();
    $('coords').textContent=lat.toFixed(5)+'°, '+lon.toFixed(5)+'°';
    const m=Math.cos(lat*DEG)/this.scale;
    const len=10**Math.floor(Math.log10(95*m));
    const s=len*([5,2,1].find(i=>len*i<=95*m)||1);
    $('scale').textContent=s>=1000?(s/1000)+' km':Number(s.toPrecision(2))+' m';
    $('scale').style.width=s/m+'px';
    $('editorLink').href='https://www.openstreetmap.org/edit?editor=id#map=19/'+lat.toFixed(7)+'/'+lon.toFixed(7);
  }
  handles() {
    if(!this.selection)return [];
    const ps=this.selection.geometry.coordinates[0].map(v=>this.point(v));
    return ps.slice(0,-1).flatMap((p,i)=>[{p,i},{i:i+1,p:p.map((v,j)=>(v+ps[i+1][j])/2),mid:true}]);
  }
  handle(p){
    return this.handles().filter(v=>dist(v.p,p)<10).sort((a,b)=>dist(a.p,p)-dist(b.p,p))[0];
  }
  events(){
    const pos=e=>{const r=this.el.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
    const seam=$('seam');
    const slide=e=>{this.split=clamp(pos(e)[0]/this.w,.02,.98);this.requestDraw()};
    seam.onpointerdown=e=>{seam.setPointerCapture(e.pointerId);slide(e)};
    seam.onpointermove=e=>{if(seam.hasPointerCapture(e.pointerId))slide(e)};
    seam.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){this.split=clamp(this.split+(e.key==='ArrowRight'?.05:-.05),.02,.98);this.draw();e.preventDefault()}};
    this.el.onwheel=e=>{e.preventDefault();this.zoom(Math.exp(-clamp(e.deltaY,-150,150)/420),pos(e))};
    const editable=()=>$('footprints').checked&&this.tool==='select'&&['draft','overlay'].includes(this.mode);
    this.el.oncontextmenu=e=>{
      e.preventDefault();if(!editable())return;
      const hit=this.handle(pos(e));if(!hit||hit.mid)return;
      const points=this.selection.geometry.coordinates[0].slice(0,-1);
      points.splice(hit.i,1);this.actions.reshape(points);
    };
    let drag=null,pinch;
    this.el.onpointerdown=e=>{
      if(e.button!==0)return;
      this.stop();
      this.el.setPointerCapture(e.pointerId);
      const p=pos(e);this.pointers.set(e.pointerId,p);
      if(this.pointers.size>1){
        if(drag?.hit)this.selection.geometry.coordinates[0]=drag.orig;
        drag=null;pinch=dist(...this.pointers.values());return;
      }
      const hit=editable()&&this.handle(p);
      drag={p,center:[...this.center],hit,orig:hit?structuredClone(this.selection.geometry.coordinates[0]):null};
    };
    this.el.onpointermove=e=>{
      if(!this.pointers.has(e.pointerId))return;
      const p=pos(e);this.pointers.set(e.pointerId,p);
      if(this.pointers.size===2){
        const [a,b]=this.pointers.values(),size=dist(a,b);
        if(pinch&&size)this.zoom(size/pinch,a.map((v,i)=>(v+b[i])/2));pinch=size;return;
      }
      if(!drag||dist(p,drag.p)<3&&!drag.moved)return;
      drag.moved=true;
      if(drag.hit){
        const r=drag.orig.slice(0,-1);
        r.splice(drag.hit.i,drag.hit.mid?0:1,this.at(p));
        this.selection.geometry.coordinates[0]=[...r,r[0]];
      }else this.center=drag.center.map((v,i)=>v-(p[i]-drag.p[i])/this.scale);
      this.requestDraw();
    };
    this.el.onpointercancel=e=>{
      this.pointers.delete(e.pointerId);if(drag?.hit)this.selection.geometry.coordinates[0]=drag.orig;
      drag=null;this.draw();
    };
    this.el.onpointerup=e=>{
      this.pointers.delete(e.pointerId);
      if(!drag)return;
      const {hit,moved,orig}=drag,p=pos(e);drag=null;
      if(hit){
        const r=this.selection.geometry.coordinates[0].slice(0,-1);
        this.selection.geometry.coordinates[0]=orig;
        if(!moved&&hit.mid)r.splice(hit.i,0,this.at(hit.p));
        if(moved||hit.mid)this.actions.reshape(r);
        this.draw();return;
      }
      if(moved)return;
      if(this.tool!=='select'){
        if(this.points.length>=3&&dist(p,this.point(this.points[0]))<10)return this.actions.finish();
        this.points.push(this.at(p));$('undo').disabled=false;this.draw();return;
      }
      if(this.difference||!$('footprints').checked||this.mode==='ref'||this.mode==='swipe'&&p[0]<this.w*this.split)return;
      const f=this.data.draft.features.findLast(f=>this.ctx.isPointInPath(this.path(f.geometry),p[0]*this.dpr,p[1]*this.dpr,'evenodd'));
      this.actions.pick(f);
    };
  }
}
