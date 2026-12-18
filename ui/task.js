import { getLanguage, locale, t } from './i18n.js';
import { rings, valid, xy, areaM2 } from './map.js';

// The default open photo. Exclude map tiles, comparison outlines and decisions.
export const sample={
  data:'../examples/pergamino/W.webp',
  corners:[[-60.61474223,-33.8830883],[-60.61366179,-33.88306737],[-60.61471714,-33.88398943]],
  date:'2022-08-01',
  credit:'Municipalidad de Pergamino · OpenAerialMap · CC BY-SA 4.0',
  license:'https://creativecommons.org/licenses/by-sa/4.0/',
  url:'https://api.imagery.hotosm.org/stac/collections/openaerialmap/items/62f135bd140bec00067db8f1'
};

export const prompt='Unpack the Tandem task and follow SKILL.md and request.json. Map every building in boundary.geojson. Coordinate tracing and review agents where available. Use earlier imagery and Sentinel-2 NDVI when available. Map visible roofs even with incomplete data. Report the sources used and any gaps. Return reviewed.tandem.json and reviewed.geojson with all decisions pending. Do not upload to OSM.';

export function bounds(g){
  const box=[180,90,-180,-90];
  for(const ring of rings(g))for(const [x,y] of ring){
    box[0]=Math.min(box[0],x);box[2]=Math.max(box[2],x);
    box[1]=Math.min(box[1],y);box[3]=Math.max(box[3],y);
  }
  return box;
}

export function checkArea(g){
  const [w,s,e,n]=bounds(g);
  if(w>=e||s>=n||s< -80||n>84||w< -180||e>180||e-w>2||n-s>2)
    throw Error(t('Choose a neighborhood between 80° S and 84° N, at most 2° across.'));
  for(const ring of rings(g)){
    if(ring.length<4||ring.some(([x,y])=>!Number.isFinite(x)||!Number.isFinite(y))||
       ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1]||
       (ring.length<2500&&!valid(ring.slice(0,-1))))
      throw Error(t('Use closed polygons without crossings or repeated corners.'));
  }
}
export function sizeLabel(g){
  const parts=g.type==='Polygon'?[g.coordinates]:g.coordinates;
  let m=0;
  for(const part of parts)part.forEach((ring,i)=>{m+=(i?-1:1)*areaM2({coordinates:[ring]})});
  if(m>=1e6)return (m/1e6).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+' km²';
  if(m>=1e4)return (m/1e4).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})+' ha';
  return Math.round(m).toLocaleString(locale())+' m²';
}
export function catalogURL(g){
  return 'https://api.imagery.hotosm.org/stac/search?bbox='+bounds(g).join(',')+'&collections=openaerialmap&limit=50';
}
export function covered(g){
  const [[x,y],[a,b],[c,d]]=sample.corners.map(xy);
  const det=(a-x)*(d-y)-(c-x)*(b-y);
  return rings(g).every(r=>r.every(p=>{
    const [u,v]=xy(p);
    const i=((u-x)*(d-y)-(v-y)*(c-x))/det, j=((v-y)*(a-x)-(u-x)*(b-y))/det;
    return i>=0&&i<=1&&j>=0&&j<=1;
  }));
}

// A small, uncompressed ZIP written in the browser. All paths are constants.
const encode=s=>new TextEncoder().encode(s);
async function checksum(data){
  let crc=-1;
  if(data instanceof Blob){
    for(let i=0;i<data.size;i+=4194304){
      const bytes=new Uint8Array(await data.slice(i,i+4194304).arrayBuffer());
      crc=crc32(bytes,crc);
    }
  }else crc=crc32(data,crc);
  return ~crc;
}
function crc32(bytes,crc){
  for(const b of bytes){
    crc^=b;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return crc;
}
async function zip(entries){
  const local=[],central=[];
  let offset=0,length=0;
  const u16=v=>[v&255,v>>>8&255];
  const u32=v=>[...u16(v),...u16(v>>>16)];
  for(const [path,data] of entries){
    const name=encode(path),len=data.size??data.length,size=u32(len);
    const fields=[...u16(20),...u16(0),...u16(0),...u16(0),...u16(33),
      ...u32(await checksum(data)),...size,...size,...u16(name.length),...u16(0)];
    const file=new Uint8Array([80,75,3,4,...fields,...name]);
    const record=new Uint8Array([80,75,1,2,...u16(20),...fields,...u16(0),
      ...u16(0),...u16(0),...u32(0),...u32(offset),...name]);
    local.push(file,data);central.push(record);
    offset+=file.length+len;length+=record.length;
  }
  const count=u16(entries.length);
  const end=new Uint8Array([80,75,5,6,0,0,0,0,...count,...count,...u32(length),...u32(offset),0,0]);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
async function asset(url){
  const r=await fetch(url);
  if(!r.ok||r.headers.get('content-type')?.includes('text/html'))throw Error(t('Could not load {path}. Check the connection and try again.',{path:url}));
  return new Uint8Array(await r.arrayBuffer());
}
export async function makeTask(boundary,notes,includeSample,{imagery,file,viewImage,evidence=[]}={}){
  checkArea(boundary);
  if(imagery?.kind==='editor'||(imagery?.kind==='view'&&(!viewImage?.size||imagery.file!=='view.png'))){
    throw Error(t('No image attached. Fit the boundary, wait for the imagery to load and retry, or choose another image.'));
  }
  const paths=['LICENSE','NOTICE','SKILL.md','SKILL.es.md','scripts/language.py','pyproject.toml','uv.lock','scripts/discover.py','scripts/registration.py','scripts/edges.py','scripts/shifts.py','scripts/walls.py','scripts/subdivisions.py','scripts/tandem.py','scripts/aerial.py','scripts/disagreement.py','scripts/review.py'];
  const files=await Promise.all(paths.map(async path=>[path,await asset('../'+path)]));
  const request={
    language:getLanguage(),
    task:'Trace all visible permanent buildings in the boundary for human review.',
    mapperInstructions:notes.trim(),boundary:'boundary.geojson',
    imagerySearch:catalogURL(boundary),
    outputs:['reviewed.tandem.json','reviewed.geojson']
  };
  if(includeSample&&covered(boundary)){
    const {data,...info}=sample;
    files.push(['sample.webp',await asset(data)]);
    request.sample={...info,file:'sample.webp',processing:'Cropped and aligned to the satellite grid. Corners are top left, top right, bottom left in WGS84.'};
  }
  if(imagery)request.imagery=imagery;
  if(viewImage)files.push(['view.png',viewImage]);
  if(file)files.push(['target.tif',file]);
  request.prefer=['historical-imagery','sentinel-2-ndvi'];
  request.inputs=[];
  for(const [i,{kind,date,blob}] of evidence.entries()){
    if(!['history','ndvi'].includes(kind)||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error(t('Set the date for each imagery attachment.'));
    const path=kind+'-'+i+'.tif';
    request.inputs.push({kind,date,path,source:blob.name});files.push([path,blob]);
  }
  if(files.reduce((sum,[,f])=>sum+(f.size??f.length),0)>2000000000)throw Error(t('Crop the attachments or use remote imagery for this area.'));
  const geo={type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:boundary}]};
  files.push(['boundary.geojson',encode(JSON.stringify(geo))],['request.json',encode(JSON.stringify(request,null,2))]);
  return zip(files);
}
