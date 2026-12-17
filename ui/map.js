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

export class ReviewMap {
  constructor(actions) {
    this.actions=actions;
    this.el=$('map'); this.ctx=this.el.getContext('2d');
    this.center=[0,0];this.scale=1;this.split=.5;this.cache=new Map();
    this.tool='select';this.points=[];this.streets=false;
    this.photo=null;this.selection=null;this.pointers=new Map();
    new ResizeObserver(()=>this.resize()).observe($('stage'));
    this.resize();this.events();
  }
  resize() {
    this.w=this.el.clientWidth;this.h=this.el.clientHeight;
    this.dpr=Math.min(devicePixelRatio,2);
    this.el.width=this.w*this.dpr; this.el.height=this.h*this.dpr;
    this.ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
    this.draw();
  }
  load(data) {
    this.data=data;this.photo=null;this.selection=null;this.points=[];this.split=.5;
    this.mode=data.references.length?'swipe':'draft';this.layer=0;
    this.streets=false;$('streets').checked=false;
    if(data.photo){
      const image=new Image();
      image.onload=()=>this.draw();
      image.onerror=()=>this.actions.message('Unable to load background photo.');
      this.photo=image;image.src=data.photo.data;
    }
    this.fit();
    // Fill the initial viewport where possible. Fit always restores the full boundary.
    if(data.photo){
      const [a,b,c]=data.photo.corners.map(v=>this.point(v));
      const cover=Math.max(this.w/dist(a,b),this.h/dist(a,c));
      if(cover>1)this.zoom(Math.min(1.19,cover*1.025));
    }
  }
  point(p) {
    const [x,y]=xy(p);
    return [(x-this.center[0])*this.scale+this.w/2,(y-this.center[1])*this.scale+this.h/2];
  }
  at([x,y]) {return ll([this.center[0]+(x-this.w/2)/this.scale,this.center[1]+(y-this.h/2)/this.scale]);}
  coords() {return ll(this.center);}
  fit(g) {
    let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
    const geoms=g?[g]:this.data.boundary?[this.data.boundary]:this.data.draft.features.map(f=>f.geometry);
    for(const geom of geoms)for(const ring of rings(geom))for(const p of ring) {
      const [x,y]=xy(p);a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);d=Math.max(d,y);
    }
    if(!isFinite(a))return this.draw();
    this.center=[(a+c)/2,(b+d)/2];
    this.scale=Math.min(60,this.w/(c-a||1),this.h/(d-b||1))*(g?.47:.79);
    this.draw();
  }
  zoom(f,p=[this.w/2,this.h/2]) {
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
  // Request only the current screen at native zoom, only when explicitly enabled.
  streetMap() {
    const z=clamp(Math.round(Math.log2(world*this.scale/256)),0,19);
    const n=2**z, span=world/n*this.scale;
    const u=this.w/2-(world/2+this.center[0])*this.scale,v=this.h/2-(world/2+this.center[1])*this.scale;
    for(let i=Math.max(0,Math.floor(-u/span));i<n && u+i*span<this.w;i++){
      for(let j=Math.max(0,Math.floor(-v/span));j<n && v+j*span<this.h;j++){
        const key=[z,i,j].join('/');
        if(!this.cache.has(key)){
          const tile=new Image();this.cache.set(key,tile);
          tile.onload=()=>{if(this.streets)this.requestDraw()};
          tile.onerror=()=>this.actions.message('A street map tile was unavailable. Check your connection.');
          tile.src='https://tile.openstreetmap.org/'+key+'.png';
        }
        const img=this.cache.get(key);
        if(img.naturalWidth)this.ctx.drawImage(img,u+i*span,v+j*span,span+.5,span+.5);
      }
    }
    while(this.cache.size>240)this.cache.delete(this.cache.keys().next().value);
  }
  requestDraw() {
    if(!this.tick)this.tick=requestAnimationFrame(()=>{this.tick=null;this.draw()});
  }
  draw() {
    if(!this.data||!this.w)return;
    const c=this.ctx, w=this.w,h=this.h,cut=this.split*w;
    c.fillStyle='#333c3b';c.fillRect(0,0,w,h);
    c.fillStyle='#ffffff1a';
    for(let i=12;i<w;i+=24)for(let j=12;j<h;j+=24)c.fillRect(i,j,1.3,1.3);
    if(this.streets)this.streetMap();
    else if(this.photo?.naturalWidth){
      const [p,q,r]=this.data.photo.corners.map(v=>this.point(v));
      c.save();c.transform(q[0]-p[0],q[1]-p[1],r[0]-p[0],r[1]-p[1],p[0],p[1]);
      c.drawImage(this.photo,0,0,1,1);c.restore();
    }
    const showRef=['swipe','overlay','ref'].includes(this.mode);
    const showDraft=!['ref','photo'].includes(this.mode);
    const layer=(features,ref,from,to)=>{
      c.save();c.beginPath();c.rect(from,0,to-from,h);c.clip();
      for(const f of features) {
        const p=f.properties,g=f.geometry;
        const path=this.path(g);
        const color=ref?'#ffcf75':p.status==='accepted'?'#86c7ff':p.status==='rejected'?'#fd968f':'#68e6bd';
        const chosen=!ref&&f===this.selection;
        c.setLineDash(!ref&&p.uncertain?[5,3]:[]);
        c.lineWidth=chosen?5:3.3;c.strokeStyle='#08252499';c.stroke(path);
        c.strokeStyle=chosen?'white':color;c.lineWidth=chosen?3:1.75;c.stroke(path);
        c.fillStyle=color+(chosen?'70':ref?'1c':p.status==='rejected'?'14':'31');
        c.fill(path,'evenodd');
      }
      c.restore();
    };
    if(showRef)layer(this.data.references[this.layer]?.features||[],true,0,this.mode==='swipe'?cut:w);
    if(showDraft)layer(this.data.draft.features,false,this.mode==='swipe'?cut:0,w);
    if($('frame').checked&&this.data.boundary&&this.mode!=='photo'){
      const path=this.path(this.data.boundary);
      c.save();c.strokeStyle='#081f2188';c.lineWidth=3;c.stroke(path);
      c.setLineDash([6,5]);c.strokeStyle='#ffffffed';c.lineWidth=1.5;c.stroke(path);c.restore();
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
    $('osmCredit').hidden=!this.streets;
    for(const b of $('mode').children)b.setAttribute('aria-pressed',String(b.dataset.view===this.mode));
    $('background').textContent=this.streets?'Map':this.photo?'Photo':'Background';
    $('background').hidden=!this.streets&&!this.photo;
    $('mode').hidden=!this.streets&&!this.photo&&!this.data.references.length;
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
    const slide=e=>{this.split=clamp(pos(e)[0]/this.w,.02,.98);this.draw()};
    seam.onpointerdown=e=>{seam.setPointerCapture(e.pointerId);slide(e)};
    seam.onpointermove=e=>{if(seam.hasPointerCapture(e.pointerId))slide(e)};
    seam.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){this.split=clamp(this.split+(e.key==='ArrowRight'?.05:-.05),.02,.98);this.draw();e.preventDefault()}};
    this.el.onwheel=e=>{e.preventDefault();this.zoom(Math.exp(-clamp(e.deltaY,-150,150)/420),pos(e))};
    const editable=()=>this.tool==='select'&&['draft','overlay'].includes(this.mode);
    this.el.oncontextmenu=e=>{
      e.preventDefault();if(!editable())return;
      const hit=this.handle(pos(e));if(!hit||hit.mid)return;
      const points=this.selection.geometry.coordinates[0].slice(0,-1);
      points.splice(hit.i,1);this.actions.reshape(points);
    };
    let drag=null,pinch;
    this.el.onpointerdown=e=>{
      if(e.button!==0)return;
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
      if(['ref','photo'].includes(this.mode)||this.mode==='swipe'&&p[0]<this.w*this.split)return;
      const f=this.data.draft.features.findLast(f=>this.ctx.isPointInPath(this.path(f.geometry),p[0]*this.dpr,p[1]*this.dpr,'evenodd'));
      this.actions.pick(f);
    };
  }
}
