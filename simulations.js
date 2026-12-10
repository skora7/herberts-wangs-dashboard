const matchupTrialCount = 50_001;
export const trialCount = 50_000;
export const postseasonsPerTrial = 3;
export const postseasonTrialCount = trialCount * postseasonsPerTrial;

// Box–Muller transform for future-week team scores.
function normalDraw() {
  const radius = Math.sqrt(-2 * Math.log(1 - Math.random()));
  return radius * Math.cos(2 * Math.PI * Math.random());
}

export const currentWeekEventPoints = [6, -2, 0.1, -0.1];
export const currentWeekEventRates = {
  QB:[3, 5, 400, 20],
  RB:[3, 5, 400, 20],
  WR:[3, 5, 400, 20],
  TE:[3, 5, 400, 20],
};

export function currentWeekMoments(position) {
  const rates = currentWeekEventRates[position];
  return {
    mean:rates.reduce((sum, rate, index) => sum + rate * currentWeekEventPoints[index], 0),
    variance:rates.reduce((sum, rate, index) => sum + rate * currentWeekEventPoints[index] ** 2, 0),
  };
}

function poissonMass(mean) {
  // Start at the mode with weight 1 to avoid underflow for large means.
  const mode = Math.floor(mean);
  const weights = [1];
  let weight = 1;
  for (let count = mode; count > 0 && weight > 1e-16; count--) {
    weight *= count / mean;
    weights.push(weight);
  }
  const first = mode - weights.length + 1;
  weights.reverse();
  weight = 1;
  for (let count = mode + 1; weight > 1e-16; count++) {
    weight *= mean / count;
    weights.push(weight);
  }
  return {first, weights};
}

function poissonEvent(points, mean) {
  const {first, weights} = poissonMass(mean);
  let mass = 0;
  const cumulative = weights.map(weight => mass += weight);
  return {points, first, cumulative, mass};
}

export function projectCurrentWeekPlayer(position, pregamePoints, remaining) {
  if (remaining === 0 || pregamePoints === 0) return {mean:0, variance:0, events:[]};
  const rates = currentWeekEventRates[position];
  if (!rates || !Number.isFinite(pregamePoints) || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) {
    throw Error('A usable position, pregame projection, and game clock are required.');
  }
  const {mean, variance} = currentWeekMoments(position);
  const k = pregamePoints / mean;
  if (!Number.isFinite(k) || k < 0) throw Error(`The event rates cannot match a ${pregamePoints}-point projection for ${position}.`);
  const means = rates.map(rate => rate * k * remaining);
  return {
    mean:pregamePoints * remaining,
    variance:variance * k * remaining,
    events:means.flatMap((mean, index) => mean > 0 ? [poissonEvent(currentWeekEventPoints[index], mean)] : []),
  };
}

export function sampleCurrentWeekScore({fixed, events}) {
  let score = fixed;
  for (const {points, first, cumulative, mass} of events) {
    const target = Math.random() * mass;
    let low = 0, high = cumulative.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (target < cumulative[middle]) high = middle;
      else low = middle + 1;
    }
    score += points * (first + low);
  }
  return Math.round(score * 100);
}

export function currentWeekDistribution(position, rateTime) {
  // Convolve the four probability masses on an integer grid of tenths of a point.
  let firstScore = 0;
  let probabilities = Float64Array.of(1);
  const events = currentWeekEventPoints.map((points, index) => ({
    step:Math.round(points * 10), rate:currentWeekEventRates[position][index],
  })).sort((a, b) => Math.abs(a.step) - Math.abs(b.step));
  for (const {step, rate} of events) {
    const {first, weights} = poissonMass(rate * rateTime);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const offset = Math.min(0, step * (weights.length - 1));
    firstScore += first * step + offset;
    const next = new Float64Array(probabilities.length + Math.abs(step) * (weights.length - 1));
    weights.forEach((weight, count) => {
      const shift = count * step - offset;
      const probability = weight / total;
      for (let score = 0; score < probabilities.length; score++) {
        next[score + shift] += probabilities[score] * probability;
      }
    });
    probabilities = next;
  }
  return {firstScore, probabilities};
}

// Lineups follow the solver's six ordered Week 14 pairs. A tied comparison
// satisfies neither strict literal, but other comparisons still count.
export function sampleScenarioProbabilities(lineups, cards) {
  if (lineups.length !== 12) throw Error('All 12 Week 14 lineups are required.');
  const hits = new Uint32Array(cards.length / 2);
  const scores = new Int32Array(12), sorted = new Int32Array(12);
  for (let trial = 0; trial < trialCount; trial++) {
    for (let i = 0; i < 12; i++) scores[i] = sampleCurrentWeekScore(lineups[i]);
    sorted.set(scores);
    sorted.sort();
    const twiceMedian = sorted[5] + sorted[6];
    let wins = 0, ties = 0;
    for (let game = 0; game < 6; game++) {
      const a = scores[2*game], b = scores[2*game+1], bit = 1 << (3*game);
      if (a > b) wins |= bit;
      if (a === b) ties |= bit;
      if (2*a > twiceMedian) wins |= bit << 1;
      if (2*a === twiceMedian) ties |= bit << 1;
      if (2*b > twiceMedian) wins |= bit << 2;
      if (2*b === twiceMedian) ties |= bit << 2;
    }
    for (let card = 0; card < hits.length; card++) {
      const mask = cards[2*card];
      if (!(ties & mask) && (wins & mask) === cards[2*card+1]) hits[card]++;
    }
  }
  return Float64Array.from(hits, count => count / trialCount);
}

export function sampleMatchups(lineups, pairs) {
  const teamIndex = new Map(lineups.map((team, index) => [team.id, index]));
  const matchups = pairs.map(([left, right]) => ({left:teamIndex.get(left), right:teamIndex.get(right), wins:0}));
  const results = new Map(lineups.map(team => [team.id, {medianWins:0}]));
  const trials = matchupTrialCount;
  let medianTotal = 0;
  for (let trial = 0; trial < trials; trial++) {
    const scores = lineups.map(team => ({id:team.id, score:sampleCurrentWeekScore(team)}));
    for (const matchup of matchups) {
      const left = scores[matchup.left].score;
      const right = scores[matchup.right].score;
      // Each trial counts one head-to-head winner, including tied draws.
      matchup.wins += Number(left === right ? Math.random() < .5 : left > right);
    }
    scores.sort((a,b) => a.score - b.score);
    const middle = scores.length / 2;
    medianTotal += (scores[middle - 1].score + scores[middle].score) / 2;
    // Excluding one team leaves one of the two middle scores as the median.
    scores.forEach(({id, score}, index) => {
      const otherMedian = scores[index < middle ? middle : middle - 1].score;
      const result = results.get(id);
      result.medianWins += score === otherMedian ? .5 : Number(score > otherMedian);
    });
  }
  for (const result of results.values()) result.medianWins /= trials;
  const winProbabilities = new Map(matchups.map(({left, wins}) => [lineups[left].id, wins / trials]));
  return {teams:results, winProbabilities, projectedMedian:medianTotal / (100 * trials)};
}

// Seed indices follow regular-season order (zero is the No. 1 seed).
const championshipSeeds = [0, 1, 2, 3, 4, 5];
const toiletBowlSeeds = [11, 10, 9, 8, 7, 6];

function reseed(method, fixedOpponent, alternative, round, projection, loserAdvances) {
  if (method === 'none') return fixedOpponent;
  if (method === 'projection') {
    const difference = projection(fixedOpponent, round) - projection(alternative, round);
    if (difference !== 0) return difference < 0 ? fixedOpponent : alternative;
  }
  return loserAdvances ? Math.min(fixedOpponent, alternative) : Math.max(fixedOpponent, alternative);
}

function playBracket(seeds, winner, method, projection, loserAdvances = false) {
  const [bye1, bye2, seed3, seed4, seed5, seed6] = seeds;
  const advancing = (a, b, round) => {
    const winningSeed = winner(a, b, round);
    return loserAdvances ? a + b - winningSeed : winningSeed;
  };
  const opponent3 = reseed(method, seed6, seed5, 0, projection, loserAdvances);
  const opponent4 = seed5 + seed6 - opponent3;
  const advance3 = advancing(seed3, opponent3, 0);
  const advance4 = advancing(seed4, opponent4, 0);
  const opponent1 = reseed(method, advance4, advance3, 1, projection, loserAdvances);
  const opponent2 = advance3 + advance4 - opponent1;
  const finalist1 = advancing(bye1, opponent1, 1);
  const finalist2 = advancing(bye2, opponent2, 1);
  const finalWinner = winner(finalist1, finalist2, 2);
  return {
    final: [finalWinner, finalist1 + finalist2 - finalWinner],
    semiExits: [bye1 + opponent1 - finalist1, bye2 + opponent2 - finalist2],
    quarterExits: [seed3 + opponent3 - advance3, seed4 + opponent4 - advance4],
  };
}

function draftFinish({final, semiExits, quarterExits}) {
  const bySeed = (a, b) => a - b;
  return final.concat(semiExits.sort(bySeed), quarterExits.sort(bySeed), [6, 7, 8, 9, 10, 11]).reverse();
}

function postseasonFinish({final, semiExits, quarterExits}, winner, loserAdvances = false) {
  const placement = ([a, b], round) => {
    const first = winner(a, b, round);
    return [first, a + b - first];
  };
  const semiPlaces = placement(semiExits, 2);
  const quarterPlaces = placement(quarterExits, 1);
  return loserAdvances ? quarterPlaces.concat(semiPlaces, final) : final.concat(semiPlaces, quarterPlaces);
}

export function simulateSeason({leagueTeams, weeklyGames, playoffMeans, pairingMeans = playoffMeans,
  currentWeekPlayoff, medianGame, varianceMultiplier, draftOrder, championshipReseeding = 'projection'}) {
  const counts = new Map(leagueTeams.map(team => [team.id, {
    id:team.id, champion:0, bye:0, qualified:0, winRate:0,
    finishes:Array(leagueTeams.length).fill(0), postseasonFinishes:Array(leagueTeams.length).fill(0),
  }]));
  const remainingGames = weeklyGames.length * (medianGame ? 2 : 1);
  const cutoffs = {playoff:0, bye:0};
  function draw(mean) {
    return Math.max(0, Math.round((mean + normalDraw() * Math.sqrt(varianceMultiplier * Math.max(0, mean))) * 100));
  }
  const drawTeam = team => team.fixed ?? (team.currentWeek ? sampleCurrentWeekScore(team.currentWeek) : draw(team.mean));

  for (let trial = 0; trial < trialCount; trial++) {
    const standings = new Map(leagueTeams.map(team => [team.id, {
      id:team.id, effectiveWins:team.wins + team.ties / 2,
      games:team.wins + team.losses + team.ties + remainingGames,
      pf:Math.round(team.pf * 100),
      tiebreak:undefined,
    }]));
    for (const week of weeklyGames) {
      const scores = [];
      for (const [home, away] of week) {
        const a = standings.get(home.id), b = standings.get(away.id);
        const x = drawTeam(home), y = drawTeam(away);
        a.effectiveWins += x === y ? .5 : Number(x > y);
        b.effectiveWins += x === y ? .5 : Number(y > x);
        a.pf += x;
        b.pf += y;
        scores.push({team:a, score:x}, {team:b, score:y});
      }
      if (medianGame) {
        scores.sort((a,b) => a.score - b.score);
        const middle = scores.length / 2;
        const median = (scores[middle - 1].score + scores[middle].score) / 2;
        scores.forEach(({team, score}) => {
          team.effectiveWins += score === median ? .5 : Number(score > median);
        });
      }
    }
    const ranked = [...standings.values()];
    for (const team of ranked) {
      team.winRate = team.effectiveWins / team.games;
      counts.get(team.id).winRate += team.winRate;
    }
    ranked.sort((a,b) => b.winRate - a.winRate || b.pf - a.pf ||
      (a.tiebreak ??= Math.random()) - (b.tiebreak ??= Math.random()));
    ranked.forEach((team, position) => counts.get(team.id).finishes[position]++);
    const seeds = ranked.slice(0, 6);
    cutoffs.playoff += seeds[5].winRate;
    cutoffs.bye += seeds[1].winRate;
    seeds.forEach(({id}, seed) => {
      counts.get(id).qualified++;
      if (seed < 2) counts.get(id).bye++;
    });
    const winner = (a, b, round) => {
      const means = playoffMeans[round];
      const score = seed => {
        const id = ranked[seed].id;
        const lineup = round === 0 ? currentWeekPlayoff?.get(id) : null;
        return lineup ? sampleCurrentWeekScore(lineup) : draw(means.get(id));
      };
      const difference = score(a) - score(b);
      return difference === 0 ? Math.min(a,b) : difference > 0 ? a : b;
    };
    const projection = (seed, round) => pairingMeans[round].get(ranked[seed].id);
    for (let postseasonTrial = 0; postseasonTrial < postseasonsPerTrial; postseasonTrial++) {
      const top = playBracket(championshipSeeds, winner, championshipReseeding, projection);
      let finish;
      if (draftOrder) {
        finish = draftFinish(top);
      } else {
        const bottom = playBracket(toiletBowlSeeds, winner, 'seed', projection, true);
        finish = postseasonFinish(top, winner).concat(postseasonFinish(bottom, winner, true));
        counts.get(ranked[top.final[0]].id).champion++;
      }
      finish.forEach((seed, position) => {
        counts.get(ranked[seed].id).postseasonFinishes[position]++;
      });
    }
  }
  const {wins, losses, ties} = leagueTeams[0];
  const games = wins + losses + ties + remainingGames;
  return {counts, cutoffs, games, varianceMultiplier};
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({data:{view, input}}) => {
    try {
      let results;
      switch (view) {
        case 'scenarios': results = sampleScenarioProbabilities(input.lineups, input.cards); break;
        case 'matchups': results = sampleMatchups(input.lineups, input.pairs); break;
        case 'draft':
        case 'playoffs': results = simulateSeason(input); break;
        default: throw Error('Unrecognized simulation. Refresh the dashboard and try again.');
      }
      self.postMessage({results});
    } catch (error) {
      self.postMessage({error:error.message});
    }
  };
}
