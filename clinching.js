// Coordinates 0..17 are (H2H, median A, median B) per game.
// 18..28 indicate rivals finishing ahead of the selected team on PF.
export function standings(data) {
  if (!(data.currentWeek > 13 || (data.currentWeek === 13 && data.currentWeekFinished)))
    throw Error('Week 13 is still in progress. Sync Data after it finishes.');
  const teams = new Map(data.teams.map(({id,name}) => [id,{id,name,pf:0,wins:0}]));
  function games(week) {
    const pairs = data.weeks[week];
    if (teams.size !== 12 || pairs?.length !== 6 || pairs.some(p => p.length !== 2) ||
        new Set(pairs.flat().map(x => teams.get(x.id))).size !== 12 ||
        pairs.flat().some(x => !teams.has(x.id)))
      throw Error('Incomplete schedule for Week ' + week);
    return pairs;
  }
  for (let week=1; week<=13; week++) {
    const pairs = games(week);
    const scores = pairs.flat().map(x => x.points).sort((a,b)=>a-b);
    const median = (scores[5]+scores[6])/2;
    for (const pair of pairs) pair.forEach(({id,points},i) => {
      if (!Number.isFinite(points)) throw Error('Missing score in Week ' + week);
      const team = teams.get(id);
      team.pf += Math.round(points*100);
      for (const other of [median,pair[1-i].points])
        team.wins += points === other ? .5 : Number(points > other);
    });
  }
  return games(14).flat().map(x => teams.get(x.id));
}

// Each row lists every card covering one required outcome. A singleton
// forces its card. A card can replace another if it covers all its rows.
function minimumHittingSet(input) {
  function reduce(rows,forced) {
    for (;;) {
      const singles=new Set(rows.filter(r=>r.length===1).map(r=>r[0]));
      if (singles.size) {
        for (const c of singles) forced.push(c);
        rows=rows.filter(r=>!r.some(c=>singles.has(c)));
      }
      const columns=new Map();
      rows.forEach((row,i)=>row.forEach(c=>{
        if (!columns.has(c)) columns.set(c,new Set());
        columns.get(c).add(i);
      }));
      const dropped=new Set();
      for (const [c,incidence] of columns) {
        let smallest;
        for (const i of incidence) if (!smallest || rows[i].length<smallest.length) smallest=rows[i];
        for (const d of smallest) {
          const other=columns.get(d);
          if (c===d || other.size<incidence.size || (other.size===incidence.size && c<d)) continue;
          if ([...incidence].every(i=>other.has(i))) { dropped.add(c); break; }
        }
      }
      if (!dropped.size) return rows;
      rows=rows.map(r=>r.filter(c=>!dropped.has(c))).sort((a,b)=>a.length-b.length);
      // Removing columns can also make rows equal or redundant.
      const index=new Map();
      rows=rows.filter(row=>{
        const set=new Set(row);
        if (row.some(c=>index.get(c)?.some(prev=>prev.every(d=>set.has(d))))) return false;
        const c=row[0];
        if (!index.has(c)) index.set(c,[]);
        index.get(c).push(row);
        return true;
      });
    }
  }
  const forced=[];
  const rows=reduce(input,forced);
  if (!rows.length) return forced;
  // Independent components have additive optima.
  const sets=new Map();
  function root(c) {
    const p=sets.get(c);
    if (p===undefined || p===c) return c;
    const r=root(p); sets.set(c,r); return r;
  }
  for (const row of rows) for (const c of row) sets.set(root(c),root(row[0]));
  const components=Map.groupBy(rows,r=>root(r[0]));
  if (components.size>1) {
    for (const component of components.values()) forced.push(...minimumHittingSet(component));
    return forced;
  }
  // A greedy cover supplies an upper bound. Disjoint rows require
  // distinct cards and certify a lower bound at every search node.
  function frequencies(rows) {
    const counts=new Map();
    for (const row of rows) for (const c of row) counts.set(c,(counts.get(c)||0)+1);
    return counts;
  }
  let best=[], remaining=rows;
  while (remaining.length) {
    const counts=frequencies(remaining);
    let winner=remaining[0][0];
    for (const [c,k] of counts) if (k>counts.get(winner)) winner=c;
    best.push(winner);
    remaining=remaining.filter(r=>!r.includes(winner));
  }
  function search(rest,chosen) {
    if (!rest.length) { if (chosen.length<best.length) best=chosen; return; }
    const used=new Set();
    let lower=chosen.length;
    for (const row of rest) if (!row.some(c=>used.has(c))) {
      if (++lower>=best.length) return;
      for (const c of row) used.add(c);
    }
    const counts=frequencies(rest);
    for (const c of rest[0].slice().sort((a,b)=>counts.get(b)-counts.get(a))) {
      search(rest.filter(r=>!r.includes(c)),chosen.concat(c));
      if (best.length===lower) break;
    }
  }
  search(rows,[]);
  return forced.concat(best);
}

// A reduced binary decision diagram shares identical suffixes of the
// feasible outcome tree. 0 is empty, 1 contains every remaining suffix.
export function diagram(n) {
  const level=[n,n], low=[0,0], high=[0,0];
  const unique=Array.from({length:n},()=>new Map()), unions=new Map(), memo=new Map();
  const key=(a,b)=>a*67108864+b;
  function node(i,a,b) {
    if (a===b) return a;
    const k=key(a,b), old=unique[i].get(k);
    if (old!==undefined) return old;
    const id=level.length;
    level.push(i); low.push(a); high.push(b);
    unique[i].set(k,id);
    return id;
  }
  const child=(v,i,x)=>level[v]===i ? (x?high:low)[v] : v;
  function union(a,b) {
    if (!a || a===b) return b;
    if (!b) return a;
    if (a===1 || b===1) return 1;
    const k=key(Math.min(a,b),Math.max(a,b));
    if (unions.has(k)) return unions.get(k);
    const i=Math.min(level[a],level[b]);
    const r=node(i,union(child(a,i,0),child(b,i,0)),union(child(a,i,1),child(b,i,1)));
    unions.set(k,r);
    return r;
  }
  const checks=new Map();
  function possible(y,z) {
    if (!y || z===1 || y===z) return false;
    if (!z || y===1) return true;
    const k=key(y,z);
    if (checks.has(k)) return checks.get(k);
    const i=Math.min(level[y],level[z]);
    const ok=possible(child(y,i,0),child(z,i,0))||possible(child(y,i,1),child(z,i,1));
    checks.set(k,ok);
    return ok;
  }
  // Store sets of cubes as shared ternary trees. A missing level is a
  // wildcard. Terminal 1 represents the single empty cube.
  const cubes=[null,null], filters=new Map(), intern=Array.from({length:n},()=>new Map());
  function pack(i,star,a,b) {
    if (!a && !b) return star;
    const k=[star,a,b].join(',');
    if (intern[i].has(k)) return intern[i].get(k);
    const id=cubes.push([i,star,a,b])-1;
    intern[i].set(k,id);
    return id;
  }
  function witness(tree,v) {
    if (!tree || !v) return 0;
    if (tree===1 || v===1) return tree;
    const [i,star,a,b]=cubes[tree];
    while (level[v]<i) v=union(low[v],high[v]);
    const k=key(tree,v);
    if (filters.has(k)) return filters.get(k);
    const l=child(v,i,0), r=child(v,i,1);
    const out=pack(i,witness(star,union(l,r)),witness(a,l),witness(b,r));
    filters.set(k,out);
    return out;
  }
  // Partition by absent, false or true. Project both sets by union for
  // absent bits. Fixed bits need a losing witness on the opposite side.
  function search(y,z) {
    if (!possible(y,z)) return 0;
    if (!z) return 1;
    const k=key(y,z);
    if (memo.has(k)) return memo.get(k);
    const i=Math.min(level[y],level[z]);
    const a=child(y,i,0), b=child(y,i,1), c=child(z,i,0), d=child(z,i,1);
    const star=search(union(a,b),union(c,d));
    const out=c===d ? star : pack(i,star,d?witness(search(a,c),d):0,c?witness(search(b,d),c):0);
    memo.set(k,out);
    return out;
  }
  function primes(y,z) {
    const out=[];
    function emit(tree,mask,value) {
      if (!tree) return;
      if (tree===1) { out.push(mask,value); return; }
      const [i,star,a,b]=cubes[tree], bit=1<<i;
      emit(star,mask,value);
      emit(a,mask|bit,value);
      emit(b,mask|bit,value|bit);
    }
    emit(search(y,z),0,0);
    return out;
  }
  // The smallest cube containing Y intersected with a card fixes exactly
  // the coordinates constant on that event. Intersecting it with Y gives
  // the same event, so strict event inclusion reverses literal inclusion.
  function maximal(y,list) {
    const all=(1<<n)-1, seen=new Int32Array(level.length), live=new Uint8Array(level.length);
    const bySize=Array.from({length:n+1},()=>[]);
    let mask,value,zeros,ones,stamp;
    function visit(v) {
      if (v<2) return v;
      if (seen[v]===stamp) return live[v];
      seen[v]=stamp;
      const bit=1<<level[v];
      let ok=0;
      if (!(value&bit) && visit(low[v])) {
        zeros|=bit;
        const skip=(1<<level[low[v]])-2*bit;
        zeros|=skip; ones|=skip;
        ok=1;
      }
      if ((!(mask&bit) || value&bit) && visit(high[v])) {
        ones|=bit;
        const skip=(1<<level[high[v]])-2*bit;
        zeros|=skip; ones|=skip;
        ok=1;
      }
      return live[v]=ok;
    }
    for (let i=0;i<list.length;i+=2) {
      mask=list[i]; value=list[i+1]; stamp=i+1;
      zeros=ones=(1<<level[y])-1;
      visit(y);
      // Skipped bits can vary unless fixed by the card itself.
      const fixed=mask|(all&~(zeros&ones));
      const positive=value|(fixed&~mask&ones);
      let size=0;
      for (let x=fixed;x;x&=x-1) size++;
      bySize[size].push(i,fixed,positive);
    }
    // A trie of already retained, strictly shorter closures answers
    // subset queries. Delay insertion until the entire size group passes.
    const root=new Map(), out=[];
    function contains(node,m,v) {
      if (node.has(0)) return true;
      for (let x=m;x;x&=x-1) {
        const bit=x&-x, next=node.get(v&bit?bit:-bit);
        if (next && contains(next,x^bit,v)) return true;
      }
      return false;
    }
    for (const group of bySize) {
      const kept=[];
      for (let j=0;j<group.length;j+=3) {
        const i=group[j], m=group[j+1], v=group[j+2];
        if (contains(root,m,v)) continue;
        out.push(list[i],list[i+1]);
        kept.push(m,v);
      }
      for (let j=0;j<kept.length;j+=2) {
        let node=root;
        for (let x=kept[j];x;x&=x-1) {
          const bit=x&-x, literal=kept[j+1]&bit?bit:-bit;
          if (!node.has(literal)) node.set(literal,new Map());
          node=node.get(literal);
        }
        node.set(0,true); // End of a stored closure. Literal keys are nonzero.
      }
    }
    return out;
  }
  function minimumCover(y, cards) {
    const count=cards.length/2, words=Math.ceil(count/32);
    // Four small lookup tables classify all cards for each outcome byte.
    const tables=[];
    for (let shift=0;shift<n;shift+=8) {
      const patterns=1<<Math.min(8,n-shift);
      const table=new Uint32Array(patterns*words);
      for (let p=0;p<patterns;p++) for (let c=0;c<count;c++) {
        const mask=(cards[2*c]>>>shift)&255, value=(cards[2*c+1]>>>shift)&255;
        if ((p&mask)===value) table[p*words+(c>>>5)]|=1<<(c%32);
      }
      tables.push(table);
    }
    function matching(v, output) {
      const offsets=tables.map((_,j)=>((v>>>(8*j))&255)*words);
      let size=0;
      for (let w=0;w<words;w++) {
        let bits=tables[0][offsets[0]+w];
        for (let j=1;j<tables.length;j++) bits &= tables[j][offsets[j]+w];
        if (output) {
          for (let x=bits;x;x&=x-1) output.push(w*32+31-Math.clz32(x&-x));
        } else {
          bits-=(bits>>>1)&0x55555555;
          bits=(bits&0x33333333)+((bits>>>2)&0x33333333);
          size+=Math.imul((bits+(bits>>>4))&0x0f0f0f0f,0x01010101)>>>24;
        }
      }
      return size;
    }
    const buckets=Array.from({length:count+1},()=>[]);
    function gather(v,i,point) {
      if (!v) return;
      if (i===n) { buckets[matching(point)].push(point); return; }
      gather(child(v,i,0),i+1,point);
      gather(child(v,i,1),i+1,point|(1<<i));
    }
    gather(y,0,0);
    const rows=[];
    function makeCube(mask,point) {
      let cube=1;
      for (let i=n-1;i>=0;i--) if (mask&(1<<i))
        cube=point&(1<<i)?node(i,0,cube):node(i,cube,0);
      return cube;
    }
    // Every point satisfying all cards of an earlier row gives a weaker
    // constraint. Their intersection is itself a cube, indexed in a BDD.
    let redundant=0;
    for (const bucket of buckets) for (const point of bucket) {
      let v=redundant;
      while (v>1) v=(point&(1<<level[v]))?high[v]:low[v];
      if (v) continue;
      const row=[];
      matching(point,row);
      if (!row.length) throw Error('A winning outcome has no scenario.');
      rows.push(row);
      let mask=0;
      for (const c of row) mask|=cards[2*c];
      redundant=union(redundant,makeCube(mask,point));
    }
    const selected=minimumHittingSet(rows);
    let covered=0;
    for (const c of selected) covered=union(covered,makeCube(cards[2*c],cards[2*c+1]));
    if (possible(y,covered)) throw Error('The selected cover missed a winning outcome.');
    return selected.flatMap(c=>[cards[2*c],cards[2*c+1]]);
  }
  function reorder(y,z,order,filter=false) {
    const next=diagram(n), memo=new Map(), restrictions=new Map();
    function restrict(v,i,x) {
      if (level[v]>=i) return child(v,i,x);
      const k=v*64+2*i+x;
      if (restrictions.has(k)) return restrictions.get(k);
      const r=node(level[v],restrict(low[v],i,x),restrict(high[v],i,x));
      restrictions.set(k,r);
      return r;
    }
    function build(v,i) {
      if (v<2) return v;
      const k=v*32+i;
      if (memo.has(k)) return memo.get(k);
      const a=build(restrict(v,order[i],0),i+1), b=build(restrict(v,order[i],1),i+1);
      const r=next.node(i,a,b);
      memo.set(k,r);
      return r;
    }
    const a=build(y,0), b=build(z,0);
    restrictions.clear(); memo.clear();
    const list=next.primes(a,b);
    let cards=filter ? next.maximal(a,list) : list;
    if (filter==='minimum' && cards.length>2) {
      cards=next.minimumCover(a,cards);
    }
    return cards.map(x=>order.reduce((r,j,i)=>r|(((x>>i)&1)<<j),0));
  }
  return {node,primes,reorder,maximal,minimumCover};

}

export function solve(teams,id) {
  const t=teams.findIndex(x=>x.id===id);
  if (t<0) throw Error('Unknown team');
  const {node,reorder}=diagram(29);
  const pf=teams.map(x=>x.pf), wins=teams.map(x=>x.wins);
  const rivals=teams.map((_,i)=>i).filter(i=>i!==t);
  const above=new Int32Array(12), final=wins.slice();
  function finish(top) {
    // Relative to t's score (zero), rival i must be above or below
    // pf[t]-pf[i]. An upper bound propagates down the score order,
    // a lower bound up. Strict feasibility iff no such bounds cross.
    for (let i=0;i<12;i++) {
      const opponent=i^1;
      const won=final[i]-wins[i]-((top>>i)&1);
      above[i]=(top>>i&1 ? 0 : top) | (won ? 0 : 1<<opponent);
    }
    let count=0;
    for (const i of rivals) if (final[i]>final[t]) count++;
    // Include t as both a lower and upper bound of zero.
    const conflicts=new Int32Array(12);
    for (let i=0;i<12;i++) for (let j=0;j<12;j++)
      if ((above[i]>>j&1) && pf[i]<=pf[j]) conflicts[i]|=1<<j;
    function visit(k,lower,upper,rank) {
      if (k===11) return rank<6 ? [1,0] : [0,1];
      const i=rivals[k], bit=1<<i;
      const a=lower&bit ? [0,0] : visit(k+1,lower,upper|bit,rank);
      const b=conflicts[i]&upper ? [0,0] :
        visit(k+1,lower|conflicts[i],upper,rank+Number(final[i]===final[t]));
      return [node(18+k,a[0],b[0]),node(18+k,a[1],b[1])];
    }
    return visit(0,conflicts[t],1<<t,count);
  }
  function games(i,top,left,h=0,m=0) {
    if (left<0 || left>12-2*Math.floor(i/3)-(i%3===2?1:0)) return [0,0];
    if (i===18) return finish(top);
    const j=2*Math.floor(i/3);
    function branch(x) {
      if (i%3===0) return games(i+1,top,left,x);
      if (i%3===1) return games(i+1,top|(x<<j),left-x,h,x);
      if (m!==x && h!==m) return [0,0];
      final[j]=wins[j]+h+m;
      final[j+1]=wins[j+1]+1-h+x;
      return games(i+1,top|(x<<(j+1)),left-x);
    }
    const a=branch(0), b=branch(1);
    return [node(i,a[0],b[0]),node(i,a[1],b[1])];
  }
  const [y,z]=games(0,0,6);
  const order=[];
  const pairs=[0,1,2,3,4,5].sort((a,b)=>Number(b===(t>>1))-Number(a===(t>>1)));
  for (const p of pairs) {
    order.push(3*p,3*p+1,3*p+2);
    for (const j of [2*p,2*p+1]) if (j!==t) order.push(18+rivals.indexOf(j));
  }
  return reorder(y,z,order,'minimum');
}

export function conditions(teams,id,mask,value) {
  const target=teams.find(x=>x.id===id), rivals=teams.filter(x=>x!==target);
  const lines=[];
  for (let i=0;i<29;i++) {
    if (!(mask & (1<<i))) continue;
    const yes=value & (1<<i), j=2*Math.floor(i/3);
    if (i>=18) {
      const rival=rivals[i-18];
      const [a,b]=yes?[rival,target]:[target,rival];
      const gap=b.pf-a.pf;
      lines.push(gap<0
        ? `${b.name} does not outscore ${a.name} by ${(-gap/100).toFixed(2)} points.`
        : `${a.name} outscores ${b.name}${gap?' by more than '+(gap/100).toFixed(2)+' points':''}.`);
    } else if (i%3===0) {
      lines.push(`${teams[yes?j:j+1].name} beats ${teams[yes?j+1:j].name} head-to-head.`);
    } else {
      lines.push(`${teams[j+i%3-1].name} scores ${yes?'above':'below'} the league median.`);
    }
  }
  return lines;
}

if (typeof WorkerGlobalScope!=='undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage=({data:{teams,id}})=>{
    try {
      const list=solve(teams,id);
      const buckets=Array.from({length:30},()=>[]);
      for (let i=0;i<list.length;i+=2) {
        let size=0;
        for (let x=list[i];x;x&=x-1) size++;
        buckets[size].push(list[i],list[i+1]);
      }
      const results=new Uint32Array(list.length);
      let offset=0;
      for (const bucket of buckets) {
        results.set(bucket,offset);
        offset+=bucket.length;
      }
      self.postMessage({results},[results.buffer]);
    } catch (error) {
      self.postMessage({error:error.message});
    }
  };
}
