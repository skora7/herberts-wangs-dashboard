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
// Materialize the best and worst compatible score vectors independently.
// Within each score group, median and H2H wins give a topological order.
const vertices=[];
for (let bits=0;bits<1<<18;bits++) {
  const top=teams.map((_,i)=>(bits>>(3*(i>>1)+1+i%2))&1);
  if (top.reduce((a,b)=>a+b)!==6) continue;
  const won=teams.map((_,i)=>((bits>>(3*(i>>1)))&1)^(i%2));
  if (top.some((v,i)=>v>top[i^1] && !won[i])) continue;
  vertices.push({bits,top,won});
}
for (const [t,team] of teams.entries()) {
  const covers=[0,1,2,3].map(target=>solve(teams,team.id,target));
  for (const cards of covers) for (let i=0;i<cards.length;i+=2) {
    assert.equal(cards[i]>>>18,0);
    assert.equal(conditions(teams,team.id,cards[i],cards[i+1]).length,
      cards[i].toString(2).replaceAll('0','').length);
  }
  for (const {bits,top,won} of vertices) {
    const wins=teams.map((x,i)=>x.wins+top[i]+won[i]);
    const ranks=[false,true].map(best=>{
      const pf=teams.map((x,i)=>{
        // Teams forced onto the unfavorable side of the target score sit
        // within one historical PF unit. The rest get a decisive PF swing.
        const near=best ? top[i]>top[t] || (i===(t^1) && won[i])
                        : top[i]<top[t] || (i===(t^1) && !won[i]);
        const band=i===t?0:(near?1:-10000000)*(best?1:-1);
        return x.pf+band*.25+(top[i]*32+won[i]*16+i)/1000;
      });
      return 1+teams.filter((_,i)=>wins[i]>wins[t] || (wins[i]===wins[t] && pf[i]>pf[t])).length;
    });
    const expected=[ranks[0]<=6,ranks[1]>6,ranks[0]<=2,ranks[1]>2];
    covers.forEach((cards,target)=>{
      let covered=false;
      for (let k=0;k<cards.length;k+=2) if ((bits&cards[k])===cards[k+1]) { covered=true; break; }
      assert.equal(covered,expected[target],team.name+' at vertex '+bits+' target '+target);
    });
  }
  console.log(team.name,covers.map(c=>c.length/2));
}
