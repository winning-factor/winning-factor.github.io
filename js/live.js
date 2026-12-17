/*
 * Live data: reads ESPN's public JSON in the visitor's browser and returns the same
 * table shape as data/snapshot.js, so the rest of the site can't tell them apart.
 */
(function () {
  'use strict';
  const STATS = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byteam?region=us&lang=en&contentorigin=espn&isqualified=true&page=1&limit=50&seasontype=2&season=';
  const STANDINGS = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=';
  const SCORES = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
  const PLAYERS = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=1&limit=1000&sort=general.minutes%3Adesc&seasontype=2&season=';
  const INJURIES = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries';
  const FIELDS = ['season', 'id', 'abbr', 'conf', 'w', 'l', 'gp', 'pts', 'fgm', 'fga', 'tpm', 'ftm', 'fta', 'orb', 'drb', 'tov', 'ast', 'stl', 'blk', 'pf', 'oPts', 'oFgm', 'oFga', 'oTpm', 'oFtm', 'oFta', 'oOrb', 'oDrb', 'oTov', 'oAst', 'oStl', 'oBlk', 'oPf'];
  const BOX = ['offensive.points', 'offensive.fieldGoalsMade', 'offensive.fieldGoalsAttempted', 'offensive.threePointFieldGoalsMade', 'offensive.freeThrowsMade', 'offensive.freeThrowsAttempted', 'offensive.offensiveRebounds', 'defensive.defensiveRebounds', 'offensive.turnovers', 'offensive.assists', 'defensive.steals', 'defensive.blocks', 'general.fouls'];
  const PLAYER_FIELDS = ['season', 'id', 'team', 'gp', 'min', 'pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'reb', 'ast', 'tov', 'stl', 'blk', 'pf'];
  const PLAYER_BOX = ['general.gamesPlayed', 'general.minutes', 'offensive.points', 'offensive.fieldGoalsMade', 'offensive.fieldGoalsAttempted', 'offensive.threePointFieldGoalsMade', 'offensive.threePointFieldGoalsAttempted', 'offensive.freeThrowsMade', 'offensive.freeThrowsAttempted', 'general.rebounds', 'offensive.assists', 'offensive.turnovers', 'defensive.steals', 'defensive.blocks', 'general.fouls'];
  const MIN_GAMES = 5; // below this the rates mean little, so show last season instead

  async function getJson(url, wait = 9000) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), wait);
    try {
      const r = await fetch(url, { signal: stop.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }

  // Player totals for a season. Anyone who changed teams is listed under their latest one.
  async function players(year) {
    const j = await getJson(PLAYERS + year, 25000), names = {}, rows = [];
    const at = Object.fromEntries(j.categories.map((c) => [c.name, c.names]));
    for (const a of j.athletes) {
      const v = {};
      for (const c of a.categories) at[c.name].forEach((n, i) => { v[c.name + '.' + n] = c.values[i]; });
      const box = PLAYER_BOX.map((k) => v[k]);
      if (!box[1]) continue;
      if (box.some((x) => !Number.isFinite(x))) throw new Error('Incomplete stats for ' + a.athlete.displayName);
      names[a.athlete.id] = [a.athlete.displayName, a.athlete.position.abbreviation];
      rows.push([year, Number(a.athlete.id), Number(a.athlete.teamId), ...box]);
    }
    if (rows.length < 300) throw new Error('Expected a full league of players, got ' + rows.length);
    return { names, fields: PLAYER_FIELDS, rows };
  }

  // Who can't play, by player id. Day-to-day players are kept apart because most of them play.
  async function injuries() {
    const j = await getJson(INJURIES), out = {};
    for (const t of j.injuries) for (const i of t.injuries) {
      const id = (i.athlete.links || []).map((l) => /\/id\/(\d+)/.exec(l.href)).find(Boolean);
      if (id) out[id[1]] = { status: i.status, back: (i.details && i.details.returnDate) || null };
    }
    return out;
  }

  async function season(year) {
    const [stats, standings, roster] = await Promise.all([getJson(STATS + year), getJson(STANDINGS + year), players(year).catch((e) => { console.info('Player stats not loaded:', e.message); return null; })]);
    const record = {};
    for (const conf of standings.children) for (const e of conf.standings.entries) {
      const s = Object.fromEntries(e.stats.map((x) => [x.name, x.value])), shown = Object.fromEntries(e.stats.map((x) => [x.name, x.displayValue]));
      record[e.team.id] = { w: s.wins, l: s.losses, conf: conf.abbreviation, lastTen: shown['Last Ten Games'] || null, home: shown.Home || null, road: shown.Road || null };
    }
    const names = {}, form = {};
    for (const [id, r] of Object.entries(record)) form[id] = { lastTen: r.lastTen, home: r.home, road: r.road };
    for (const c of stats.categories) if (c.names && c.names.length) names[c.name] = c.names;
    const teams = {}, rows = [];
    for (const t of stats.teams) {
      const side = { Own: {}, Opponent: {} };
      for (const c of t.categories) {
        const who = side[c.displayName.split(' ')[0]];
        if (who) names[c.name].forEach((n, i) => { who[c.name + '.' + n] = c.values[i]; });
      }
      const r = record[t.team.id];
      const box = [...BOX.map((k) => side.Own[k]), ...BOX.map((k) => side.Opponent[k])];
      if (!r || box.some((v) => !Number.isFinite(v))) throw new Error('Incomplete stats for ' + t.team.abbreviation);
      teams[t.team.id] = { name: t.team.displayName, short: t.team.name, abbr: t.team.abbreviation };
      rows.push([year, Number(t.team.id), t.team.abbreviation, r.conf, r.w, r.l, side.Own['general.gamesPlayed'], ...box]);
    }
    if (rows.length !== 30) throw new Error('Expected 30 teams, got ' + rows.length);
    return { taken: new Date().toISOString(), live: true, teams, fields: FIELDS, rows, players: roster, form };
  }

  // The season is named for the year it ends in, and tips off in October.
  async function current() {
    const now = new Date(), year = now.getFullYear() + (now.getMonth() >= 9 ? 1 : 0);
    let data = null;
    try { data = await season(year); } catch (e) { if (now.getMonth() < 9 || now.getMonth() > 10) throw e; }
    const early = !data || data.rows.some((r) => r[FIELDS.indexOf('gp')] < MIN_GAMES);
    return early ? season(year - 1) : data;
  }

  // American odds to the chance they imply: -150 means 150 to win 100 (60%), +130 means 100 to win 130 (43%).
  const implied = (s) => { const n = Number(String(s).replace('+', '')); return !Number.isFinite(n) || n === 0 ? null : n < 0 ? -n / (-n + 100) : 100 / (n + 100); };
  // The book's moneyline for both teams, with its built-in margin taken out so the two add up to 100%.
  function line(c) {
    const o = (c.odds || []).find((x) => x.moneyline), ml = o && o.moneyline;
    if (!ml || !ml.home || !ml.away) return null;
    const pick = (s) => (s.close && s.close.odds) || (s.open && s.open.odds), hm = pick(ml.home), am = pick(ml.away), h = implied(hm), a = implied(am);
    if (h === null || a === null) return null;
    return { book: (o.provider && (o.provider.displayName || o.provider.name)) || 'Sportsbook', home: h / (h + a), away: a / (h + a), homeLine: String(hm), awayLine: String(am) };
  }

  async function games() {
    const board = await getJson(SCORES);
    return board.events.map((ev) => {
      const c = ev.competitions[0], at = (w) => c.competitors.find((x) => x.homeAway === w);
      return {
        home: Number(at('home').team.id), away: Number(at('away').team.id),
        homePts: at('home').score, awayPts: at('away').score,
        neutral: Boolean(c.neutralSite), date: ev.date,
        state: c.status.type.state, detail: c.status.type.shortDetail, odds: line(c),
      };
    });
  }

  // Every finished regular-season game so far, as [home id, away id], for strength of schedule.
  async function results() {
    const now = new Date(), start = new Date(now.getFullYear() - (now.getMonth() >= 9 ? 0 : 1), 9, 1), months = [];
    for (const d = new Date(start); d <= now; d.setMonth(d.getMonth() + 1)) months.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
    const boards = await Promise.all(months.map((m) => getJson(`${SCORES}?dates=${m}&limit=500`, 15000)));
    const seen = new Set(), out = [];
    for (const b of boards) for (const ev of b.events) {
      const c = ev.competitions[0];
      if (ev.season.type !== 2 || c.status.type.state !== 'post' || seen.has(ev.id)) continue;
      seen.add(ev.id);
      const at = (w) => Number(c.competitors.find((x) => x.homeAway === w).team.id);
      out.push([at('home'), at('away')]);
    }
    return out;
  }

  window.WF_LIVE = { current, games, injuries, results };
})();
