import {
  currentWeekDistribution, currentWeekEventPoints, currentWeekEventRates, currentWeekMoments,
  postseasonsPerTrial, postseasonTrialCount, projectCurrentWeekPlayer, trialCount,
} from './simulations.js?v=scenario-probabilities';

import {standings as throughWeek13, conditions, targets} from './clinching.js';

const sessionSnapshotKey = 'dashboard-builder-snapshots-v1';
const lastRegularSeasonWeek = 14;
const lineupSlotLabels = ['QB', 'RB1', 'RB2', 'WR1', 'WR2', 'TE', 'FLEX1', 'FLEX2', 'SUPERFLEX'];
const varianceStorageKey = 'dynasty-future-week-variance';
let varianceMultiplier = 5;
const reseedingOptions = [
  ['none', 'No reseeding'],
  ['seed', 'Reseed by standings'],
  ['projection', 'Reseed by weekly projection'],
];
const reseedingStorageKey = 'dynasty-championship-reseeding';
let championshipReseeding = 'projection';
try {
  const storedMultiplier = localStorage.getItem(varianceStorageKey);
  if (storedMultiplier !== null && /^(?:[0-9]|10)$/.test(storedMultiplier)) varianceMultiplier = Number(storedMultiplier);
  const saved = localStorage.getItem(reseedingStorageKey);
  if (reseedingOptions.some(([value]) => value === saved)) championshipReseeding = saved;
} catch { /* Use the in-memory setting when browser storage is unavailable. */ }
const projectionExamplePosition = 'QB';
let dashboardEvents;

async function syncSleeper() {
  const worker = new Worker('./sync-worker.js', {type:'module'});
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data.payload);
      worker.onerror = () => reject(Error('Could not start the browser snapshot builder.'));
    });
  } finally {
    worker.terminate();
  }
}

async function runMonteCarlo(view, input, signal) {
  const worker = new Worker('./simulations.js?v=scenario-probabilities', {type:'module'});
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, {once:true});
      worker.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data.results);
      worker.onerror = () => reject(Error('Could not run the simulation.'));
      worker.postMessage({view, input});
    });
  } finally {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}

async function publishedSnapshots() {
  const optionalSnapshot = path => fetch(path, {cache:'no-cache'})
    .then(response => response.ok ? response.json() : null)
    .catch(() => null);
  const projectionRequest = optionalSnapshot('./data/projections.json');
  const lineupRequest = optionalSnapshot('./data/lineups.json');
  const response = await fetch('./data/sleeper.json', {cache:'no-cache'});
  if (!response.ok) throw Error('Could not load the published Sleeper snapshot.');
  const data = await response.json();
  return {league: data, projections: await projectionRequest, lineups: await lineupRequest};
}

function startDashboard(snapshots, previous) {
  const {league: data, projections: projectionSnapshot, lineups: lineupSnapshot} = snapshots;
  const projectionWeeks = projectionSnapshot?.season === data.season ? projectionSnapshot.weeks : null;
  const lineupWeeks = lineupSnapshot?.season === data.season ? lineupSnapshot.weeks : null;
  // Cancel work and event handlers associated with the old data.
  dashboardEvents?.abort();
  dashboardEvents = new AbortController();
  const {signal} = dashboardEvents;
  const listenerOptions = {signal};
  const content = document.querySelector('#content');
  const tabs = [...document.querySelectorAll('[data-view]')];
  const settingsToggle = document.querySelector('#settings-toggle');
  const settingsDropdown = document.querySelector('#settings-dropdown');
  const teams = new Map(data.teams.map(team => [team.id, team]));
  const name = id => teams.get(id)?.name ?? `Team ${id}`;
  const html = value => String(value).replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  }[char]));
  const teamButton = id => `<button class="team" data-team="${id}">${html(name(id))}</button>`;
  const points = (value, digits = 2) => value == null ? '—' : value.toLocaleString(undefined, {
    minimumFractionDigits:digits, maximumFractionDigits:digits
  });
  const record = team => `${team.wins}–${team.losses}${team.ties ? `–${team.ties}` : ''}`;
  const weeks = Object.keys(data.weeks).map(Number).sort((a, b) => b - a);
  const matchupWeeks = Array.from({length:lastRegularSeasonWeek}, (_, index) => lastRegularSeasonWeek - index);
  const currentWeek = data.currentWeek ?? weeks[0] ?? 1;
  const selectedWeek = Math.min(lastRegularSeasonWeek, currentWeek);
  const view = previous?.state.view ?? 'standings';
  const teamSections = ['Assets', 'Stats', 'Lineups'];
  const teamOptions = [...teams.values()].sort((a,b) => a.name.localeCompare(b.name)).map(team => [team.id, team.name]);
  const state = {
    view, sort:'record', direction:-1, week:selectedWeek,
    team:data.teams[0]?.id, teamSection:'Assets', lineupWeek:selectedWeek, pickCoverage:60, remainingProjection:1,
    projectedPickOwner:'all', finishView:'regular',
  };
  if (previous?.season === data.season) {
    Object.assign(state, previous.state);
    if (state.week === previous.selectedWeek) state.week = selectedWeek;
    if (state.lineupWeek === previous.selectedWeek) state.lineupWeek = selectedWeek;
    if (!teams.has(state.team)) state.team = data.teams[0]?.id;
    if (!teams.has(Number(state.projectedPickOwner))) state.projectedPickOwner = 'all';
  } else {
    previous = undefined;
  }
  document.title = `${data.name} · Dynasty Dashboard`;
  document.querySelector('#league').textContent = data.name;
  document.querySelector('#season').textContent = `${data.season} season · ${teams.size} teams`;
  document.querySelector('#updated').textContent = `Sleeper data last synced ${new Date(data.updated).toLocaleString()}`;

  function select(label, field, options, current) {
    return `<label>${label}<select data-field="${field}">${options.map(([value, text]) =>
      `<option value="${value}" ${String(value) === String(current) ? 'selected' : ''}>${html(text)}</option>`).join('')}</select></label>`;
  }

  function table(headers, rows) {
    return `<div class="table" tabindex="0"><table><thead><tr>${headers.join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
  }

  const columnHeaders = labels => labels.map(label => `<th scope="col">${html(label)}</th>`);

  function simpleTable(headers, rows) {
    return table(columnHeaders(headers), rows.map(row =>
      `<tr>${row.map(cell => `<td>${html(cell)}</td>`).join('')}</tr>`));
  }

  const winRate = team => (team.wins + team.ties / 2) / (team.wins + team.losses + team.ties || 1);
  const standingsTiebreaker = (a, b) => b.pf - a.pf || a.name.localeCompare(b.name);
  const compareStandings = (a, b) => winRate(b) - winRate(a) || standingsTiebreaker(a, b);

  function standings() {
    const labels = {name:'Team', record:'Record', pf:'Points for', pa:'Points against'};
    const compare = (a, b) => {
      if (state.sort === 'name') return a.name.localeCompare(b.name);
      if (state.sort === 'record') return winRate(a) - winRate(b);
      return a[state.sort] - b[state.sort];
    };
    const sorted = [...teams.values()].sort((a,b) => state.direction * compare(a,b) || standingsTiebreaker(a,b));
    const headers = Object.entries(labels).map(([key, label]) => {
      const active = key === state.sort;
      const direction = state.direction === 1 ? 'ascending' : 'descending';
      return `<th scope="col"${active ? ` aria-sort="${direction}"` : ''}><button data-sort="${key}">${label}${active ? (state.direction === 1 ? ' ↑' : ' ↓') : ''}</button></th>`;
    });
    return `<div class="heading"><div><h2>Standings</h2><p>Sort any column or select a team to see its roster and picks.</p></div></div>
      ${table(headers, sorted.map(team => `<tr><td>${teamButton(team.id)}</td><td>${record(team)}</td><td>${points(team.pf)}</td><td>${points(team.pa)}</td></tr>`))}`;
  }

  function projectedLineupTotal(week, teamId) {
    const savedLineups = lineupWeeks?.[week];
    const lineup = savedLineups?.source === 'projected' ? savedLineups.teams?.[teamId] : null;
    const occupied = lineup?.filter(slot => slot.playerId && slot.playerId !== '0');
    if (!lineup?.length || (occupied.length && !occupied.some(slot => Number.isFinite(slot.projectedPoints)))) {
      return null;
    }
    return occupied.reduce((sum, slot) => sum + (slot.projectedPoints ?? 0), 0);
  }

  const currentInputs = data.medianModel.inputs?.[currentWeek];
  // Older snapshots put completed-game points in weeks, but kept Sleeper's total in the forecast inputs.
  const currentScores = new Map((currentInputs?.matchups ?? []).map(row => [row.roster_id, row.custom_points ?? row.points]));
  const completedNflTeams = new Set((currentInputs?.schedule ?? [])
    .filter(game => Number(game.week) === currentWeek && game.status === 'complete')
    .flatMap(game => [game.home, game.away]));
  const finalizedTeams = new Set((currentInputs?.matchups ?? [])
    .filter(({starters}) => starters?.length === lineupSlotLabels.length && starters.every(id =>
      id && id !== '0' && completedNflTeams.has(data.medianModel.players[id]?.[0])))
    .map(matchup => matchup.roster_id));
  const scoreFinalized = (week, id) => week <= data.medianModel.lastScored ||
    (week === currentWeek && (data.currentWeekFinished || finalizedTeams.has(id) ||
      currentWeekForecast?.byTeam.get(id)?.finalized));

  const carryResults = simulation => ({
    results:simulation?.results, stale:!!simulation?.results, requested:simulation?.requested,
  });
  const matchupSimulations = new Map([...(previous?.matchupSimulations ?? [])]
    .map(([week, simulation]) => [week, carryResults(simulation)]));
  const selectedMatchups = new Map(previous?.selectedMatchups);

  function matchupGames(week) {
    const scheduled = data.playoffModel.schedule[week - data.medianModel.lastScored - 1];
    return data.weeks[week] ?? scheduled?.map(game => game.map(id => ({id, points:0}))) ?? [];
  }

  function probabilityRow(label, left, right, bars, card) {
    return `<div class="matchup-probability" role="group" aria-label="${label}">
      <span aria-label="${html(name(card[0].id))}: ${left}%">${left}%</span>
      <div class="probability-bars" aria-hidden="true">${bars}</div>
      <span aria-label="${html(name(card[1].id))}: ${right}%">${right}%</span></div>`;
  }

  function matchupHeader(game, week, results) {
    const forecast = week === currentWeek ? currentWeekForecast?.byTeam : undefined;
    const percent = value => points(value, 1);
    const scores = game.map(row => {
      const finalized = scoreFinalized(week, row.id);
      const score = (week === currentWeek ? currentScores.get(row.id) : undefined) ?? row.points;
      const projection = finalized ? score : forecast?.get(row.id)?.mean ?? projectedLineupTotal(week, row.id);
      return `<div class="current-matchup-team">${teamButton(row.id)}
        <div class="current-matchup-scores">
          <strong class="current-matchup-score${finalized ? ' is-final' : ''}" title="${finalized ? 'Final score' : 'Current score'}">${points(score)}</strong>
          <span class="current-matchup-projection" title="Projected final score">${projection == null ? points(null) : `~${points(projection, 1)}`}</span>
        </div></div>`;
    });
    const win = results?.winProbabilities.get(game[0]?.id);
    const leftWinTenths = Math.round(win * 1000);
    const winRow = win == null ? '' : probabilityRow('Win probability', percent(leftWinTenths / 10), percent((1000 - leftWinTenths) / 10),
      `<span class="probability-track win-track${win > .5 ? ' favorite-left' : ''}" style="--fill:${win * 100}%"></span>`, game);
    const showMedian = results && data.playoffModel.medianGame && week < data.medianModel.playoffStart && game.length === 2;
    const median = showMedian ? game.map(({id}) => results.teams.get(id).medianWins) : [];
    const medianRow = showMedian ? probabilityRow('Median probability', percent(median[0] * 100), percent(median[1] * 100), median.map(value =>
      `<span class="probability-track median-track" style="--fill:${value * 100}%"></span>`).join(''), game) : '';
    return `<div class="current-matchup-teams">${scores.join('')}</div>
      ${winRow || medianRow ? `<div class="matchup-probabilities">${winRow}${medianRow}</div>` : ''}`;
  }

  function lineupPlayerName(playerId) {
    return playerId && playerId !== '0' ? lineupSnapshot?.players?.[playerId] ?? playerId : '—';
  }

  function matchupDetail(games, week, results) {
    const pairs = games.filter(game => game.length === 2);
    if (!pairs.length) return '';
    const options = pairs.map(([left, right], index) => [index, `${name(left.id)} vs. ${name(right.id)}`]);
    const selectedIndex = selectedMatchups.get(week) ?? 0;
    const selected = pairs[selectedIndex] ? selectedIndex : 0;
    const game = pairs[selected];
    const [left, right] = game.map(({id}) => lineupWeeks?.[week]?.teams?.[id] ?? []);
    const slotCount = Math.max(left.length, right.length);
    const rows = Array.from({length:slotCount}, (_, index) => {
      const slot = left[index]?.slot ?? right[index]?.slot;
      const position = {WRT:'FLEX', WRTQ:'SUPERFLEX'}[slot] ?? slot ?? '—';
      return `<tr><td>${html(lineupPlayerName(left[index]?.playerId))}</td>
        <th scope="row"><span>${html(position)}</span></th>
        <td>${html(lineupPlayerName(right[index]?.playerId))}</td></tr>`;
    });
    return `<section class="matchup-detail" aria-label="Matchup details">
      <div class="matchup-detail-controls">${select('Matchup', 'matchupDetail', options, selected)}</div>
      <article class="card">
        ${matchupHeader(game, week, results)}
        ${slotCount ? `<table class="matchup-lineups" aria-label="Starting lineups: ${html(options[selected][1])}">
          <tbody>${rows.join('')}</tbody></table>` : '<p>No saved lineups for this matchup.</p>'}
      </article></section>`;
  }

  function matchups() {
    const {week} = state;
    const games = matchupGames(week);
    const forecast = week >= currentWeek;
    const simulation = matchupSimulations.get(week);
    const {results, loading} = simulation ?? {};
    const heading = `<div class="heading"><div><h2>Matchups</h2><p>Browse weekly scores by team.</p></div>
      <div class="filters">${select('Week','week', matchupWeeks.map(week => [week, `Week ${week}`]), state.week)}
      ${forecast && games.length ? `<button data-run-matchups ${loading ? 'disabled' : ''}>${loading ? 'Simulating…' : 'Run Monte Carlo'}</button>` : ''}</div></div>`;
    const empty = '<p>No matchups available for this selection.</p>';
    if (forecast) return `${heading}${simulationStatus(simulation)}
      ${games.length ? `<div class="cards current-matchups">${games.map(game =>
        `<article class="card">${matchupHeader(game, week, results)}</article>`).join('')}</div>` : empty}
      ${results ? `<p class="matchup-projected-median">Projected median <strong>${points(results.projectedMedian, 1)}</strong></p>` : ''}
      ${matchupDetail(games, week, results)}`;
    const finalized = week <= data.medianModel.lastScored;
    const scores = games.flat().map(row => row.points).sort((a, b) => a - b);
    const middle = (scores.length - 1) / 2;
    const median = finalized && data.playoffModel.medianGame && week < data.medianModel.playoffStart &&
      scores.length > 0 && scores.length === teams.size && scores.every(Number.isFinite)
      ? (scores[Math.floor(middle)] + scores[Math.ceil(middle)]) / 2 : null;
    return `${heading}
      ${games.length ? `<div class="cards">${games.map(game => `<article class="card">${game.map(row => {
        const opponent = game.length === 2 ? game.find(other => other.id !== row.id) : null;
        const headToHeadWin = finalized && Number.isFinite(row.points) &&
          Number.isFinite(opponent?.points) && row.points > opponent.points;
        const trophy = headToHeadWin ? '<span class="matchup-badge trophy" role="img" aria-label="Head-to-head win" title="Head-to-head win">🏆</span>' : '';
        const medianBadge = median !== null && row.points > median
          ? '<span class="matchup-badge median-badge" role="img" aria-label="Median win" title="Median win">M</span>' : '';
        return `<div class="result">${teamButton(row.id)}<div class="matchup-score">${trophy}${medianBadge}
          <strong class="matchup-points">${points(row.points)}</strong></div></div>`;
      }).join('')}</article>`).join('')}</div>`
        : empty}
      ${matchupDetail(games, week)}`;
  }

  function matchupForecast(week) {
    const {inputs, lastScored, players} = data.medianModel;
    let lineups;
    let final;
    if (week <= lastScored) {
      lineups = (data.weeks[week] ?? []).flat().map(row => ({id:row.id, fixed:row.points, mean:row.points, events:[]}));
      final = true;
    } else if (week > currentWeek) {
      final = false;
      lineups = [...teams.keys()].map(id => {
        const mean = projectedLineupTotal(week, id);
        if (!Number.isFinite(mean)) throw Error(`Saved lineup projections unavailable for ${name(id)}.`);
        const events = lineupWeeks[week].teams[id].flatMap(({playerId, projectedPoints}) =>
          playerId && playerId !== '0' && projectedPoints != null
            ? projectCurrentWeekPlayer(players[playerId]?.[1], projectedPoints, 1).events : []);
        return {id, fixed:0, mean, events};
      });
    } else {
      const snapshot = inputs?.[week];
      if (!snapshot) throw Error('Matchup forecast inputs are unavailable. Sync Data to refresh them.');
      const {matchups, schedule} = snapshot;
      const games = new Map(schedule.filter(game => Number(game.week) === week).map(game => [String(game.game_id), game]));
      if (!games.size) throw Error('The NFL schedule is unavailable for this week.');
      const ended = game => game.status === 'complete' || game.status === 'canceled';
      final = [...games.values()].every(ended);
      const gameByTeam = new Map([...games.values()].flatMap(game => [[game.home,game], [game.away,game]]));
      const projectionByPlayer = new Map();
      for (const row of projectionWeeks?.[week] ?? []) {
        if (row.company !== 'rotowire' || row.category !== 'proj' || !games.has(String(row.game_id))) continue;
        const previous = projectionByPlayer.get(row.player_id);
        if (!previous || row.last_modified > previous.last_modified) projectionByPlayer.set(row.player_id, row);
      }
      lineups = matchups.filter(row => row.matchup_id != null).map(row => {
        const fixed = row.custom_points ?? row.points;
        const finalized = row.custom_points != null || final;
        const team = {id:row.roster_id, fixed, mean:fixed, events:[], finalized};
        if (finalized) return team;
        const savedLineup = lineupWeeks?.[week]?.teams?.[row.roster_id];
        if (!savedLineup?.length) throw Error(`Saved lineup unavailable for ${name(team.id)}.`);
        for (const {playerId: id, pregamePoints} of savedLineup) {
          if (!id || id === '0') continue;
          const [nflTeam, position, injuryStatus] = players[id] ?? [];
          const projection = projectionByPlayer.get(id);
          const game = games.get(String(projection?.game_id)) ?? gameByTeam.get(nflTeam);
          if (!game || ended(game) || injuryStatus?.toUpperCase() === 'OUT') continue;
          const remaining = game.status === 'pre_game' ? 1 : game.remainingFraction;
          if (!Number.isFinite(remaining)) {
            throw Error(`The game clock for ${game.away} at ${game.home} is unavailable. Sync Data to refresh it.`);
          }
          const player = projectCurrentWeekPlayer(position ?? projection?.player?.position, pregamePoints, remaining);
          team.mean += player.mean;
          team.events.push(...player.events);
        }
        return team;
      });
    }
    const byTeam = new Map(lineups.map(team => [team.id, team]));
    if (lineups.length !== teams.size || byTeam.size !== teams.size ||
        lineups.some(team => !teams.has(team.id) || !Number.isFinite(team.fixed))) {
      throw Error('Complete scores for all league teams are required.');
    }
    return {lineups, byTeam, final};
  }

  let currentWeekForecast;
  let currentWeekForecastError;
  if (currentWeek > data.medianModel.lastScored && currentWeek <= data.medianModel.playoffStart) {
    try {
      currentWeekForecast = matchupForecast(currentWeek);
    } catch (error) {
      currentWeekForecastError = error.message;
    }
  }

  function matchupSimulationInput(week) {
    if (week === currentWeek && currentWeekForecastError) throw Error(currentWeekForecastError);
    const forecast = week === currentWeek ? currentWeekForecast : undefined;
    const {lineups, byTeam} = forecast ?? matchupForecast(week);
    if (lineups.length % 2) throw Error('An even number of league teams is required.');
    const pairs = matchupGames(week).map(game => game.map(row => row.id));
    return {lineups, pairs:pairs.filter(pair => pair.length === 2 && pair.every(id => byTeam.has(id)))};
  }

  function lineupSlotAverages(teamId) {
    const playedWeeks = Object.entries(lineupWeeks ?? {})
      .filter(([week, snapshot]) => Number(week) <= lastRegularSeasonWeek && snapshot.source === 'played')
      .map(([, snapshot]) => snapshot.teams);
    if (!playedWeeks.length) return '<p>No completed lineup scores available.</p>';

    const leagueTeams = [...teams.values()];
    const contenders = leagueTeams.filter(team => winRate(team) > 0.2);
    const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const rows = lineupSlotLabels.map((label, index) => {
      const averages = new Map(leagueTeams.map(team => {
        const scores = playedWeeks.map(week => week?.[team.id])
          .filter(lineup => lineup?.some(slot => Number.isFinite(slot.actualPoints)))
          .map(lineup => {
            const slot = lineup[index];
            if (slot && (!slot.playerId || slot.playerId === '0')) return 0;
            return slot?.actualPoints;
          }).filter(Number.isFinite);
        return [team.id, mean(scores)];
      }));
      const average = averages.get(teamId);
      const leagueAverage = mean([...averages.values()].filter(Number.isFinite));
      const contendingAverage = mean(contenders.map(team => averages.get(team.id)).filter(Number.isFinite));
      const delta = average == null || contendingAverage == null ? 0 : average - contendingAverage;
      const distance = Math.abs(delta);
      const tone = distance <= 0.5 ? 'neutral' : delta > 0 ? 'above' : 'below';
      const intensity = distance > 1.5 ? ' vivid' : '';
      return `<tr><th scope="row">${label}</th><td class="slot-average ${tone}${intensity}">${points(average, 1)}</td>
        <td>${points(contendingAverage, 1)}</td><td>${points(leagueAverage, 1)}</td></tr>`;
    });
    return table(columnHeaders(['Slot', 'AVG', 'Contending AVG', 'League AVG']), rows);
  }

  function leagueTeams() {
    const team = teams.get(state.team);
    const showLineups = state.teamSection === 'Lineups';
    const savedLineup = showLineups ? lineupWeeks?.[state.lineupWeek]?.teams?.[state.team] : null;
    const bench = team.bench.filter(player => !player.reserveTag && !player.unavailable && player.average > 8);
    const reserve = team.bench.filter(player => player.reserveTag);
    const picks = data.picks.filter(pick => pick.owner === state.team)
      .sort((a,b) => a.year - b.year || a.round - b.round || name(a.original).localeCompare(name(b.original)));
    const playerCells = player =>
      [player?.name ?? '—', player?.rank ?? '—', points(player?.total, 0), points(player?.average, 1)];
    const pickCards = [1, 2, 3].map(offset => {
      const year = data.season + offset;
      const rows = picks.filter(pick => pick.year === year).map(pick => [pick.round, name(pick.original)]);
      return `<section class="card"><h3>${year}</h3>${rows.length
        ? simpleTable(['Round','Original team'], rows) : '<p>No picks available.</p>'}</section>`;
    }).join('');
    const headers = ['Player','Rank','TTL','AVG'];
    const metrics = [
      ['Average Points', team.analytics.average],
      ['Starter Average Points', team.analytics.starterAverage],
      ['Points Standard Deviation', team.analytics.variance == null ? null : Math.sqrt(team.analytics.variance)],
    ];
    return `<div class="heading"><div><h2>League Teams</h2>
      <div class="team-subtabs" role="group" aria-label="Team sections">${teamSections.map(section =>
        `<button type="button" data-team-section="${section}" aria-pressed="${section === state.teamSection}">${section}</button>`
      ).join('')}</div></div>
      <div class="filters">${select('Team','team', teamOptions, state.team)}
      ${showLineups ? select('Week', 'lineupWeek', matchupWeeks.slice().reverse().map(week =>
        [week, `Week ${week}`]), state.lineupWeek) : ''}</div></div>
      ${state.teamSection === 'Assets' ? `<div class="assets"><section class="stack"><h3>Roster</h3>
      <section class="card"><h3>Lineup</h3><p>Selected by season average.</p>
      ${simpleTable(['Slot', ...headers], team.lineup.map(({slot, player}) => [slot, ...playerCells(player)]))}</section>
      <section class="card"><h3>Bench</h3>${bench.length ? simpleTable(headers, bench.map(playerCells))
        : '<p>No bench players.</p>'}</section>
      <section class="card"><h3>Reserve</h3>${reserve.length ? simpleTable(['Player','Tag','AVG'],
        reserve.map(player => [player.name, player.reserveTag, points(player.average, 1)]))
        : '<p>No reserve players.</p>'}</section></section>
      <section class="stack pick-years"><h3>Draft Picks</h3>${pickCards}
      <p>Pick ownership uses Sleeper trades and the league’s current draft settings.</p></section></div>`
      : state.teamSection === 'Stats' ? `<section class="analytics"><h3>Analytics</h3><dl class="metrics">${metrics.map(([label, value]) =>
        `<div class="card"><dt>${label}</dt><dd>${points(value, 1)}</dd></div>`).join('')}</dl></section>
        <section class="card"><h3>Average Points by Position</h3>${lineupSlotAverages(state.team)}</section>
        <p>A team is regarded as 'contending' if their win percentage is above 20%.</p>`
      : `<p>View weekly lineups as they are recorded internally by our system.</p>
      ${savedLineup?.length ? table(columnHeaders(['Slot', 'Player', 'PTS']),
        savedLineup.map(({slot, playerId, actualPoints, pregamePoints}) => {
          const player = lineupPlayerName(playerId);
          return `<tr><td>${html(slot)}</td><td>${html(player)}</td><td>
            <span class="lineup-points"><strong aria-label="Actual points">${actualPoints == null ? '' : points(actualPoints)}</strong>
            <span aria-label="Pregame projection">${pregamePoints ? points(pregamePoints) : '0'}</span></span></td></tr>`;
        }))
      : '<p>No saved lineup for this week.</p>'}
      <p>Lineups are configured according to the following rules.</p>
      <ul>
        <li><strong>Past Weeks:</strong> The 9 starters are rearranged greedily from top to bottom according to their pregame projections. The intended effect is to standardize the lineup so it functions like a depth chart. This is visually insightful, but more importantly it allows for the more accurate estimation of 'Average Points by Position' in the 'Stats' subtab.</li>
        <li><strong>Current and Future Weeks:</strong> The lineup is selected to reflect the maximum possible projection the manager could achieve at this point in time. For the current week, this means any locked players remain where they are.</li>
      </ul>`}`;
  }

  function draft() {
    const year = data.season + 1;
    const order = [...teams.values()].sort(compareStandings).reverse();
    const picks = data.picks.filter(pick => pick.year === year);
    const owners = new Map(picks.map(pick => [`${pick.round}:${pick.original}`, pick.owner]));
    const rounds = [...new Set(picks.map(pick => pick.round))].sort((a, b) => a - b);
    const labels = order.map(team => `<div class="draft-label" tabindex="0" data-draft-team="${team.id}"
      aria-label="Highlight picks owned by ${html(team.name)}"><span>${html(team.name)}</span></div>`).join('');
    const tiles = rounds.flatMap(round => order.map((team, index) => {
      const owner = owners.get(`${round}:${team.id}`);
      const ownerName = owner == null ? 'Unassigned' : name(owner);
      const description = html(`Pick ${round}.${String(index + 1).padStart(2, '0')}, originally ${team.name}, owned by ${ownerName}`);
      return `<div class="draft-pick" data-owner="${owner ?? ''}" role="listitem" aria-label="${description}"
        title="${description}"><span>${html(ownerName)}</span></div>`;
    })).join('');
    return `<div class="heading"><div><h2>${year} Draft Order</h2>
      <p>Projected from the standings in reverse order. Each tile shows the current pick owner.</p></div></div>
      <div class="draft-scroll" tabindex="0" role="region" aria-label="Draft board">
        <div class="draft-board" role="list" style="--teams:${order.length}">${labels}${tiles}</div>
      </div>${draftProjections(year)}`;
  }

  function updateDraftFade(board) {
    board.toggleAttribute('data-fade-left', board.scrollLeft > 1);
    board.toggleAttribute('data-fade-right', board.scrollLeft + board.clientWidth < board.scrollWidth - 1);
  }

  const seasonSimulations = {
    draft:carryResults(previous?.seasonSimulations.draft),
    playoffs:carryResults(previous?.seasonSimulations.playoffs),
  };
  let seasonSettingsVersion = 0;

  function invalidateSeasonSimulations() {
    seasonSettingsVersion++;
    for (const simulation of Object.values(seasonSimulations)) {
      simulation.stale = true;
      simulation.error = undefined;
    }
  }

  function playoffModelReady() {
    const model = data.playoffModel;
    return model.supported && !currentWeekForecastError
      && Array.from({length:model.schedule.length + 3}, (_, index) =>
        index < model.schedule.length ? data.medianModel.lastScored + 1 + index
          : data.medianModel.playoffStart + index - model.schedule.length
      ).every(week => data.teams.every(team => Number.isFinite(playoffMean(week, team.id))))
      && model.schedule.every(week => {
        const ids = week.flat();
        return week.every(game => game.length === 2) && ids.length === teams.size
          && new Set(ids).size === teams.size && ids.every(id => teams.has(id));
      });
  }

  function playoffMean(week, teamId) {
    if (week === currentWeek && currentWeekForecast) return currentWeekForecast.byTeam.get(teamId)?.mean;
    if (scoreFinalized(week, teamId)) {
      return data.weeks[week]?.flat().find(row => row.id === teamId)?.points;
    }
    return projectedLineupTotal(week, teamId);
  }

  function seasonSimulationInput(draftOrder) {
    const {schedule, medianGame} = data.playoffModel;
    // Resolve projections and any fixed scores once before running the trials.
    const weeklyGames = schedule.map((games, index) => {
      const week = data.medianModel.lastScored + 1 + index;
      return games.map(game => game.map(id => {
        const mean = playoffMean(week, id);
        const finalized = scoreFinalized(week, id);
        const currentLineup = week === currentWeek ? currentWeekForecast?.byTeam.get(id) : undefined;
        return {id, mean, currentWeek:currentLineup, fixed:finalized ? Math.round(mean * 100) : undefined};
      }));
    });
    const playoffMeans = Array.from({length:3}, (_, round) => new Map(data.teams.map(team =>
      [team.id, playoffMean(data.medianModel.playoffStart + round, team.id)])));
    // Pair teams on pregame expectations even if the quarterfinal is already live.
    const pairingMeans = [0, 1].map(round => {
      const week = data.medianModel.playoffStart + round;
      return new Map(data.teams.map(({id}) => [id, lineupWeeks[week].teams[id]
        .reduce((sum, slot) => sum + (slot.pregamePoints ?? 0), 0)]));
    });
    return {
      championshipReseeding, pairingMeans,
      leagueTeams: data.teams, weeklyGames, playoffMeans, medianGame, varianceMultiplier, draftOrder,
      currentWeekPlayoff: currentWeek === data.medianModel.playoffStart ? currentWeekForecast?.byTeam : undefined,
    };
  }

  const percent = (count, total = trialCount) => `${(100 * count / total).toFixed(1)}%`;

  function simulationButton(ready, view) {
    const {loading} = seasonSimulations[view];
    return `<div class="playoff-run"><button data-run-playoffs ${ready && !loading ? '' : 'disabled'}>
      ${loading ? 'Simulating…' : 'Run Monte Carlo'}</button>
      <span class="simulation-spinner" aria-hidden="true" ${loading ? '' : 'hidden'}></span></div>${simulationStatus(seasonSimulations[view])}`;
  }

  function simulationStatus(simulation) {
    return simulation?.error ? `<p role="status">${html(simulation.error)}</p>` : '';
  }

  const finishDistributions = {
    regular: {field:'finishes', total:trialCount},
    postseason: {field:'postseasonFinishes', total:postseasonTrialCount},
  };

  function probabilityHeatmap({title, rows, distribution: {field, total}, controls = ''}) {
    const heading = `<h3>${html(title)}</h3>`;
    const positions = Array.from({length:teams.size}, (_, index) =>
      `<div class="finish-position">${index + 1}</div>`).join('');
    const lowColor = [48, 55, 53];
    const highColor = [214, 248, 134];
    const heatRows = rows.map(row => {
      const teamName = name(row.id);
      const counts = row[field];
      const mostLikely = counts.indexOf(Math.max(...counts));
      const cells = counts.map((count, index) => {
        // The square-root scale makes low probabilities easier to distinguish by color.
        const intensity = Math.sqrt(count / total);
        const color = lowColor.map((channel, i) =>
          Math.round(channel + (highColor[i] - channel) * intensity));
        const chance = percent(count, total);
        const label = html(`${teamName}, position ${index + 1}, ${chance}`);
        const emphasis = index === mostLikely ? 'color:#000;font-weight:700' : 'color:#fff';
        return `<div class="finish-cell" title="${label}" style="background-color:rgb(${color.join(',')});${emphasis}">${chance}</div>`;
      }).join('');
      return `<div class="finish-team">${html(teamName)}</div>${cells}`;
    }).join('');
    return `<section class="analytics finish-heatmap">
      ${controls ? `<div class="heading">${heading}${controls}</div>` : heading}
      <div class="finish-scroll"><div class="finish-grid" style="grid-template-columns:11rem repeat(${teams.size}, 3.5rem)">
        <div></div>${positions}${heatRows}
      </div></div>
    </section>`;
  }

  function pickRangeEndpoint(counts, coverage, fromRight) {
    const tail = postseasonTrialCount * (100 - coverage);
    let cumulative = 0;
    for (let offset = 0; offset < counts.length; offset++) {
      const index = fromRight ? counts.length - 1 - offset : offset;
      cumulative += counts[index];
      if (200 * cumulative > tail) return index + 1;
    }
  }

  function projectedOwnershipBoard(year) {
    const draftResults = seasonSimulations.draft.results;
    const options = [['all', 'No Team Selected'], ...draftResults.rows.map(row => [String(row.id), name(row.id)])];
    return `<section class="analytics">
      <div class="heading"><div><h3>Projected Pick Ownership</h3>
      <p>Dots show expected pick positions. Bars span the middle <span data-pick-coverage>${state.pickCoverage}%</span> of outcomes.</p></div>
      <div class="filters"><label><span>m (<output for="pick-coverage">${state.pickCoverage}%</output>)</span>
        <input type="range" id="pick-coverage" min="20" max="100" step="5" value="${state.pickCoverage}">
      </label>${select('Pick owner', 'projectedPickOwner', options, state.projectedPickOwner)}</div></div>
      <div class="finish-scroll" data-pick-ranges tabindex="0" role="region" aria-label="Projected pick ownership">
        ${pickRangeRounds(year)}
      </div>
    </section>`;
  }

  function pickRangeRounds(year) {
    const draftResults = seasonSimulations.draft.results;
    const picks = data.picks.filter(pick => pick.year === year);
    const rounds = [...new Set(picks.map(pick => pick.round))].sort((a, b) => a - b);
    const standingByTeam = new Map([...teams.values()].sort(compareStandings)
      .map((team, index) => [team.id, index]));
    const positions = new Map(draftResults.rows.map(row => {
      let mean = 0;
      row.postseasonFinishes.forEach((count, index) => {
        const slot = index + 1;
        mean += slot * count / postseasonTrialCount;
      });
      const low = pickRangeEndpoint(row.postseasonFinishes, state.pickCoverage, false);
      const high = pickRangeEndpoint(row.postseasonFinishes, state.pickCoverage, true);
      return [row.id, {mean, low, high}];
    }));
    const x = slot => 100 * (slot - 1) / (teams.size - 1);
    return rounds.map(round => {
      const roundPicks = picks.filter(pick => pick.round === round && positions.has(pick.original))
        .sort((a, b) => standingByTeam.get(b.original) - standingByTeam.get(a.original));
      return `<div class="pick-range-round"><h4>Round ${round}</h4><div class="pick-range-axis"
        style="--pick-count:${roundPicks.length}">
        ${Array.from({length:teams.size}, (_, index) =>
          `<span class="pick-range-tick" style="left:${x(index + 1)}%">${index + 1}</span>`).join('')}
        ${roundPicks.map((pick, index) => {
          const {mean, low, high} = positions.get(pick.original);
          const label = html(`Round ${round}, originally ${name(pick.original)}, owned by ${pick.owner == null ? 'Unassigned' : name(pick.owner)}. Expected pick ${mean.toFixed(2)}. Middle ${state.pickCoverage}% range ${low} to ${high}.`);
          const highlighted = String(pick.owner) === state.projectedPickOwner;
          return `<div class="pick-range ${highlighted ? 'pick-range-owned' : ''}" style="--lane:${index}">
            <span class="pick-range-bar" style="left:${x(low)}%;width:${x(high)-x(low)}%"></span>
            <span class="pick-range-dot" tabindex="0" title="${label}" aria-label="${label}" style="left:${x(mean)}%"></span>
          </div>`;
        }).join('')}
      </div></div>`;
    }).join('');
  }

  function draftProjections(year) {
    const ready = playoffModelReady();
    const draftResults = seasonSimulations.draft.results;
    return `<section class="analytics draft-projections">
      <div class="heading"><div><h2>${year} Draft Projections</h2>
      <p>Simulate ${trialCount.toLocaleString()} regular seasons and ${postseasonsPerTrial} postseasons per season.</p></div></div>
      ${simulationButton(ready, 'draft')}
       ${!ready ? `<p>${html(currentWeekForecastError ?? 'Simulation requires a complete remaining schedule and lineup projections through Week 17.')}</p>`
        : draftResults ? `${projectedOwnershipBoard(year)}${probabilityHeatmap({
          title:'Draft position probabilities', rows:draftResults.rows, distribution:finishDistributions.postseason,
        })}` : ''}
      </section>`;
  }

  function playoffs() {
    const ready = playoffModelReady();
    const playoffResults = seasonSimulations.playoffs.results;
    const cutoffRecord = rateTotal => {
      const games = playoffResults.games;
      const wins = Math.round(10 * games * rateTotal / trialCount) / 10;
      return `${points(wins, 1)} – ${points(games - wins, 1)}`;
    };
    return `<div class="heading"><div><h2>Playoffs</h2>
      <p>Simulate ${trialCount.toLocaleString()} regular seasons and ${postseasonsPerTrial} postseasons per season.</p></div></div>
      ${simulationButton(ready, 'playoffs')}
      <p>The current week uses the NFL game clock and player scores to date. For future weeks, scoring variance equals the team’s projected points times the variance multiplier.</p>
      ${!ready ? `<p>${html(currentWeekForecastError ?? 'Simulation requires a complete remaining schedule, lineup projections for every simulated week, and a supported six-team bracket before the playoffs begin.')}</p>`
      : playoffResults ? `<p>Results with future-week variance multiplier set to ${playoffResults.varianceMultiplier}.</p>
        ${simpleTable(['Team','Championship','Bye Qualification','Playoff Qualification','Expected Win Rate'],
        playoffResults.rows.map(row => [name(row.id), percent(row.champion, postseasonTrialCount), percent(row.bye),
          percent(row.qualified), (row.winRate / trialCount).toFixed(3)]))}
        ${probabilityHeatmap({
          title:'Finish probabilities', rows:playoffResults.rows,
          distribution:state.finishView === 'postseason' ? finishDistributions.postseason : finishDistributions.regular,
          controls:select('Season stage', 'finishView', [['regular','Regular season'], ['postseason','Postseason']], state.finishView),
        })}
        <section class="analytics"><dl class="metrics">
        <div class="card"><dt>Projected Playoff Cutoff</dt><dd>${cutoffRecord(playoffResults.cutoffs.playoff)}</dd></div>
        <div class="card"><dt>Projected Bye Cutoff</dt><dd>${cutoffRecord(playoffResults.cutoffs.bye)}</dd></div>
        </dl><p>Average records of the 6th and 2nd seeds across all trials. Ties count as half a win and half a loss.</p></section>`
        : ''}`;
  }

  function renderProjectionHistogram() {
    const chart = content.querySelector('[data-projection-chart]');
    const mean = state.remainingProjection;
    const moments = currentWeekMoments(projectionExamplePosition);
    const rateTime = mean / moments.mean;
    const sd = Math.sqrt(moments.variance * rateTime);
    const minScore = -5, maxScore = 50;
    const binCount = maxScore - minScore;
    const x = score => 100 * (score - minScore) / binCount;
    const bins = Array(binCount).fill(0);
    const {firstScore, probabilities} = currentWeekDistribution(projectionExamplePosition, rateTime);
    probabilities.forEach((probability, index) => {
      const score = firstScore + index;
      if (score < 10 * minScore || score > 10 * maxScore) return;
      const bin = Math.min(Math.floor(score / 10) - minScore, binCount - 1);
      bins[bin] += probability;
    });
    const peak = 4 * Math.ceil(Math.max(...bins) * 25);
    const summary = `Mean ${points(mean, 0)} ${mean === 1 ? 'point' : 'points'} · Standard deviation ${points(sd, 1)} points`;
    content.querySelector('output[for="remaining-projection"]').value = mean;
    content.querySelector('[data-projection-summary]').textContent = summary;
    chart.setAttribute('aria-label', `Probability distribution of additional fantasy points from −5 to 50. ${summary}.`);
    chart.innerHTML = `<div class="projection-plot">
      ${[0, 1, 2, 3, 4].map(tick => `<div class="projection-gridline" style="--position:${tick * 25}%"><span>${peak * tick / 4}%</span></div>`).join('')}
      <div class="projection-bars">${bins.map(bin => `<span style="--bar-height:${10000 * bin / peak}%"></span>`).join('')}</div>
      <div class="projection-zero-line" style="--position:${x(0)}%"></div>
      ${Array.from({length:binCount + 1}, (_, index) => {
        const score = minScore + index;
        const major = score % 5 === 0;
        return `<span class="projection-tick${major ? ' projection-major-tick' : ''}" style="--position:${x(score)}%">${major ? `<span>${String(score).replace('-', '−')}</span>` : ''}</span>`;
      }).join('')}
      </div><div class="projection-axis">Additional fantasy points</div>`;
  }

  function bracketDiagram(toiletBowl) {
    const projected = championshipReseeding === 'projection';
    const image = toiletBowl ? 'toilet-bowl' : projected ? 'championship-projection' : 'championship';
    const description = toiletBowl
      ? '7 plays 10 and 8 plays 9. In the semifinals, 12 plays the higher-seeded quarterfinal loser and 11 plays the lower-seeded quarterfinal loser. The semifinal losers meet in the Toilet Bowl.'
      : `${projected ? '3 plays Wild Card 2 and 4 plays Wild Card 1.' : '3 plays 6 and 4 plays 5.'} In the semifinals, 1 plays QF Winner 2 and 2 plays QF Winner 1. The semifinal winners meet in the final.`;
    return `<figure class="bracket-diagram">
      <div class="bracket-scroll" tabindex="0" role="region" aria-label="${toiletBowl ? 'Toilet Bowl' : 'Championship'} bracket">
        <img src="./brackets/${image}.svg" width="900" height="320" alt="${description}">
      </div>
      <figcaption>${toiletBowl
        ? 'This is a loser-advances bracket.  According to the league constitution, reseeding is done automatically according to regular-season standings in the semifinal round.'
        : `According to the league constitution, the 3 seed chooses the assignment of the wild card teams, and the 1 seed chooses the assignment of the quarterfinals winners.  You can specify the model's reseeding logic in "Advanced Settings."`}</figcaption>
    </figure>`;
  }

  function methodology() {
    const moments = currentWeekMoments(projectionExamplePosition);
    const outcomes = currentWeekEventPoints.join(', ').replaceAll('-', '−');
    const rates = currentWeekEventRates[projectionExamplePosition].map(rate => `${rate}<var>k</var>`).join(', ');
    return `<h2>Methodology</h2>
      <section class="card analytics">
        <h3>Data</h3>
        <p>The dashboard stores two main categories of data. Both are intended to refresh daily.</p>
        <ul>
          <li><strong>League data</strong> comes from Sleeper and includes team records, matchup schedules and scores, rosters, starting lineups, league scoring rules, and draft pick ownership.</li>
          <li><strong>Projection data</strong> comes from RotoWire through Sleeper’s projections feed. The dashboard applies the league’s scoring rules to the weekly player projections and uses them to build projected lineups and simulate outcomes.</li>
        </ul>
        <p><strong>Sync Data</strong> rebuilds the same Sleeper snapshots as the scheduled refresh and shows the result in this tab.</p>
      </section>
      <section class="card analytics">
        <h3>Lineups</h3>
        <p>Completed weeks use the starters recorded by Sleeper. For upcoming games, the dashboard fills eligible slots to maximize the lineup’s total RotoWire projection under league scoring rules.</p>
        <p>Once a player’s NFL game starts, a Sleeper starter stays in their assigned slot and a bench player stays on the bench. The dashboard reoptimizes the remaining slots using players whose games have yet to start.</p>
      </section>
      <section class="card analytics">
        <h3>Current week projections</h3>
        <p>The current-week simulations in Matchups, Playoffs, and Draft Projections add simulated points to each team’s Sleeper score at the last sync. ESPN supplies the game clock. An unstarted game has a full game remaining. At halftime, half remains. Finished games and players marked Out keep their recorded points. Matchups uses 50,001 trials. Tied head-to-head trials give either team an equal chance to win. Median ties count as half a win.</p>
        <p>Each player’s additional points are drawn from a compound Poisson distribution with four possible outcomes (${outcomes} points) and respective rates (${rates}).</p>
        <p>There are two parameters:</p>
        <ul>
          <li>The player involvement factor (<var>k</var>). We choose <var>k</var> so that, when <var>t</var> = 1, the expectation of the distribution is equal to the player's pregame projection.</li>
          <li>The remaining time (<var>t</var>). Before the game, <var>t</var> = 1. At halftime, <var>t</var> = 0.5. If a player is marked "OUT", <var>t</var> = 0.</li>
        </ul>
        <p>This means we are always choosing the involvement factor to be proportional to the player's pregame projection, or specifically we select <var>k</var> = <var>p</var>/${moments.mean}.</p>
        <p>The expectation is ${moments.mean}<var>kt</var> and the variance is ${moments.variance}<var>kt</var>. Poisson means and variances scale linearly with the rate scale <var>k</var> and time <var>t</var>. The standard deviation therefore scales with the square root of each.</p>
        <figure class="projection-figure">
          <figcaption>Distribution of additional points</figcaption>
          <div class="projection-control">
            <label for="remaining-projection"><span>Remaining projection (this is <var>p</var> x <var>t</var> = <var>k</var> x <var>t</var> x ${moments.mean})</span></label>
            <div class="range-control"><input type="range" id="remaining-projection" min="1" max="25" step="1" value="${state.remainingProjection}">
              <output for="remaining-projection">${state.remainingProjection}</output></div>
          </div>
          <p data-projection-summary></p>
          <div data-projection-chart role="img"></div>
        </figure>
        <p>A player projected for 10 points at kickoff has the same distribution of additional points as a player projected for 20 points at halftime. Both have the same <var>kt</var>. We leave it to you to decide whether that feels natural.</p>
        <details><summary>Archived player variance model</summary>
        <p>The previous median forecast drew independent normal player scores around their full-game projections. Variance was fitted from historical RotoWire projection errors in squared PPR points. For nonzero projections, <var>p</var> was the projected PPR score floored at 2. A zero projection had zero variance. Standard deviation was the square root of the fitted variance.</p>
        ${simpleTable(['Position','Variance'], [['QB','36.4098 + 1.5083p'], ['RB','0.6254 + 4.2599p'], ['WR','6.8302 + 3.8625p'], ['TE','2.4392 + 4.1774p']])}
        </details>
      </section>
      <section class="card analytics">
        <h3>Playoffs</h3>
        <p>The model simulates ${trialCount.toLocaleString()} regular seasons using weekly lineup projections. Each set of final standings seeds ${postseasonsPerTrial} independent postseason simulations.</p>
        <h4>Championship bracket</h4>
        ${bracketDiagram(false)}
        <h4>Toilet Bowl bracket</h4>
        ${bracketDiagram(true)}
        <h4>Draft order</h4>
        <p>Seeds 12 through 7 receive picks 1 through 6. Championship quarterfinal losers receive picks 7 and 8, and semifinal losers receive picks 9 and 10. Within each pair the worse regular-season seed picks earlier. The runner-up picks 11th and the champion picks 12th.</p>
      </section>`;
  }

  function settings() {
    return `<div class="heading"><h2>Advanced Settings</h2></div>
      <div class="stack settings-cards"><section class="card"><div class="filters">${select('Championship bracket reseeding', 'championshipReseeding', reseedingOptions, championshipReseeding)}</div></section>
        <section class="card"><label for="variance-multiplier">Future-week variance multiplier</label>
          <div class="range-control">
            <input id="variance-multiplier" type="range" min="0" max="10" step="1" value="${varianceMultiplier}">
            <output for="variance-multiplier">${varianceMultiplier}</output>
          </div>
        </section></div>`;
  }

  let field, worker, results, problem, probabilityJob, probabilities, probabilityError;
  const cardLimit=100;
  state.clinchTeam=teamOptions[0][0];
  state.clinchTarget=previous?.state.clinchTarget ?? 0;
  try { field=throughWeek13(data); } catch (error) { problem=error.message; }
  function resetSearch() {
    worker?.terminate();
    worker=results=undefined;
    if (field) problem=undefined;
    probabilityJob?.abort();
    probabilityJob=probabilities=probabilityError=undefined;
  }
  signal.addEventListener('abort',resetSearch);
  function runSearch() {
    resetSearch();
    function finish(message) {
      if (worker!==job) return;
      resetSearch();
      results=message.results;
      problem=message.error;
      if (state.view==='clinching') render('[data-search]');
    }
    let job;
    try {
      job=worker=new Worker('./clinching.js',{type:'module'});
      job.onmessage=event=>finish(event.data);
      job.onerror=()=>finish({error:'Search interrupted. Please retry or choose another team.'});
      job.postMessage({teams:field,id:state.clinchTeam,targetIndex:state.clinchTarget});
    } catch (error) { finish({error:error.message}); }
  }
  async function simulateCardProbabilities() {
    if (probabilityJob || !results?.length) return;
    const job=probabilityJob=new AbortController();
    probabilityError=undefined;
    render();
    try {
      const {lineups}=matchupSimulationInput(lastRegularSeasonWeek);
      const byTeam=new Map(lineups.map(lineup=>[lineup.id,lineup]));
      const input={lineups:field.map(team=>byTeam.get(team.id)),cards:results.slice(0,2*cardLimit)};
      const values=await runMonteCarlo('scenarios',input,job.signal);
      if (!job.signal.aborted) probabilities=values;
    } catch (error) {
      if (!job.signal.aborted) probabilityError=error.message;
    } finally {
      if (probabilityJob===job) {
        probabilityJob=undefined;
        if (state.view==='clinching') render('[data-probabilities]');
      }
    }
  }

  function probabilityRing(probability,elimination) {
    if (probability==null) return '';
    const favorability=elimination?1-probability:probability;
    const hue=120*favorability, lightness=65-17*favorability**3;
    const pct=Math.round(100*probability);
    return `<span class="probability-ring" role="img" aria-label="${pct}% simulated probability"
      style="--arc:${360*probability}deg;--ink:hsl(${hue} 75% ${lightness}%)">
      <span>${pct}<small>%</small></span></span>`;
  }

  function clinching() {
    const {elimination,rank}=targets[state.clinchTarget];
    const outcome=rank===2?'a first-round bye':'the playoffs';
    const action=elimination?'guarantee elimination':'clinch';
    const team=field?.find(x=>x.id===state.clinchTeam);
    const count=results?.length/2;
    const heading=`<div class="heading"><div><div class="eyebrow">Week 14 · Top ${rank===2?'two':'six'}</div>
      <h2>Clinching Scenarios</h2></div><div class="filters">
      ${select('Team','clinchTeam',teamOptions,state.clinchTeam)}
      ${select('Scenario','clinchTarget',targets.map((target,index)=>[index,target.label]),state.clinchTarget)}
      <button data-search ${field?'':'disabled'}>${worker?'Cancel':'Run'}</button></div></div>`;
    if (!team) return heading+'<p>'+html(problem)+'</p>';
    const intro=heading+`<p>Through Week 13 · ${html(team.name)} · ${team.wins} wins · ${points(team.pf/100)} PF</p>
      <p>Meet every condition on any one card to ${action}. Only guarantees based on Week 14 head-to-head and median results are shown.
      Outcomes that depend on final PF margins are excluded. Scores are uncapped. Head-to-head, median and final PF ties are excluded.</p>`;
    if (!results) return intro+`<p role="status">${html(problem || (worker?'Searching all feasible outcomes…':'Choose a team and click Run.'))}</p>`;
    if (!count) return intro+`<h3 role="status">No head-to-head and median results alone guarantee ${elimination?'elimination from contention for':'clinching'} ${outcome}.</h3>`;
    const cards=[];
    for (let i=0;i<Math.min(count,cardLimit);i++) {
      const lines=conditions(field,team.id,results[2*i],results[2*i+1]);
      const detail=lines.length ? `<div class="eyebrow">Scenario ${i+1}</div>
        <ul>${lines.map(line=>'<li>'+html(line)+'</li>').join('')}</ul>`
        : `<h3>Already ${elimination?'eliminated from contention for':'clinched'} ${outcome}</h3>No Week 14 conditions are required.`;
      cards.push(`<article class="card"><div>${detail}</div>${probabilityRing(probabilities?.[i],elimination)}</article>`);
    }
    return intro+`<p>These cards cover every way to ${action} using head-to-head and median results alone. This is the smallest possible number of cards.</p>
      <div class="heading scenario-actions"><div role="status"><strong>${count.toLocaleString()} ${count===1?'scenario':'scenarios'} in the minimum cover</strong> · Fewest conditions first${count>cardLimit?' · Showing the first 100':''}</div>
      <div class="probability-controls"><button data-probabilities ${probabilityJob?'disabled':''}>${probabilityJob?'Simulating…':'Simulate probabilities'}</button>
      <small><i>The sum of probabilities is an upper bound on the overall probability of at least one displayed card occurring.</i></small>
      ${probabilityError?`<p role="alert">${html(probabilityError)}</p>`:''}</div></div>
      <div class="cards scenarios">${cards.join('')}</div>`;
  }

  function render(focusSelector) {
    if (signal.aborted) return;
    startSimulation();
    tabs.forEach(tab => {
      if (tab.dataset.view === state.view) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    content.innerHTML = {standings, matchups, teams:leagueTeams, draft, playoffs, clinching, methodology, settings}[state.view]();
    if (state.view === 'methodology') renderProjectionHistogram();
    const board = content.querySelector('.draft-scroll');
    if (board) {
      updateDraftFade(board);
      board.addEventListener('scroll', () => updateDraftFade(board), {passive:true});
      const picks = board.querySelectorAll('.draft-pick');
      const highlight = () => {
        const label = board.querySelector('.draft-label:hover') ?? board.querySelector('.draft-label:focus-visible');
        picks.forEach(pick => pick.toggleAttribute('data-highlighted', pick.dataset.owner === label?.dataset.draftTeam));
      };
      board.querySelectorAll('.draft-label').forEach(label => {
        for (const event of ['pointerenter', 'pointerleave', 'focus', 'blur']) {
          label.addEventListener(event, () => requestAnimationFrame(highlight));
        }
      });
    }
    if (focusSelector) content.querySelector(focusSelector)?.focus();
  }

  function startSimulation(view = state.view, week = state.week, reroll = false) {
    const isMatchups = view === 'matchups';
    if (isMatchups ? week < currentWeek || !matchupGames(week).length
      : !Object.hasOwn(seasonSimulations, view) || !playoffModelReady()) return;
    const simulation = isMatchups ? matchupSimulations.get(week) ?? {} : seasonSimulations[view];
    if (simulation.loading) return simulation.pending;
    if (!reroll && (simulation.error || simulation.results && !simulation.stale)) return;
    simulation.loading = true;
    simulation.requested = true;
    simulation.error = undefined;
    if (isMatchups) matchupSimulations.set(week, simulation);
    const settingsVersion = seasonSettingsVersion;

    simulation.pending = (async () => {
      try {
        // Let render show the loading state before preparing the simulation inputs.
        await Promise.resolve();
        if (signal.aborted) return;
        const input = isMatchups ? matchupSimulationInput(week) : seasonSimulationInput(view === 'draft');
        const results = await runMonteCarlo(view, input, signal);
        if (signal.aborted || (!isMatchups && settingsVersion !== seasonSettingsVersion)) return;
        if (!isMatchups) {
          results.rows = [...teams.values()].sort(compareStandings).map(team => results.counts.get(team.id));
          delete results.counts;
        }
        simulation.results = results;
        simulation.stale = false;
      } catch (error) {
        if (!signal.aborted && (isMatchups || settingsVersion === seasonSettingsVersion)) simulation.error = error.message;
      } finally {
        simulation.loading = false;
        simulation.pending = undefined;
        if (!signal.aborted && state.view === view && (!isMatchups || state.week === week)) {
          const field = content.contains(document.activeElement) ? document.activeElement.dataset?.field : undefined;
          render(field ? `[data-field="${field}"]` : undefined);
        }
      }
    })();
    return simulation.pending;
  }

  async function refreshPreviousSimulations() {
    await startSimulation();
    for (const [view, simulation] of Object.entries(seasonSimulations)) {
      if (signal.aborted) return;
      if (simulation.requested) await startSimulation(view);
    }
    for (const week of matchupSimulations.keys()) {
      if (signal.aborted) return;
      await startSimulation('matchups', week);
    }
  }

  function setSettingsOpen(open) {
    settingsDropdown.hidden = !open;
    settingsToggle.setAttribute('aria-expanded', String(open));
  }

  setSettingsOpen(false);
  settingsToggle.addEventListener('click', () => setSettingsOpen(settingsDropdown.hidden), listenerOptions);
  document.addEventListener('click', event => {
    if (!settingsDropdown.hidden && !settingsToggle.contains(event.target) && !settingsDropdown.contains(event.target)) {
      setSettingsOpen(false);
    }
  }, listenerOptions);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !settingsDropdown.hidden) {
      setSettingsOpen(false);
      settingsToggle.focus();
    }
  }, listenerOptions);

  tabs.forEach(tab => tab.addEventListener('click', () => {
    state.view = tab.dataset.view;
    if (settingsDropdown.contains(tab)) settingsToggle.focus();
    setSettingsOpen(false);
    render();
  }, listenerOptions));
  content.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-search')) {
      if (worker) resetSearch(); else runSearch();
      render('[data-search]');
      return;
    }
    if (button.hasAttribute('data-probabilities')) {
      void simulateCardProbabilities();
      return;
    }
    if (button.dataset.teamSection) {
      state.teamSection = button.dataset.teamSection;
      render(`[data-team-section="${state.teamSection}"]`);
      return;
    }
    const {sort, team} = button.dataset;
    if (button.hasAttribute('data-run-matchups') || button.hasAttribute('data-run-playoffs')) {
      startSimulation(state.view, state.week, true);
      render();
    } else if (sort) {
      state.direction = state.sort === sort ? -state.direction : sort === 'name' ? 1 : -1;
      state.sort = sort;
      render(`[data-sort="${sort}"]`);
    } else if (team) {
      state.team = Number(team);
      state.view = 'teams';
      render('[data-field="team"]');
    }
  }, listenerOptions);
  content.addEventListener('input', event => {
    if (event.target.id === 'pick-coverage') {
      state.pickCoverage = event.target.valueAsNumber;
      const coverage = `${state.pickCoverage}%`;
      content.querySelector('output[for="pick-coverage"]').value = coverage;
      content.querySelector('[data-pick-coverage]').textContent = coverage;
      content.querySelector('[data-pick-ranges]').innerHTML = pickRangeRounds(data.season + 1);
      return;
    }
    if (event.target.id === 'remaining-projection') {
      state.remainingProjection = event.target.valueAsNumber;
      renderProjectionHistogram();
      return;
    }
    if (event.target.id !== 'variance-multiplier') return;
    varianceMultiplier = event.target.valueAsNumber;
    content.querySelector('output[for="variance-multiplier"]').value = `${varianceMultiplier}`;
    try { localStorage.setItem(varianceStorageKey, String(varianceMultiplier)); } catch { /* Keep the in-memory selection. */ }
    invalidateSeasonSimulations();
  }, listenerOptions);
  content.addEventListener('change', event => {
    const {field} = event.target.dataset;
    if (field==='clinchTeam' || field==='clinchTarget') resetSearch();
    if (!field) return;
    if (field === 'championshipReseeding') {
      championshipReseeding = event.target.value;
      try { localStorage.setItem(reseedingStorageKey, championshipReseeding); } catch { /* The selection still applies in this session. */ }
      invalidateSeasonSimulations();
      return;
    }
    if (field === 'projectedPickOwner') {
      state.projectedPickOwner = event.target.value;
      render('[data-field="projectedPickOwner"]');
      return;
    }
    if (field === 'finishView') {
      state.finishView = event.target.value;
      render('[data-field="finishView"]');
      return;
    }
    if (field === 'matchupDetail') selectedMatchups.set(state.week, Number(event.target.value));
    else state[field] = Number(event.target.value);
    render(`[data-field="${field}"]`);
  }, listenerOptions);
  window.addEventListener('resize', () => {
    const board = content.querySelector('.draft-scroll');
    if (board) updateDraftFade(board);
  }, listenerOptions);
  render();
  if (previous) void refreshPreviousSimulations();
  return {state, season:data.season, selectedWeek, matchupSimulations, selectedMatchups, seasonSimulations};
}

async function initializeDashboard() {
  const syncButton = document.querySelector('#sync-data');
  const syncStatus = document.querySelector('#sync-status');
  let cached;
  try {
    cached = JSON.parse(sessionStorage.getItem(sessionSnapshotKey));
  } catch (error) {
    console.warn('Could not restore this tab’s Sleeper sync.', error);
  }
  const published = await publishedSnapshots().catch(error => {
    if (cached?.league) return cached;
    throw error;
  });
  const useCached = Date.parse(cached?.league?.updated) > Date.parse(published.league.updated);
  let dashboard = startDashboard(useCached ? cached : published);
  let syncing = false;

  async function sync() {
    if (syncing) return;
    syncing = true;
    syncButton.disabled = true;
    syncStatus.textContent = 'Syncing…';
    try {
      const payload = await syncSleeper();
      const snapshots = JSON.parse(payload);
      dashboard = startDashboard(snapshots, dashboard);
      try {
        sessionStorage.setItem(sessionSnapshotKey, payload);
      } catch (error) {
        console.warn('Could not save this tab’s Sleeper sync across reloads.', error);
      }
      syncStatus.textContent = 'Synced for this tab.';
    } catch (error) {
      console.error('Sleeper sync failed.', error);
      syncStatus.textContent = 'Could not sync with Sleeper. Showing previous data.';
    } finally {
      syncing = false;
      syncButton.disabled = false;
    }
  }
  syncButton.addEventListener('click', sync);
  void sync();
}

initializeDashboard().catch(error => {
  console.error(error);
  document.querySelector('#content').textContent =
    'Could not load the Sleeper snapshot. Open the dashboard through GitHub Pages or a local web server.';
});
