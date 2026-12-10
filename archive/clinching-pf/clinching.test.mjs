import assert from 'node:assert/strict';
import fs from 'node:fs';
import {diagram,standings,solve,conditions} from './clinching.js';

// Exhaust all 3^8 partial truth tables on three bits, including holes.
for (let code=0;code<6561;code++) {
  const labels=Array.from({length:8},(_,i)=>Math.floor(code/3**i)%3);
  const d=diagram(3);
  function build(label,i=0,x=0) {
    return i===3 ? Number(labels[x]===label) :
      d.node(i,build(label,i+1,x),build(label,i+1,x|(1<<i)));
  }
  const list=d.reorder(build(1),build(2),[2,0,1]);
  const expected=[], actual=[];
  const hits=(mask,value,label)=>labels.some((l,x)=>l===label && (x&mask)===(value&mask));
  for (let m=0;m<8;m++) for (let v=0;v<8;v++) {
    if ((v&~m) || !hits(m,v,1) || hits(m,v,2)) continue;
    if ([1,2,4].every(b=>!(m&b)||hits(m^b,v,2))) expected.push(8*m+v);
  }
  for (let i=0;i<list.length;i+=2) actual.push(8*list[i]+list[i+1]);
  assert.deepEqual(actual.sort((a,b)=>a-b),expected);
  // Compare actual sets of winning vertices, independently of closures.
  function event(cube) {
    return labels.reduce((set,label,x)=>label===1 && (x&(cube>>3))===(cube&7)
      ? set|(1<<x) : set,0);
  }
  const maximal=expected.filter(c=>!expected.some(d=>
    event(c)!==event(d) && (event(c)&event(d))===event(c)));
  const filtered=d.reorder(build(1),build(2),[2,0,1],true);
  const kept=[];
  for (let i=0;i<filtered.length;i+=2) kept.push(8*filtered[i]+filtered[i+1]);
  assert.deepEqual(kept.sort((a,b)=>a-b),maximal);
  // Dynamic programming over actual winning vertices, independent of the
  // solver's row reductions, bounds and choice among equally small covers.
  const costs=new Map([[0,0]]);
  for (const cube of expected) for (const [covered,cost] of [...costs]) {
    const more=covered|event(cube);
    costs.set(more,Math.min(costs.get(more)??Infinity,cost+1));
  }
  const universe=event(0);
  const cover=d.reorder(build(1),build(2),[2,0,1],'minimum');
  assert.equal(cover.length/2,costs.get(universe));
  let covered=0;
  for (let i=0;i<cover.length;i+=2) {
    const cube=8*cover[i]+cover[i+1];
    assert.ok(expected.includes(cube));
    covered|=event(cube);
  }
  assert.equal(covered,universe);
}
console.log('All 6,561 partial truth tables passed.');
const data=JSON.parse(fs.readFileSync('data/sleeper.json'));
const teams=standings(data);
if (data.currentWeek===13) for (const team of teams) {
  const saved=data.teams.find(t=>t.id===team.id);
  assert.equal(team.pf,Math.round(saved.pf*100));
  assert.equal(team.wins,saved.wins+saved.ties/2);
}
for (const x of data.weeks[14].flat()) x.points=999;
assert.deepEqual(standings(data),teams);
let seed=1234;
function random() { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/2**32; }
for (const [t,team] of teams.entries()) {
  const list=solve(teams,team.id);
  const unique=new Set();
  for (let i=0;i<list.length;i+=2) {
    const m=list[i], v=list[i+1];
    unique.add((BigInt(m)<<29n)|BigInt(v));
    assert.equal(v&~m,0);
    if (i<40) assert.equal(conditions(teams,team.id,m,v).length,m.toString(2).replaceAll('0','').length);
  }
  assert.equal(unique.size,list.length/2);
  // Score actual weeks independently, with narrow and very wide PF swings.
  for (let trial=0;trial<500;trial++) {
    const scores=teams.map(()=>random()*(trial%2?12000:150000));
    const median=scores.slice().sort((a,b)=>a-b)[5];
    const wins=teams.map((x,i)=>x.wins+(scores[i]>median)+(scores[i]>scores[i^1]));
    const pf=teams.map((x,i)=>x.pf+scores[i]);
    let bits=0, ahead=0, p=18;
    for (let i=0;i<12;i++) {
      const j=3*(i>>1);
      if (!(i%2) && scores[i]>scores[i+1]) bits|=1<<j;
      if (scores[i]>median) bits|=1<<(j+1+i%2);
      if (i===t) continue;
      if (pf[i]>pf[t]) bits|=1<<p;
      p++;
      if (wins[i]>wins[t] || (wins[i]===wins[t] && pf[i]>pf[t])) ahead++;
    }
    let hit=false;
    for (let i=0;i<list.length;i+=2) if ((bits&list[i])===list[i+1]) { hit=true; break; }
    assert.equal(hit,ahead<6,team.name);
  }
  console.log(team.name,list.length/2);
}
