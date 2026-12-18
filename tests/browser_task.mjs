// Build a real browser task from repository assets with all network access stubbed.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

globalThis.localStorage = {getItem: () => 'es'};
globalThis.fetch = async path => new Response(await readFile(new URL(path, import.meta.url)));
const { makeTask } = await import('../ui/task.js');
const { t } = await import('../ui/i18n.js');
assert.equal(t('Approve'), 'Aprobar');
const boundary = {
  type: 'Polygon',
  coordinates: [[[-60.61,-33.88],[-60.609,-33.88],[-60.61,-33.881],[-60.61,-33.88]]]
};
const task = await makeTask(boundary, 'Revisá los aleros.', false);

// Reject the old empty editor handoff, including when the rest of the ZIP is valid.
await assert.rejects(makeTask(boundary,'',false,{imagery:{kind:'editor'}}));
await assert.rejects(makeTask(boundary,'',false,{imagery:{kind:'view',file:'view.png'}}));
const {isAerialPhoto}=await import('../ui/imagery.js');
const photo={collection:'openaerialmap',id:'photo',properties:{title:'Ortofoto'},assets:{rgb:{href:'image.tif'}}};
assert.equal(isAerialPhoto(photo),true);
assert.equal(isAerialPhoto({...photo,properties:{title:'Copernicus DEM GLO-30'}}),false);

const {ReviewMap}=await import('../ui/map.js');
const map=Object.create(ReviewMap.prototype),requests=new Map(),calls=[];
map.base='local';
map.cache=new Map([['local/18063/18/17/20',{failed:true}]]);
map.ctx={drawImage:(...args)=>calls.push(args)};
map.paintTile(requests,'18063',18,17,20,0,0,256);
assert.equal(requests.size,1);
assert.ok(requests.get('local/18063/17/8/10').endsWith('/18063/17/10/8'));
map.cache.set('local/18063/17/8/10',{naturalWidth:256});
map.paintTile(new Map(),'18063',18,17,20,0,0,256);
assert.deepEqual(calls[0].slice(1,5),[128,0,128,128]);

// The server can split an event in the middle of a multibyte character.
const {readRun}=await import('../ui/agent.js');
const stream=text=>new Response(new ReadableStream({
  start(c){for(const b of new TextEncoder().encode(text))c.enqueue(Uint8Array.of(b));c.close()}
}),{headers:{'Content-Type':'application/x-ndjson'}});
const updates=[];
const draft=await readRun(stream('{"type":"phase","phase":"trace"}\n{"type":"result","draft":{"name":"Área"}}\n'),e=>updates.push(e));
assert.equal(draft.name,'Área');
assert.deepEqual(updates,[{type:'phase',phase:'trace'}]);
await assert.rejects(readRun(stream('{"type":"error","error":"stopped"}\n'),()=>{}),/stopped/);
await assert.rejects(readRun(stream('{"type":"heartbeat"}\n'),()=>{}));
process.stdout.write(new Uint8Array(await task.arrayBuffer()));
