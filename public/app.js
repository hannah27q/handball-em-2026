/* Handball-EM Frauen 2026 – persönliche App
   Liest data/tournament.json (erzeugt von scripts/update-data.mjs) und zeigt
   Heute, Spielplan, Tabellen, Turnierbaum, Statistiken und Teamseiten. */
{
const TZ = 'Europe/Berlin';
const GAME_MIN = 120; // so lange gilt ein Spiel nach Anpfiff als "läuft"
const PHASE_DE = { prelim: 'Vorrunde', main: 'Hauptrunde', semi: 'Halbfinale', p56: 'Spiel um Platz 5', p34: 'Spiel um Platz 3', final: 'Finale' };
const FAV_KEY = 'em26-fav';

let D = null;          // Turnierdaten
let byNo = new Map();  // Spiele nach Nummer
const scen = {};       // Szenario-Auswahl je Spielnummer: 'h' | 'd' | 'a'
const ui = { sched: 'all', schedTeam: '', showAllScorers: false };

// ---------- Hilfen ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, el = document) => el.querySelector(s);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const fav = () => store.get(FAV_KEY, 'Germany');
const de = (name) => D.teams[name]?.de || name;
const code = (name) => D.teams[name]?.code || '';
const isTeam = (name) => !!D.teams[name];
const fmt = (iso, opt) => new Intl.DateTimeFormat('de-DE', { timeZone: TZ, ...opt }).format(new Date(iso));
const dayKey = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const todayKey = () => dayKey(new Date().toISOString());
const mDay = (m) => (m.kickoff ? dayKey(m.kickoff) : m.date);
const timeOf = (m) => (m.kickoff ? fmt(m.kickoff, { hour: '2-digit', minute: '2-digit' }) : 'offen');
const dayTitle = (key) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(key + 'T12:00:00Z'));

function status(m) {
  const now = Date.now();
  const k = m.kickoff ? Date.parse(m.kickoff) : null;
  if (k && now >= k && now < k + GAME_MIN * 60000) return 'live';
  if (m.played) return 'ft';
  return 'open';
}

// ---------- Platzhalter (MR 1. I, W.M61 …) auflösen ----------
function groupDone(phase, id) {
  return D.matches.filter((m) => m.phase === phase && m.group === id).every((m) => m.played);
}
function resolve(name) {
  if (isTeam(name)) return { team: name };
  let m = name.match(/^MR (\d)\. (I{1,2})$/);
  if (m) {
    const g = D.groups.find((x) => x.phase === 'main' && x.id === m[2]);
    const row = g?.standings.find((r) => r.rank === Number(m[1]));
    const label = `${m[1]}. Hauptrunde ${m[2]}`;
    if (row && groupDone('main', m[2])) return { team: row.name };
    return { label, hint: row ? `derzeit ${de(row.name)}` : '' };
  }
  m = name.match(/^([WL])\.M(\d+)$/);
  if (m) {
    const g = byNo.get(Number(m[2]));
    const what = `${m[1] === 'W' ? 'Sieger' : 'Verlierer'} ${Number(m[2]) === 61 ? 'HF 1' : 'HF 2'}`;
    if (g && g.played && status(g) === 'ft') {
      const homeWon = g.homeScore > g.awayScore;
      const raw = (m[1] === 'W') === homeWon ? g.home : g.away;
      const r = resolve(raw);
      if (r.team) return r;
    }
    return { label: what };
  }
  return { label: name };
}

// ---------- Tabellenberechnung (für den Szenario-Rechner) ----------
// EHF: Bei Punktgleichheit entscheidet erst nach Abschluss aller Gruppenspiele der direkte Vergleich,
// vorher die Tordifferenz und die Zahl der erzielten Tore.
function tableFrom(teams, games, complete = true) {
  const row = (t) => ({ name: t, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 });
  const add = (map, g) => {
    const h = map.get(g.home), a = map.get(g.away);
    if (!h || !a) return;
    h.played++; a.played++;
    h.goalsFor += g.hs; h.goalsAgainst += g.as; a.goalsFor += g.as; a.goalsAgainst += g.hs;
    if (g.hs > g.as) { h.won++; a.lost++; h.points += 2; }
    else if (g.hs < g.as) { a.won++; h.lost++; a.points += 2; }
    else { h.drawn++; a.drawn++; h.points++; a.points++; }
  };
  const all = new Map(teams.map((t) => [t, row(t)]));
  games.forEach((g) => add(all, g));
  const rows = [...all.values()];
  rows.forEach((r) => (r.diff = r.goalsFor - r.goalsAgainst));
  // Punkte, dann direkter Vergleich (Punkte, Differenz, Tore), dann Gesamtdifferenz und -tore
  rows.sort((x, y) => y.points - x.points);
  const out = [];
  for (let i = 0; i < rows.length;) {
    let j = i;
    while (j < rows.length && rows[j].points === rows[i].points) j++;
    const tied = rows.slice(i, j);
    if (tied.length > 1 && !complete) tied.sort((x, y) => y.diff - x.diff || y.goalsFor - x.goalsFor);
    else if (tied.length > 1) {
      const names = tied.map((t) => t.name);
      const mini = new Map(names.map((t) => [t, row(t)]));
      games.filter((g) => names.includes(g.home) && names.includes(g.away)).forEach((g) => add(mini, g));
      tied.sort((x, y) => {
        const a = mini.get(x.name), b = mini.get(y.name);
        return b.points - a.points || (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst) || b.goalsFor - a.goalsFor || y.diff - x.diff || y.goalsFor - x.goalsFor;
      });
    }
    out.push(...tied);
    i = j;
  }
  out.forEach((r, i) => (r.rank = i + 1));
  return out;
}
function mainGroupGames(groupId, withScenario) {
  const g = D.groups.find((x) => x.phase === 'main' && x.id === groupId);
  const teams = g.standings.map((r) => r.name);
  const prelim = D.matches.filter((m) => m.phase === 'prelim' && m.played && teams.includes(m.home) && teams.includes(m.away));
  const main = D.matches.filter((m) => m.phase === 'main' && m.group === groupId);
  const games = [];
  for (const m of [...prelim, ...main]) {
    if (m.played && status(m) === 'ft') games.push({ home: m.home, away: m.away, hs: m.homeScore, as: m.awayScore });
    else if (withScenario && scen[m.no]) {
      const s = { h: [30, 27], d: [28, 28], a: [27, 30] }[scen[m.no]];
      games.push({ home: m.home, away: m.away, hs: s[0], as: s[1] });
    }
  }
  const open = main.filter((m) => !(m.played && status(m) === 'ft'));
  const complete = open.every((m) => withScenario && scen[m.no]);
  return { teams, games, open, complete };
}

// ---------- Bausteine ----------
function teamLine(raw, cls = '') {
  const r = resolve(raw);
  if (r.team) {
    const f = r.team === fav() ? ' fav' : '';
    return `<span class="team ${cls}"><span class="tc${f}">${esc(code(r.team))}</span><span class="nm">${esc(de(r.team))}</span></span>`;
  }
  return `<span class="team ${cls}"><span class="tc ph">?</span><span class="nm">${esc(r.label)}${r.hint ? ` <span class="small">(${esc(r.hint)})</span>` : ''}</span></span>`;
}
function matchCard(m, opt = {}) {
  const st = status(m);
  const has = m.homeScore !== null && m.homeScore !== undefined;
  const hw = has && m.homeScore > m.awayScore, aw = has && m.awayScore > m.homeScore;
  const done = st === 'ft';
  const isfav = [m.home, m.away].some((t) => resolve(t).team === fav());
  const phase = m.group ? `${PHASE_DE[m.phase]} ${m.group}` : PHASE_DE[m.phase];
  const badge = st === 'live' ? '<span class="badge live">läuft</span>' : done ? '<span class="badge ft">Endstand</span>' : '';
  const sub = opt.showDate ? fmt(m.kickoff || m.date, { weekday: 'short', day: 'numeric', month: 'numeric' }) : '';
  return `<button class="match${isfav ? ' isfav' : ''}" data-no="${m.no}" type="button">
    <span class="when">${esc(timeOf(m))}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
    <span class="teams">${teamLine(m.home, done && aw ? 'lose' : '')}${teamLine(m.away, done && hw ? 'lose' : '')}</span>
    <span class="score">${has ? `<span class="${done && aw ? 'lose' : ''}">${m.homeScore}</span><span class="${done && hw ? 'lose' : ''}">${m.awayScore}</span>` : ''}</span>
    <span class="meta">${badge} ${esc(phase)}${m.city ? ` · ${esc(m.city)}` : ''}${m.halftime && done ? ` · Halbzeit ${m.halftime[0]}:${m.halftime[1]}` : ''}</span>
  </button>`;
}
const list = (ms, opt) => (ms.length ? `<div class="matches">${ms.map((m) => matchCard(m, opt)).join('')}</div>` : '<p class="empty">Keine Spiele.</p>');

function nextFavMatch() {
  const now = Date.now();
  return D.matches.find((m) => m.kickoff && Date.parse(m.kickoff) + GAME_MIN * 60000 > now && [m.home, m.away].some((t) => resolve(t).team === fav()));
}
function countdownHtml() {
  const m = nextFavMatch();
  if (!m) return '';
  const diff = Date.parse(m.kickoff) - Date.now();
  const opp = resolve(m.home).team === fav() ? m.away : m.home;
  const r = resolve(opp);
  const oppName = r.team ? de(r.team) : r.label;
  let big;
  if (diff <= 0) big = 'läuft gerade';
  else {
    const d = Math.floor(diff / 864e5), h = Math.floor((diff % 864e5) / 36e5), min = Math.floor((diff % 36e5) / 6e4);
    big = d > 0 ? `${d} Tag${d > 1 ? 'e' : ''} ${h} Std` : h > 0 ? `${h} Std ${min} Min` : `${min} Min`;
  }
  return `<div class="countdown"><span>${esc(de(fav()))} gegen ${esc(oppName)}</span><b>${esc(big)}</b><span>${esc(fmt(m.kickoff, { weekday: 'long', hour: '2-digit', minute: '2-digit' }))} Uhr</span></div>`;
}
function favSelect() {
  const names = Object.keys(D.teams).sort((a, b) => de(a).localeCompare(de(b), 'de'));
  return `<label class="favpick">Mein Team
    <select id="favsel">${names.map((n) => `<option value="${esc(n)}"${n === fav() ? ' selected' : ''}>${esc(de(n))}</option>`).join('')}</select></label>`;
}

// ---------- Seiten ----------
function pageHeute() {
  const t = todayKey();
  const days = [...new Set(D.matches.map(mDay))].sort();
  const today = D.matches.filter((m) => mDay(m) === t);
  const nextDay = days.find((d) => d > t);
  const prevDay = [...days].reverse().find((d) => d < t);
  const favM = [...today].sort((a, b) => ([a.home, a.away].some((x) => resolve(x).team === fav()) ? -1 : 0) - ([b.home, b.away].some((x) => resolve(x).team === fav()) ? -1 : 0));
  const phaseNames = [...new Set(today.map((m) => PHASE_DE[m.phase]))].join(', ');
  const news = D.news.slice(0, 8);

  return `
  <div class="hero">
    <div>
      <h1>${today.length ? `Heute, ${esc(dayTitle(t))}` : 'Heute spielfrei'}</h1>
      <p class="sub">${today.length ? `${esc(phaseNames)} · ${today.length} Spiel${today.length > 1 ? 'e' : ''}` : nextDay ? `Weiter geht es am ${esc(dayTitle(nextDay))}.` : 'Das Turnier ist beendet.'}</p>
    </div>
    ${countdownHtml()}
  </div>
  ${favSelect()}
  <div class="grid2">
    <section>
      ${today.length ? list(favM) : ''}
      ${!today.length && nextDay ? `<h2>${esc(dayTitle(nextDay))}</h2>${list(D.matches.filter((m) => mDay(m) === nextDay))}` : ''}
      ${today.length && nextDay ? `<h2>${nextDay === dayKey(new Date(Date.parse(t + 'T12:00:00Z') + 864e5).toISOString()) ? 'Morgen' : 'Nächster Spieltag'}: ${esc(dayTitle(nextDay))}</h2>${list(D.matches.filter((m) => mDay(m) === nextDay))}` : ''}
      ${prevDay ? `<h2>Zuletzt: ${esc(dayTitle(prevDay))}</h2>${list(D.matches.filter((m) => mDay(m) === prevDay))}` : ''}
    </section>
    <section>
      <h2>News</h2>
      <div class="news">${news.map((n) => `<a href="${esc(n.link)}" target="_blank" rel="noopener"><time>${esc(fmt(n.date, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</time><b>${esc(n.title)}</b><p>${esc(n.description)}</p></a>`).join('') || '<p class="empty">Keine News geladen.</p>'}</div>
      <p class="small">News auf Englisch von eurohandball.com</p>
    </section>
  </div>`;
}

function pageSpielplan() {
  const f = ui.sched;
  let ms = D.matches;
  if (f === 'fav') ms = ms.filter((m) => [m.home, m.away].some((t) => resolve(t).team === fav()));
  if (f === 'prelim' || f === 'main') ms = ms.filter((m) => m.phase === f);
  if (f === 'final') ms = ms.filter((m) => !['prelim', 'main'].includes(m.phase));
  if (ui.schedTeam) ms = ms.filter((m) => [m.home, m.away].some((t) => resolve(t).team === ui.schedTeam));
  const t = todayKey();
  const days = [...new Set(ms.map(mDay))].sort();
  const chips = [['all', 'Alle'], ['fav', de(fav())], ['prelim', 'Vorrunde'], ['main', 'Hauptrunde'], ['final', 'Finalrunde']];
  const names = Object.keys(D.teams).sort((a, b) => de(a).localeCompare(de(b), 'de'));
  return `<h1>Spielplan</h1>
  <p class="sub">${D.matches.filter((m) => m.played).length} von ${D.matches.length} Spielen gespielt · Zeiten in deutscher Zeit</p>
  <div class="filters">
    ${chips.map(([k, l]) => `<button class="chip" data-sched="${k}" aria-pressed="${f === k}">${esc(l)}</button>`).join('')}
    <select id="schedteam" aria-label="Team filtern"><option value="">Alle Teams</option>${names.map((n) => `<option value="${esc(n)}"${n === ui.schedTeam ? ' selected' : ''}>${esc(de(n))}</option>`).join('')}</select>
  </div>
  ${days.map((d) => {
    const dm = ms.filter((m) => mDay(m) === d);
    const ph = [...new Set(dm.map((m) => PHASE_DE[m.phase]))].join(', ');
    return `<h2 class="day${d === t ? ' today' : ''}" id="d-${d}">${esc(dayTitle(d))} <small>${esc(ph)}</small></h2>${list(dm)}`;
  }).join('') || '<p class="empty">Keine Spiele für diese Auswahl.</p>'}`;
}

function standingsTable(rows, phase, { marks = true } = {}) {
  const cls = (r) => {
    const f = r.name === fav() ? ' isfav' : '';
    if (!marks) return f;
    if (phase === 'prelim') return (r.rank <= 2 ? 'q' : '') + f;
    return (r.rank <= 2 ? 'q' : r.rank === 3 ? 'q5' : '') + f;
  };
  return `<table class="st"><thead><tr><th>#</th><th>Team</th><th>Sp</th><th class="hide-s">S</th><th class="hide-s">U</th><th class="hide-s">N</th><th>Tore</th><th>Diff</th><th>Pkt</th></tr></thead><tbody>
  ${rows.map((r) => `<tr class="${cls(r)}"><td>${r.rank}</td><td><span class="tn"><span class="tc${r.name === fav() ? ' fav' : ''}">${esc(code(r.name))}</span><a href="#team-${esc(code(r.name).toLowerCase())}">${esc(de(r.name))}</a></span></td><td>${r.played}</td><td class="hide-s">${r.won}</td><td class="hide-s">${r.drawn}</td><td class="hide-s">${r.lost}</td><td>${r.goalsFor}:${r.goalsAgainst}</td><td>${r.diff > 0 ? '+' : ''}${r.diff}</td><td class="pts">${r.points}</td></tr>`).join('')}
  </tbody></table>`;
}

function scenarioBlock(gid) {
  const { teams, games, open, complete } = mainGroupGames(gid, true);
  if (!open.length) return '';
  const proj = tableFrom(teams, games, complete);
  const any = open.some((m) => scen[m.no]);
  return `<details class="scen" data-g="${gid}"${any ? ' open' : ''}>
    <summary>Was muss passieren? Szenario-Rechner</summary>
    <p class="small">Tippe für jedes offene Spiel auf 1 (Heimsieg), X (Unentschieden) oder 2 (Auswärtssieg). Die Tabelle unten rechnet sofort mit. Für Siege nimmt der Rechner 3 Tore Unterschied an. Bei Punktgleichheit entscheidet nach dem letzten Spieltag der direkte Vergleich, vorher die Tordifferenz. Knappe Konstellationen können also anders ausgehen.</p>
    ${open.map((m) => `<div class="srow"><span class="r">${esc(de(m.home))}</span><span class="opts">${['h', 'd', 'a'].map((k) => `<button type="button" data-scen="${m.no}" data-v="${k}" aria-pressed="${scen[m.no] === k}">${{ h: '1', d: 'X', a: '2' }[k]}</button>`).join('')}</span><span>${esc(de(m.away))}</span></div>`).join('')}
    <h3 style="margin-top:14px">Hochgerechnete Tabelle${any ? '' : ' (nur gespielte Partien)'}</h3>
    ${standingsTable(proj, 'main')}
    ${any ? `<button class="more" type="button" data-scenreset="${gid}">Auswahl zurücksetzen</button>` : ''}
  </details>`;
}

function pageTabellen() {
  const main = D.groups.filter((g) => g.phase === 'main');
  const prelim = D.groups.filter((g) => g.phase === 'prelim');
  return `<h1>Tabellen</h1>
  <p class="sub">Sieg 2 Punkte, Unentschieden 1 Punkt. Ergebnisse aus der Vorrunde gegen Teams derselben Hauptrundengruppe werden mitgenommen.</p>
  <h2>Hauptrunde</h2>
  <div class="tables">${main.map((g) => `<div class="card pad"><h3>Gruppe ${esc(g.id)}</h3>${standingsTable(g.standings, 'main')}${scenarioBlock(g.id)}</div>`).join('')}</div>
  <div class="legend"><span><i style="background:var(--semi)"></i>Halbfinale</span><span><i style="background:#f3f0e6"></i>Spiel um Platz 5</span></div>
  <h2>Vorrunde</h2>
  <div class="tables">${prelim.map((g) => `<div class="card pad"><h3>Gruppe ${esc(g.id)}</h3>${standingsTable(g.standings, 'prelim')}</div>`).join('')}</div>
  <div class="legend"><span><i style="background:var(--semi)"></i>Weiter in die Hauptrunde</span></div>`;
}

function koNode(no, title, final) {
  const m = byNo.get(no);
  if (!m) return '';
  const done = m.played && status(m) === 'ft';
  const line = (raw, score, lost) => {
    const r = resolve(raw);
    return `<div class="line${lost ? ' out' : ''}">${r.team ? `<span class="tc${r.team === fav() ? ' fav' : ''}">${esc(code(r.team))}</span>${esc(de(r.team))}` : `<span class="tc ph">?</span><i class="tbd">${esc(r.label)}${r.hint ? `<br><span class="small">${esc(r.hint)}</span>` : ''}</i>`}${score !== null && score !== undefined ? `<span class="pt">${score}</span>` : ''}</div>`;
  };
  return `<button class="node${final ? ' final' : ''}" data-no="${no}" type="button" style="text-align:left;border:0;cursor:pointer;width:100%">
    <div class="gt"><span>${esc(title)}</span><span class="small">${esc(m.kickoff ? fmt(m.kickoff, { day: 'numeric', month: 'numeric' }) + ' · ' + timeOf(m) : fmt(m.date + 'T12:00:00Z', { day: 'numeric', month: 'numeric' }) + ' · Zeit folgt')}</span></div>
    ${line(m.home, m.homeScore, done && m.homeScore < m.awayScore)}${line(m.away, m.awayScore, done && m.awayScore < m.homeScore)}
  </button>`;
}
function groupNode(g, cut, cut5) {
  return `<div class="node"><div class="gt"><span>${g.phase === 'main' ? 'Hauptrunde' : 'Gruppe'} ${esc(g.id)}</span></div>
    ${g.standings.map((r) => `<div class="line${r.rank > (cut5 || cut) ? ' out' : ''}"><span class="tc${r.name === fav() ? ' fav' : ''}">${esc(code(r.name))}</span>${esc(de(r.name))}<span class="pt">${r.points}</span></div>`).join('')}</div>`;
}
function pageBaum() {
  const prelim = D.groups.filter((g) => g.phase === 'prelim');
  const main = D.groups.filter((g) => g.phase === 'main');
  return `<h1>Turnierbaum</h1>
  <p class="sub">Die besten zwei jeder Vorrundengruppe ziehen in die Hauptrunde ein. Die besten zwei jeder Hauptrundengruppe spielen im Halbfinale, die Dritten um Platz 5. Ausgegraute Teams sind ausgeschieden bzw. außerhalb der Weiterkommens-Plätze.</p>
  <div class="bracket">
    <div class="col prelim"><h3>Vorrunde</h3>${prelim.map((g) => groupNode(g, 2)).join('')}</div>
    <div class="col"><h3>Hauptrunde</h3>${main.map((g) => groupNode(g, 2, 3)).join('')}</div>
    <div class="col"><h3>Halbfinale · Platz 5</h3>${koNode(61, 'Halbfinale 1')}${koNode(62, 'Halbfinale 2')}${koNode(63, 'Spiel um Platz 5')}</div>
    <div class="col"><h3>Finale · Platz 3</h3>${koNode(65, 'Finale', true)}${koNode(64, 'Spiel um Platz 3')}</div>
  </div>`;
}

// ---------- Statistiken ----------
function teamStats() {
  const s = {};
  const get = (t) => (s[t] ??= { name: t, games: 0, gf: 0, ga: 0, sevenA: 0, sevenG: 0, twoMin: 0 });
  for (const m of D.matches.filter((x) => x.played)) {
    const h = get(m.home), a = get(m.away);
    h.games++; a.games++;
    h.gf += m.homeScore; h.ga += m.awayScore; a.gf += m.awayScore; a.ga += m.homeScore;
    if (m.sevenM) { h.sevenA += m.sevenM.home.attempts || 0; h.sevenG += m.sevenM.home.goals || 0; a.sevenA += m.sevenM.away.attempts || 0; a.sevenG += m.sevenM.away.goals || 0; }
    if (m.players) { h.twoMin += m.players.home.reduce((x, p) => x + p.twoMin, 0); a.twoMin += m.players.away.reduce((x, p) => x + p.twoMin, 0); }
  }
  return Object.values(s);
}
function playerStats() {
  const p = {};
  const singles = [];
  for (const m of D.matches.filter((x) => x.played && x.players)) {
    for (const side of ['home', 'away']) {
      const team = m[side];
      for (const pl of m.players[side]) {
        const k = pl.id || team + pl.name;
        const e = (p[k] ??= { name: pl.name, team, goals: 0, twoMin: 0, games: 0 });
        e.goals += pl.goals; e.twoMin += pl.twoMin; e.games++;
        if (pl.goals) singles.push({ name: pl.name, team, goals: pl.goals, m });
      }
    }
  }
  return { players: Object.values(p), singles };
}
function rankList(items, { value, label, team, max, bar = true }) {
  const top = Math.max(...items.map((i) => Number(value(i)) || 0), 1);
  let n = 0, prev = null;
  return `<ol class="rank">${items.map((it, i) => {
    const v = value(it);
    if (v !== prev) n = i + 1;
    prev = v;
    const t = team(it);
    return `<li class="${t === fav() ? 'isfav' : ''}"><span class="n">${n}.</span><span class="who"><span class="tc${t === fav() ? ' fav' : ''}">${esc(code(t))}</span><span>${label(it)}</span></span><span class="v">${esc(typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(1).replace('.', ',') : v)}</span>${bar ? `<span class="bar"><i style="width:${Math.max(2, (Number(max ? max(it) : v) / top) * 100)}%"></i></span>` : ''}</li>`;
  }).join('')}</ol>`;
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function pageStatistiken() {
  const played = D.matches.filter((m) => m.played);
  const goals = played.reduce((s, m) => s + m.homeScore + m.awayScore, 0);
  const spect = played.reduce((s, m) => s + (m.spectators || 0), 0);
  const ts = teamStats();
  const { players, singles } = playerStats();
  const sevenA = ts.reduce((s, t) => s + t.sevenA, 0), sevenG = ts.reduce((s, t) => s + t.sevenG, 0);
  const scorers = ui.showAllScorers ? D.scorers : D.scorers.slice(0, 10);
  const matchLabel = (m) => `${esc(de(m.home))} – ${esc(de(m.away))} <span class="small">${m.homeScore}:${m.awayScore}</span>`;
  const nf = new Intl.NumberFormat('de-DE');

  return `<h1>Statistiken</h1>
  <p class="sub">Nach ${played.length} Spielen. Spielerinnen-Werte aus den EHF-Spielberichten.</p>
  <div class="kpis">
    <div class="kpi"><b>${nf.format(goals)}</b><span>Tore insgesamt</span></div>
    <div class="kpi"><b>${(goals / Math.max(1, played.length)).toFixed(1).replace('.', ',')}</b><span>Tore pro Spiel</span></div>
    <div class="kpi"><b>${pct(sevenG, sevenA)} %</b><span>7m verwandelt (${sevenG} von ${sevenA})</span></div>
    <div class="kpi"><b>${nf.format(spect)}</b><span>Zuschauer insgesamt</span></div>
  </div>
  <div class="statgrid">
    <section class="card pad"><h3>Torschützinnen</h3>
      ${rankList(scorers, { value: (s) => s.goals, label: (s) => `${esc(s.firstName.split(' ')[0])} <b>${esc(s.lastName)}</b>`, team: (s) => s.team })}
      <button class="more" type="button" id="allscorers">${ui.showAllScorers ? 'Weniger zeigen' : `Alle ${D.scorers.length} zeigen`}</button>
    </section>
    <section class="card pad"><h3>Meiste Tore in einem Spiel</h3>
      ${rankList(singles.sort((a, b) => b.goals - a.goals).slice(0, 10), { value: (s) => s.goals, label: (s) => `<b>${esc(s.name)}</b> <span class="small">gg. ${esc(de(s.team === s.m.home ? s.m.away : s.m.home))}</span>`, team: (s) => s.team })}
    </section>
    <section class="card pad"><h3>7m: verwandelt pro Team</h3>
      ${rankList(ts.filter((t) => t.sevenA).sort((a, b) => b.sevenG - a.sevenG || pct(b.sevenG, b.sevenA) - pct(a.sevenG, a.sevenA)), { value: (t) => t.sevenG, label: (t) => `${esc(de(t.name))} <span class="small">${t.sevenG}/${t.sevenA} · ${pct(t.sevenG, t.sevenA)} %</span>`, team: (t) => t.name })}
    </section>
    <section class="card pad"><h3>Bester Angriff (Tore pro Spiel)</h3>
      ${rankList(ts.map((t) => ({ ...t, v: t.gf / t.games })).sort((a, b) => b.v - a.v).slice(0, 12), { value: (t) => t.v, label: (t) => esc(de(t.name)), team: (t) => t.name })}
    </section>
    <section class="card pad"><h3>Beste Abwehr (Gegentore pro Spiel)</h3>
      ${rankList(ts.map((t) => ({ ...t, v: t.ga / t.games })).sort((a, b) => a.v - b.v).slice(0, 12), { value: (t) => t.v, label: (t) => esc(de(t.name)), team: (t) => t.name, bar: false })}
    </section>
    <section class="card pad"><h3>Zeitstrafen pro Team</h3>
      ${rankList(ts.sort((a, b) => b.twoMin - a.twoMin).slice(0, 12), { value: (t) => t.twoMin, label: (t) => `${esc(de(t.name))} <span class="small">in ${t.games} Spielen</span>`, team: (t) => t.name })}
    </section>
    <section class="card pad"><h3>Meiste Zeitstrafen (Spielerinnen)</h3>
      ${rankList(players.filter((p) => p.twoMin).sort((a, b) => b.twoMin - a.twoMin).slice(0, 10), { value: (p) => p.twoMin, label: (p) => `<b>${esc(p.name)}</b>`, team: (p) => p.team })}
    </section>
    <section class="card pad"><h3>Höchste Siege</h3>
      ${rankList([...played].sort((a, b) => Math.abs(b.homeScore - b.awayScore) - Math.abs(a.homeScore - a.awayScore)).slice(0, 8), { value: (m) => `+${Math.abs(m.homeScore - m.awayScore)}`, label: matchLabel, team: (m) => (m.homeScore > m.awayScore ? m.home : m.away), bar: false })}
    </section>
    <section class="card pad"><h3>Torreichste Spiele</h3>
      ${rankList([...played].sort((a, b) => b.homeScore + b.awayScore - (a.homeScore + a.awayScore)).slice(0, 8), { value: (m) => m.homeScore + m.awayScore, label: matchLabel, team: (m) => m.home, bar: false })}
    </section>
    <section class="card pad"><h3>Meiste Zuschauer</h3>
      ${rankList([...played].filter((m) => m.spectators).sort((a, b) => b.spectators - a.spectators).slice(0, 8), { value: (m) => nf.format(m.spectators), max: (m) => m.spectators, label: (m) => `${matchLabel(m)} <span class="small">${esc(m.city || '')}</span>`, team: (m) => m.home })}
    </section>
  </div>`;
}

// ---------- Teamseite ----------
function pageTeam(c) {
  const name = Object.keys(D.teams).find((n) => code(n).toLowerCase() === c);
  if (!name) return '<p class="empty">Team nicht gefunden.</p>';
  const ms = D.matches.filter((m) => [m.home, m.away].some((t) => resolve(t).team === name));
  const groups = D.groups.filter((g) => g.standings.some((r) => r.name === name));
  const t = teamStats().find((x) => x.name === name);
  const pl = playerStats().players.filter((p) => p.team === name).sort((a, b) => b.goals - a.goals);
  const isFav = name === fav();
  return `<div class="teamhead"><span class="tc${isFav ? ' fav' : ''}">${esc(code(name))}</span><h1>${esc(de(name))}</h1></div>
  <button class="favbtn" type="button" id="favbtn" data-team="${esc(name)}" aria-pressed="${isFav}">${isFav ? '★ Mein Team' : '☆ Als mein Team wählen'}</button>
  ${t ? `<div class="kpis" style="margin-top:16px">
    <div class="kpi"><b>${t.games}</b><span>Spiele</span></div>
    <div class="kpi"><b>${t.gf}:${t.ga}</b><span>Tore</span></div>
    <div class="kpi"><b>${t.sevenG}/${t.sevenA}</b><span>7m verwandelt</span></div>
    <div class="kpi"><b>${t.twoMin}</b><span>Zeitstrafen</span></div></div>` : ''}
  <div class="grid2">
    <section><h2>Spiele</h2>${list(ms, { showDate: true })}</section>
    <section>
      ${groups.map((g) => `<h2>${g.phase === 'main' ? 'Hauptrunde' : 'Vorrunde'} ${esc(g.id)}</h2><div class="card pad">${standingsTable(g.standings, g.phase)}</div>`).join('')}
      <h2>Torschützinnen</h2>
      <div class="card pad">${pl.length ? `<ol class="rank">${pl.map((p, i) => `<li><span class="n">${i + 1}.</span><span class="who"><span><b>${esc(p.name)}</b> <span class="small">${p.games} Sp.${p.twoMin ? ` · ${p.twoMin}× 2 Min` : ''}</span></span></span><span class="v">${p.goals}</span></li>`).join('')}</ol>` : '<p class="empty">Noch keine Daten.</p>'}</div>
    </section>
  </div>`;
}

// ---------- Spiel-Details ----------
function openMatch(no) {
  const m = byNo.get(no);
  if (!m) return;
  const h = resolve(m.home), a = resolve(m.away);
  const nm = (r) => (r.team ? de(r.team) : r.label);
  const has = m.homeScore !== null && m.homeScore !== undefined;
  const roster = (side, team) => {
    const ps = (m.players?.[side] || []).slice().sort((x, y) => y.goals - x.goals || (x.number ?? 99) - (y.number ?? 99));
    if (!ps.length) return '';
    return `<div><h3>${esc(de(team))}</h3><ul class="roster">${ps.map((p) => `<li><span class="no">${p.number ?? ''}</span><span>${esc(p.name)}${p.twoMin ? ` <span class="two">${'2′ '.repeat(p.twoMin).trim()}</span>` : ''}</span><span class="g">${p.goals || '–'}</span></li>`).join('')}</ul></div>`;
  };
  const seven = (s) => (s ? `${s.goals}/${s.attempts}` : '–');
  const dlg = $('#dlg') || document.body.appendChild(Object.assign(document.createElement('dialog'), { id: 'dlg' }));
  dlg.innerHTML = `<div class="dlg-head">
    <button class="x" type="button" aria-label="Schließen" data-close>×</button>
    <div class="small" style="color:#c9d6ea">${esc(m.group ? `${PHASE_DE[m.phase]} ${m.group}` : PHASE_DE[m.phase])} · ${esc(m.kickoff ? fmt(m.kickoff, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' Uhr' : fmt(m.date + 'T12:00:00Z', { weekday: 'long', day: 'numeric', month: 'long' }) + ', Zeit folgt')}</div>
    <div class="board">
      <div class="side"><span class="tc${h.team === fav() ? ' fav' : ''}">${esc(h.team ? code(h.team) : '?')}</span>${esc(nm(h))}</div>
      <div><div class="big">${has ? `${m.homeScore}:${m.awayScore}` : '–:–'}</div>${m.halftime ? `<div class="ht">Halbzeit ${m.halftime[0]}:${m.halftime[1]}</div>` : ''}${status(m) === 'live' ? '<div class="ht"><span class="badge live">läuft</span></div>' : ''}</div>
      <div class="side"><span class="tc${a.team === fav() ? ' fav' : ''}">${esc(a.team ? code(a.team) : '?')}</span>${esc(nm(a))}</div>
    </div></div>
  <div class="dlg-body">
    <div class="facts">
      <div><span>Halle</span>${esc(m.venue || '–')}${m.city ? `, ${esc(m.city)}` : ''}</div>
      ${m.spectators ? `<div><span>Zuschauer</span>${new Intl.NumberFormat('de-DE').format(m.spectators)}</div>` : ''}
      ${m.sevenM ? `<div><span>7m (Tore/Würfe)</span>${seven(m.sevenM.home)} : ${seven(m.sevenM.away)}</div>` : ''}
      ${m.timeouts && (m.timeouts.home.length || m.timeouts.away.length) ? `<div><span>Auszeiten</span>${m.timeouts.home.length} : ${m.timeouts.away.length}</div>` : ''}
      ${m.kickoff && m.localTime && timeOf(m) !== m.localTime ? `<div><span>Ortszeit</span>${esc(m.localTime)} Uhr</div>` : ''}
    </div>
    ${m.players ? `<div class="rosters">${roster('home', m.home)}${roster('away', m.away)}</div>` : '<p class="small">Spielerinnen-Daten gibt es nach dem Spiel.</p>'}
    <p class="small" style="margin-top:14px"><a href="${esc(m.url)}" target="_blank" rel="noopener">Spiel bei der EHF ansehen</a></p>
  </div>`;
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
}

// ---------- Routing & Ereignisse ----------
const ROUTES = { heute: pageHeute, spielplan: pageSpielplan, tabellen: pageTabellen, baum: pageBaum, statistiken: pageStatistiken };
function route() {
  const h = (location.hash || '#heute').slice(1);
  return ROUTES[h] ? h : h.startsWith('team-') ? h : 'heute';
}
function render({ keepScroll = false } = {}) {
  if (!D) return;
  const r = route();
  const y = window.scrollY;
  $('#view').innerHTML = r.startsWith('team-') ? pageTeam(r.slice(5)) : ROUTES[r]();
  document.querySelectorAll('.tabs a').forEach((a) => (a.dataset.r === r ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (keepScroll) window.scrollTo(0, y);
  else if (r === 'spielplan') {
    const el = document.getElementById('d-' + todayKey()) || [...document.querySelectorAll('.day')].find((d) => d.id.slice(2) > todayKey());
    if (el && ui.sched === 'all' && !ui.schedTeam) el.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
  } else window.scrollTo(0, 0);
  const upd = new Date(D.updatedAt);
  $('#updated').textContent = `Stand ${fmt(upd.toISOString(), { hour: '2-digit', minute: '2-digit' })}`;
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-no],[data-sched],[data-scen],[data-scenreset],[data-close],#allscorers,#favbtn');
  if (!t) return;
  if (t.matches('[data-close]')) return t.closest('dialog').close();
  if (t.dataset.no) return openMatch(Number(t.dataset.no));
  if (t.dataset.sched) { ui.sched = t.dataset.sched; return render({ keepScroll: true }); }
  if (t.dataset.scen) {
    const no = Number(t.dataset.scen);
    scen[no] = scen[no] === t.dataset.v ? undefined : t.dataset.v;
    return render({ keepScroll: true });
  }
  if (t.dataset.scenreset) {
    mainGroupGames(t.dataset.scenreset, false).open.forEach((m) => delete scen[m.no]);
    return render({ keepScroll: true });
  }
  if (t.id === 'allscorers') { ui.showAllScorers = !ui.showAllScorers; return render({ keepScroll: true }); }
  if (t.id === 'favbtn') { store.set(FAV_KEY, t.dataset.team); return render({ keepScroll: true }); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'favsel') { store.set(FAV_KEY, e.target.value); render({ keepScroll: true }); }
  if (e.target.id === 'schedteam') { ui.schedTeam = e.target.value; render({ keepScroll: true }); }
});
document.addEventListener('click', (e) => { if (e.target.tagName === 'DIALOG') e.target.close(); });
window.addEventListener('hashchange', () => render());

async function load() {
  const res = await fetch('data/tournament.json?t=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  D = await res.json();
  byNo = new Map(D.matches.map((m) => [m.no, m]));
}
async function refresh(manual) {
  const btn = $('#refresh');
  btn.classList.add('spin');
  try {
    // Nur der lokale Server (npm start) kann Daten neu von der EHF holen; online lädt der Knopf die neueste Datei
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    if (manual && local) { try { await fetch('api/update', { method: 'POST' }); } catch {} }
    await load();
    render({ keepScroll: true });
  } catch (err) {
    $('#updated').textContent = 'Fehler beim Laden';
  } finally {
    btn.classList.remove('spin');
  }
}
$('#refresh').addEventListener('click', () => refresh(true));

load().then(() => render()).catch((err) => {
  $('#view').innerHTML = `<p class="empty">Die Daten konnten nicht geladen werden (${esc(err.message)}). Starte die App mit <code>npm start</code> oder führe <code>npm run update</code> aus.</p>`;
});
setInterval(() => { if (!document.hidden && !$('dialog[open]')) refresh(false); }, 2 * 60_000);

// für eigene Prüfungen in der Browser-Konsole
window.EM = { tableFrom, mainGroupGames, data: () => D };
}
