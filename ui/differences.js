// Keep the evidence frozen. Only the active side belongs in the editable draft.
import {valid} from './map.js';

const uniqueIndex = list => {
  const index = new Map(list.map(f=>[String(f.id),f]));
  return index.size===list.length ? index : new Map();
};
const editable = f => {
  const g=f?.geometry, r=g?.coordinates?.[0];
  return g?.type==='Polygon' && g.coordinates.length===1 && Array.isArray(r)
    && r.every(p=>Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
      && Math.abs(p[0])<=180 && Math.abs(p[1])<=85.05)
    && r.length>=4 && r[0].join(',')===r.at(-1).join(',') && valid(r.slice(0,-1));
};

export function differences(db){
  const groups=db.evidence?.outlineGroups;
  if(!Array.isArray(groups))return [];
  const layer=db.references.findIndex(l=>l.kind==='comparison-pass' ||
    (db.study==='pergamino' && l.name==='Satellite run 2'));
  const other=layer<0?new Map():uniqueIndex(db.references[layer].features);
  const draft=uniqueIndex(db.draft.features);
  const seenA=new Set(),seenB=new Set(),cases=[];
  for(const [index,g] of groups.entries()){
    if(![0,1,2].includes(g?.priority)||!Array.isArray(g.a)||!Array.isArray(g.b))continue;
    const a=g.a.map(String),b=g.b.map(String);
    if(!(a.length+b.length) || (layer<0 && b.length))continue;
    const saved=db.differenceReview?.[index];
    if(saved&&(!['a','b','unsure'].includes(saved.choice)||!['a','b'].includes(saved.active)
       ||(saved.choice!=='unsure'&&saved.choice!==saved.active)
       ||(saved.active==='b'&&!saved.parked)
       ||(saved.parked&&saved.parked.length!==(saved.active==='b'?a:b).length)))continue;
    const ids=saved?.ids??a;
    if(!Array.isArray(ids)||ids.length!==(saved?.active==='b'?b:a).length
       ||ids.some(id=>!draft.has(id)||seenA.has(id))||b.some(id=>!other.has(id)||seenB.has(id))
       ||new Set(ids).size!==ids.length || new Set(b).size!==b.length)continue;
    ids.forEach(id=>seenA.add(id));
    b.forEach(id=>seenB.add(id));
    cases.push({index,layer,a,b,priority:g.priority,other:b.map(id=>other.get(id))});
  }
  return cases.sort((x,y)=>x.priority-y.priority);
}

export function viewCase(db,c){
  const saved=db.differenceReview?.[c.index];
  const ids=new Set(saved?.ids??c.a);
  const active=db.draft.features.filter(f=>ids.has(f.id));
  const swapped=saved?.active==='b';
  const inactive=saved?.parked??c.other;
  if(!Array.isArray(inactive)||active.length!==ids.size ||
     inactive.length!==(swapped?c.a:c.b).length)throw Error('Invalid comparison');
  const a=swapped?inactive:active,b=swapped?active:inactive;
  return {a,b,active,swapped,choice:saved?.choice,canUseOther:b.every(editable)};
}

function alternative(c,draft,original){
  const used=new Set(draft.map(f=>f.id));
  return c.other.map((f,i)=>{
    const same=original.length===1&&c.b.length===1?original[0]:null;
    const prefix='alternative-'+(c.index+1)+'-'+(i+1);
    let id=prefix, n=1;
    while(used.has(id))id=prefix+'-'+n++;
    // Reference tags, approvals and object IDs must never enter the draft.
    return {type:'Feature',id:same?.id??id,geometry:structuredClone(f.geometry),
      properties:{tags:structuredClone(same?.properties.tags??{building:'yes'}),
        reviewNote:same?.properties.reviewNote??'',status:'pending',uncertain:true,
        alternativeOf:c.b[i]}};
  });
}

// A decision is one undo operation, even for a split, merge or empty side.
// Save the inactive features with their own edits so switching back is lossless.
export function decideCase(db,c,choice){
  if(!['a','b','unsure'].includes(choice))throw Error('Invalid choice');
  const list=db.draft.features;
  const prev=db.differenceReview?.[c.index];
  const {active,swapped,canUseOther}=viewCase(db,c);
  const side=swapped?'b':'a';
  const switchSides=choice!=='unsure' && choice!==side;
  if(choice==='b' && !canUseOther)throw Error('Unsupported outline');
  let incoming=active;
  if(switchSides)incoming=prev?.parked??alternative(c,list,active);
  const old=new Set(active);
  const out=list.filter(f=>!old.has(f));
  const used=new Set(out.map(f=>f.id));
  const insert=incoming.map(f=>{
    if(!editable(f)||typeof f.id!=='string'||used.has(f.id)||!f.properties?.tags)throw Error('Invalid replacement');
    used.add(f.id);
    const copy=structuredClone(f);
    copy.properties.status='pending';
    if(choice==='unsure')copy.properties.uncertain=true;
    return copy;
  });
  const original=list.slice();
  const at=active.length?list.indexOf(active[0]):list.length;
  if(switchSides)out.splice(at,0,...insert);
  const next=switchSides?out:list.map(f=>old.has(f)?insert[active.indexOf(f)]:f);
  // Keep the array identity used by the editor's per-roof undo stack.
  list.length=0;
  for(const f of next)list.push(f);
  db.differenceReview??={};
  db.differenceReview[c.index]={choice,active:switchSides?choice:side,
    ids:insert.map(f=>f.id),parked:switchSides?active:prev?.parked};
  return ()=>{
    list.length=0;
    for(const f of original)list.push(f);
    if(prev)db.differenceReview[c.index]=prev;
    else delete db.differenceReview[c.index];
    if(!Object.keys(db.differenceReview).length)delete db.differenceReview;
  };
}

export function reviewLog(db,cases){
  return cases.map(c=>{
    const saved=db.differenceReview?.[c.index];
    const choice=saved?.choice;
    return {draft:c.a,comparison:c.b,
      decision:choice==='a'?'draft':choice==='b'?'comparison':choice==='unsure'?'unsure':'pending',
      draftIds:saved?.ids??c.a};
  });
}

// A small recovery aid for reopening the exact same untouched draft. Store only
// decisions, never imagery, notes or geometry. Full sessions use Save work.
export async function choiceKey(db,cases){
  if(!cases.length||!globalThis.crypto?.subtle)return null;
  const inputs=[db.source,db.date,db.boundary,db.draft.features.map(f=>[f.id,f.geometry]),
    cases.map(c=>[c.index,c.a,c.b,c.other.map(f=>f.geometry)])];
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(inputs)));
  return 'tandem.differences.'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}
