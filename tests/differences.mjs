import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {differences,viewCase,decideCase,reviewLog,choiceKey} from '../ui/differences.js';

const read=async name=>JSON.parse(await readFile(new URL('../examples/'+name+'.json',import.meta.url)));
const groups=await read('pergamino-differences');
let count=0,onlyInOther=0;
for(const [key,rows] of Object.entries(groups)){
  const db=await read('pergamino/'+key);
  db.study='pergamino';
  db.evidence.outlineGroups=rows;
  const cases=differences(db);
  assert.equal(cases.length,rows.length);
  const before=JSON.stringify(db),restore=[];
  for(const c of cases){
    count++;
    if(!c.a.length)onlyInOther++;
    const start=db.draft.features.length;
    const {a,b}=viewCase(db,c);
    assert.deepEqual(a.map(f=>f.id).sort(),c.a.slice().sort());
    assert.deepEqual(b.map(f=>f.id),c.b);
    restore.push(decideCase(db,c,'b'));
    assert.equal(db.draft.features.length,start-c.a.length+c.b.length);
    assert.equal(new Set(db.draft.features.map(f=>f.id)).size,db.draft.features.length);
    assert.ok(viewCase(db,c).active.every(f=>f.properties.status==='pending'));
    const reopened=JSON.parse(JSON.stringify(db));
    const item=differences(reopened).find(row=>row.index===c.index);
    assert.equal(viewCase(reopened,item).choice,'b');
    assert.equal(reviewLog(reopened,[item])[0].decision,'comparison');
    assert.deepEqual(viewCase(reopened,item).a.map(f=>f.geometry),a.map(f=>f.geometry));
    decideCase(reopened,item,'a');
    assert.equal(reopened.draft.features.length,start);
    assert.deepEqual(viewCase(reopened,item).active.map(f=>f.id),a.map(f=>f.id));
  }
  for(const revert of restore.reverse())revert();
  assert.equal(JSON.stringify(db),before);
}
assert.equal(count,10);
assert.equal(onlyInOther,4);

// Real job shape. IDs are local to a pass. Reference metadata is untrusted.
const roof=(id,x)=>({type:'Feature',id,properties:{tags:{building:'house'},status:'accepted'},
  geometry:{type:'Polygon',coordinates:[[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]]}});
const db={
  draft:{features:[roof('x',1),roof('alternative-2-1',2)]},
  references:[{kind:'comparison-pass',features:[roof('x',3),roof('y',4),roof('q',5)]}],
  evidence:{outlineGroups:[
    {priority:1,a:['x'],b:['x']},{priority:2,a:[],b:['y']},
    {priority:0,a:['alternative-2-1'],b:['q']},{priority:3,a:[],b:[]}
  ]}
};
const cases=differences(db);
assert.deepEqual(cases.map(c=>c.index),[2,0,1]);
const key=await choiceKey(db,cases);
assert.equal(key,await choiceKey(structuredClone(db),cases));
db.references[0].features[0].properties.tags.name='must never be imported';
const a=db.draft.features[0];
a.properties.reviewNote='keep me';
a.properties.tags.building='school';
decideCase(db,cases[1],'b');
assert.deepEqual(db.draft.features[0].properties.tags,{building:'school'});
assert.equal(db.draft.features[0].properties.reviewNote,'keep me');
assert.equal(db.draft.features[0].properties.status,'pending');
assert.notEqual(key,await choiceKey(db,cases));
const fallback=decideCase(db,cases[2],'b');
const added=db.draft.features.at(-1);
assert.notEqual(added.id,'alternative-2-1');
assert.deepEqual(added.properties.tags,{building:'yes'});
added.properties.tags.name='my edit';
decideCase(db,cases[2],'a');
decideCase(db,cases[2],'b');
assert.equal(db.draft.features.at(-1).properties.tags.name,'my edit');
decideCase(db,cases[2],'unsure');
assert.equal(db.draft.features.at(-1).properties.uncertain,true);
assert.equal(reviewLog(db,cases)[2].decision,'unsure');
fallback();
assert.equal(db.draft.features.length,2);
const single={draft:db.draft,references:[]};
assert.deepEqual(differences(single),[]);
const bad=structuredClone(db);
bad.references[0].features[1].geometry.type='MultiPolygon';
const missing=differences(bad)[2];
assert.equal(viewCase(bad,missing).canUseOther,false);
const untouched=structuredClone(bad);
assert.throws(()=>decideCase(bad,missing,'b'));
assert.deepEqual(bad,untouched);


// A damaged saved choice must not silently remove or overwrite another roof.
const broken=structuredClone(db);
broken.differenceReview[1]={choice:'b',active:'b',ids:['x']};
assert.ok(!differences(broken).some(c=>c.index===1));
const unrelated=structuredClone(db);
unrelated.references[0].kind='year';
assert.deepEqual(differences(unrelated),[]);
