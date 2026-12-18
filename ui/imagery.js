import { t } from './i18n.js';
// Image readers load on demand. A local file never leaves this browser.
import {xy} from './map.js';
import {bounds} from './task.js';
export const philadelphia='https://data.source.coop/nlebovits/phl-aerial-imagery/catalog.json';
const scriptCache=new Map();
function library(path,hash){
  if(!scriptCache.has(path))scriptCache.set(path,new Promise((resolve,reject)=>{
    const s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/'+path;
    s.integrity='sha384-'+hash;s.crossOrigin='anonymous';s.onload=resolve;
    s.onerror=()=>{scriptCache.delete(path);reject(Error(t('Could not load the GeoTIFF reader. Check your connection.')))};
    document.head.append(s);
  }));
  return scriptCache.get(path);
}
async function readers(){
  await Promise.all([
    library('geotiff@2.1.3/dist-browser/geotiff.js','m5adk5PRgt3JjiYbYoG8oXxc3EgRFKc1aCBgKzyxqxnbYpdiAMlHkR0gVDp03Q/H'),
    library('proj4@2.15.0/dist/proj4.js','xW3INKRIuZiGkhth61Bh5nbna+3oHENli5N2RUsGhI1IuqEnzYMJK9EGgdUVtwo+')
  ]);
}
export function web(href,base){
  const u=new URL(href,base);
  if(u.protocol!=='https:'||u.username||u.password||[...u.searchParams.keys()].some(k=>/signature|token|key|^sig$|credential/i.test(k)))
    throw Error(t('Use a public HTTPS link without credentials.'));
  return u.href;
}
async function metadata(url){
  const r=await fetch(url,{credentials:'omit'});
  if(!r.ok)throw Error(t('Could not read the catalog or item. Check the URL and CORS.'));
  return r.json();
}
const intersect=([w,s,e,n],[a,b,c,d])=>w<c&&e>a&&s<d&&n>b;
const center=([w,s,e,n])=>[(w+e)/2,(s+n)/2];
const union=boxes=>boxes.reduce(([w,s,e,n],[a,b,c,d])=>[Math.min(a,w),Math.min(s,b),Math.max(c,e),Math.max(d,n)],[180,90,-180,-90]);
const extent=points=>points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],[Infinity,Infinity,-Infinity,-Infinity]);
const corners=([w,s,e,n])=>[[w,n],[e,n],[w,s],[e,s]];
const bound=(v,a,b)=>Math.max(a,Math.min(v,b));
function status(msg=''){
  const node=document.getElementById('sourceStatus');
  node.hidden=!msg;node.textContent=msg;
}
async function projection(code){
  const p=window.proj4;
  if(code===2272)p.defs('EPSG:2272','+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs');
  if(!Number.isInteger(code)||code===32767)throw Error(t('Use a GeoTIFF with a registered EPSG code.'));
  const id='EPSG:'+code;
  if(!p.defs(id)){
    if([326,327].includes(Math.floor(code/100))){
      p.defs(id,'+proj=utm +zone='+(code%100)+(code>=32700?' +south':'')+' +datum=WGS84 +units=m');
    }else{
      const r=await fetch('https://epsg.io/'+code+'.proj4');
      const def=await r.text();
      if(!r.ok||!def.startsWith('+proj='))throw Error(t('Unknown projection {id}. Reproject to EPSG:3857.',{id}));
      p.defs(id,def.trim());
    }
  }
  return p('EPSG:4326',id);
}
async function openTiff(input){
  const local=input instanceof File;
  const tiff=local?await GeoTIFF.fromBlob(input):await GeoTIFF.fromUrl(web(input),{allowFullFile:false,blockSize:65536,cacheSize:80});
  const first=await tiff.getImage(),keys=first.getGeoKeys()||{};
  const proj=await projection(keys.ProjectedCSTypeGeoKey||keys.GeographicTypeGeoKey);
  const fd=first.getFileDirectory(),matrix=fd.ModelTransformation;
  const [x,y]=first.getOrigin(),[rx,ry]=first.getResolution();
  const [a,b,c,d,e,f]=matrix?[matrix[0],matrix[1],matrix[3],matrix[4],matrix[5],matrix[7]]:[rx,0,x,0,ry,y];
  const det=a*e-b*d;
  if(!det||first.getSamplesPerPixel()<3||!fd.BitsPerSample.slice(0,3).every(n=>n===8))
    throw Error(t('Use a georeferenced 8-bit RGB image.'));
  const lonlat=(i,j)=>proj.inverse([a*i+b*j+c,d*i+e*j+f]);
  const pixel=pt=>{
    const [u,v]=proj.forward(pt);
    return [((u-c)*e-(v-f)*b)/det,((v-f)*a-(u-c)*d)/det];
  };
  const w=first.getWidth(),h=first.getHeight();
  const bbox=extent(corners([0,0,w,h]).map(([i,j])=>lonlat(i,j)));
  const levels=[first];
  const count=await tiff.getImageCount();
  for(let i=1;i<count;i++){
    const im=await tiff.getImage(i);
    if(im.getSamplesPerPixel()>=3&&im.getWidth()<w&&Math.abs(im.getWidth()/im.getHeight()-w/h)<.05)levels.push(im);
  }
  levels.sort((a,b)=>a.getWidth()-b.getWidth());
  async function windowImage(view,scale){
    const [l,t,r,bottom]=extent(corners(view).map(pixel));
    const u=xy(lonlat(0,0)),v=xy(lonlat(w,0));
    const target=Math.hypot(u[0]-v[0],u[1]-v[1])*scale;
    const im=levels.find(m=>m.getWidth()>=target*.86)||first;
    const sx=im.getWidth()/w,sy=im.getHeight()/h;
    const X=i=>bound(i,0,im.getWidth()),Y=i=>bound(i,0,im.getHeight());
    const i=X(Math.floor(l*sx)),j=Y(Math.floor(t*sy)),k=X(Math.ceil(r*sx)),m=Y(Math.ceil(bottom*sy));
    if(k<=i||m<=j)return null;
    if((k-i)*(m-j)>12000000)throw Error(t('Zoom in for more detail. This view needs a smaller overview.'));
    const ratio=Math.min(1,2700/Math.max(k-i,m-j));
    const width=Math.ceil((k-i)*ratio),height=Math.ceil((m-j)*ratio);
    const rgb=await im.readRGB({window:[i,j,k,m],width,height,interleave:true});
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d'),buf=ctx.createImageData(width,height);
    for(let n=0,s=0;n<buf.data.length;n+=4,s+=3){
      buf.data[n]=rgb[s];buf.data[n+1]=rgb[s+1];buf.data[n+2]=rgb[s+2];buf.data[n+3]=255;
    }
    ctx.putImageData(buf,0,0);
    return {canvas,points:[lonlat(i/sx,j/sy),lonlat(k/sx,j/sy),lonlat(i/sx,m/sy)]};
  }
  return {bbox,windowImage};
}

// Search results can include elevation rasters and other non-photographic products.
const terrain = /(?:^|[\s_./-])(?:dem|dtm|dsm|elevation|terrain|hillshade|mdt|mde|mds|elevaci[oó]n)(?=$|[\s_./-])/i;
function photoAsset(item){
  return Object.values(item.assets||{}).filter(a=>a?.href &&
    (/\.tiff?(?:[?#]|$)/i.test(a.href)||a.type?.includes('image/tiff')) &&
    !terrain.test([a.title,a.href,...(a.roles||[])].join(' ')) &&
    !a.roles?.some(role=>['thumbnail','overview','mask'].includes(role)));
}
export function isAerialPhoto(item){
  const p=item?.properties;
  if(!p||!item.id||(item.collection&&item.collection!=='openaerialmap'))return false;
  if(terrain.test([item.id,p.title,p['oam:product_type']].join(' ')))return false;
  return photoAsset(item).length>0;
}
function asset(item,url){
  const candidates=item.collection==='openaerialmap'?photoAsset(item):Object.values(item.assets||{}).filter(a=>/\.tiff?(\?|$)/i.test(a.href)||a.type?.includes('image/tiff'));
  const tif=candidates.find(a=>a.roles?.includes('data'))||candidates[0];
  if(!tif)throw Error(t('This item has no GeoTIFF asset.'));
  return {id:item.id,item:url,href:web(tif.href,url),date:item.properties?.datetime||item.properties?.start_datetime||null,bbox:item.bbox||item.extent?.spatial?.bbox[0]};
}
async function indexedItems(url,links,index){
  const {parquetReadObjects}=await import('https://cdn.jsdelivr.net/npm/hyparquet@1.18.0/+esm');
  const response=await fetch(web(index.href,url),{credentials:'omit'});
  if(!response.ok||Number(response.headers.get('content-length'))>32000000)throw Error(t('Use a smaller, readable collection index.'));
  const rows=await parquetReadObjects({file:await response.arrayBuffer(),columns:['id','bbox']});
  const byID=new Map(links.map(l=>[decodeURIComponent(new URL(l.href,url).pathname.split('/').pop()).replace(/\.geo?json$|\.json$/i,''),l.href]));
  return rows.map(({id,bbox})=>{
    const name=byID.get(String(id));
    const box=Array.isArray(bbox)?bbox:[bbox.xmin,bbox.ymin,bbox.xmax,bbox.ymax];
    if(!name||!box.every(Number.isFinite))throw Error(t('Expected item filenames matching their IDs and geographic bboxes.'));
    return {id,bbox:box,item:web(name,url)};
  });
}
async function records(doc,url){
  const links=(doc.links||[]).filter(l=>l.rel==='item');
  const index=(doc.links||[]).find(l=>l.rel==='items'&&/parquet/.test(l.type||l.href))||doc.assets?.['geoparquet-items'];
  if(doc.type==='Feature')return [asset(doc,url)];
  if(doc.features)return doc.features.map(t=>asset(t,url));
  if(!links.length&&doc.assets)return [asset({...doc,bbox:doc.extent?.spatial?.bbox[0]},url)];
  if(index&&links.length)return indexedItems(url,links,index);
  if(links.length>24)throw Error(t('For large catalogs, choose a collection with an items.parquet index or paste an item link.'));
  const items=[];
  for(const l of links){
    const href=web(l.href,url);
    items.push(asset(await metadata(href),href));
  }
  return items;
}
export async function connect(input,root){
  await readers();
  if(input instanceof File||/\.tiff?(\?|$)/i.test(input)){
    const local=input instanceof File;
    const source=local?input:web(input);
    const tiff=await openTiff(source);
    const info={kind:local?'local':'cog',title:local?input.name:'Remote GeoTIFF'};
    const layer=new Raster(info,[{bbox:tiff.bbox,href:local?'target.tif':source,reader:Promise.resolve(tiff)}]);
    if(local)layer.file=input;
    return layer;
  }
  const url=web(input),doc=await metadata(url);
  const children=(doc.links||[]).filter(l=>l.rel==='child');
  if(children.length)return {children:children.map(l=>({url:web(l.href,url),name:l.title||web(l.href,url).split('/').slice(-2,-1)[0]||l.href})),root:root||url,title:doc.title||doc.id};
  const items=await records(doc,url);
  if(!items.length||items.some(x=>x.bbox?.length!==4))throw Error(t('Choose a collection with georeferenced RGB items.'));
  const title=(root===philadelphia?'Philadelphia · ':'')+(doc.title||doc.properties?.title||doc.id);
  return new Raster({kind:'stac',catalog:root||url,collection:url,title,license:doc.license||doc.properties?.license||'unspecified',credit:doc.properties?.['oam:producer_name']},items);
}

class Raster{
  constructor(info,items){
    this.info=info;this.items=items;this.bbox=union(items.map(t=>t.bbox));
    const [lon,lat]=center(this.bbox);
    const distance=item=>{const [x,y]=center(item.bbox);return Math.hypot(x-lon,y-lat)};
    this.focus=center(items.reduce((a,b)=>distance(a)<distance(b)?a:b).bbox);
    this.canvases=[];this.serial=0;
  }
  pause(){clearTimeout(this.timer);this.key='';this.serial++}
  overlaps(box){return this.items.filter(t=>intersect(box,t.bbox))}
  async resolve(record){
    if(!record.href){
      record.lookup??=metadata(record.item).then(doc=>asset(doc,record.item));
      try{Object.assign(record,await record.lookup)}
      finally{delete record.lookup}
    }
    return record;
  }
  async task(area){
    const hits=this.overlaps(bounds(area));
    if(!hits.length)throw Error(t('The boundary is outside this imagery. Change imagery or redraw.'));
    // Resolve a small selection to concrete COG URLs. Larger requests retain
    // the item links for the agent to resolve as it works through each block.
    if(hits.length<=12){
      for(const row of hits)await this.resolve(row);
    }
    return {...this.info,items:hits.map(({id,href,item,bbox,date})=>({id,href,item,bbox,date}))};
  }
  draw(map){
    for(const {canvas,points} of this.canvases){
      const [p,q,r]=points.map(v=>map.point(v)),c=map.ctx;
      c.save();
      c.transform((q[0]-p[0])/canvas.width,(q[1]-p[1])/canvas.width,(r[0]-p[0])/canvas.height,(r[1]-p[1])/canvas.height,...p);
      c.drawImage(canvas,0,0);c.restore();
    }
    const key=[...map.center,map.scale,map.w,map.h].join('/');
    if(this.key===key)return;
    this.pause();this.key=key;
    const view=[...map.at([0,map.h]),...map.at([map.w,0])],serial=this.serial;
    this.timer=setTimeout(()=>this.refresh(map,view,serial),260);
  }
  async refresh(map,view,serial){
    const hits=this.overlaps(view);
    if(!hits.length)return status(t('Outside the image extent. Choose Fit map.'));
    if(hits.length>12)return status(t('Zoom in to load individual images.'));
    status(t('Reading imagery…'));
    const pending=hits.slice(),frames=[];
    const errors=[];
    const worker=async()=>{
      while(serial===this.serial&&pending.length){
        const item=pending.shift();
        try{
          await this.resolve(item);
          if(serial!==this.serial)return;
          item.reader??=openTiff(item.href);
          const reader=await item.reader;
          if(serial!==this.serial)return;
          const frame=await reader.windowImage(view,map.scale);
          if(frame&&serial===this.serial){
            frames.push(frame);this.canvases=frames;map.requestDraw();
          }
        }catch(e){if(!this.file)delete item.reader;errors.push(e.message)}
      }
    };
    await Promise.all([worker(),worker()]);
    if(serial!==this.serial)return;
    this.canvases=frames;
    for(const item of this.items)if(!this.file&&!hits.includes(item))delete item.reader;
    map.requestDraw();
    status(errors.length?t('Imagery unavailable · {detail}',{detail:errors[0].slice(0,100)}):'');
  }
}
