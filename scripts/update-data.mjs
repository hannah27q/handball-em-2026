// Lädt Spielplan, Ergebnisse, Tabellen, Statistiken und News zur Handball-EM der Frauen 2026
// von den öffentlichen EHF-Seiten und schreibt sie nach public/data/tournament.json.
//
// Aufruf: npm run update
//
// Quellen:
//   https://history.eurohandball.com/ech/women/2026/          (Gruppen, Tabellen, Spielplan)
//   https://history.eurohandball.com/ech/women/2026/match/...  (Spieldetails)
//   https://history.eurohandball.com/ech/women/2026/scorers   (Torschützenliste)
//   https://old.eurohandball.com/2026/news/rss                (News)

import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { TEAM_DE, COUNTRY_UTC_OFFSET } from './teams.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://history.eurohandball.com';
const COMP = '/ech/women/2026';
const RSS = 'https://old.eurohandball.com/2026/news/rss';
const OUT = join(ROOT, 'public', 'data', 'tournament.json');
const CACHE = join(ROOT, '.cache');
const UA = 'Mozilla/5.0 (compatible; handball-em-2026 personal app)';

const PHASES = {
  'Preliminary Round': 'prelim',
  'Main Round': 'main',
  'Semi-finals': 'semi',
  'Placement Match 5/6': 'p56',
  'Placement Match 3/4': 'p34',
  'Final': 'final',
};

const log = (...a) => console.log(...a);
const clean = (s) => (s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const num = (s) => {
  const n = parseInt(clean(s), 10);
  return Number.isFinite(n) ? n : null;
};

async function fetchText(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

// ---------- Übersichtsseite: Phasen, Gruppen, Tabellen, Spiele ----------

function parseOverview(html) {
  const $ = cheerio.load(html);
  const groups = [];
  const matches = [];
  let phase = null;
  let group = null;

  // Elemente in Dokumentreihenfolge: Phasen-Überschrift, Gruppen-Überschrift, Tabellen-/Spielblock
  $('div.phaseLine, table.bar.bt span[style*="float:left"], div.rd.grp').each((_, el) => {
    const $el = $(el);
    if ($el.is('div.phaseLine')) {
      phase = PHASES[clean($el.text()).replace(/―/g, '').trim()] ?? null;
      group = null;
      return;
    }
    if ($el.is('span')) {
      const m = clean($el.text()).match(/^GROUP (\w+)$/);
      group = m ? m[1] : null;
      return;
    }
    if (!phase) return;

    const cls = $el.attr('class') || '';
    if (/\bg0\b/.test(cls) && group) {
      // Tabelle. Die Spalten stehen im HTML in umgekehrter Reihenfolge (float:right).
      const rows = [];
      $el.children('a').each((_, a) => {
        const z = $(a).children('span.Z');
        const s = (sel) => z.children(sel);
        const C = s('span.C').map((_, x) => num($(x).text())).get();
        rows.push({
          rank: num(s('span.A').text()),
          code: clean(s('span.B').first().find('img').attr('alt')),
          name: clean(s('span.B').eq(1).text()),
          points: num(s('span.G').eq(0).text()),
          diff: num(s('span.G').eq(1).text()),
          goalsFor: num(s('span.D').text()),
          goalsAgainst: num(s('span.F').text()),
          lost: C[0],
          drawn: C[1],
          won: C[2],
          played: C[3],
        });
      });
      groups.push({ id: group, phase, standings: rows });
      return;
    }

    // Spielblöcke (Gruppenspiele: f_10, K.-o.-Spiele: m1 m2 …)
    $el.children('a').each((_, a) => {
      const href = $(a).attr('href') || '';
      const no = num(href.split('/')[6]);
      if (!no) return;
      const z = $(a).children('span.Z').first();
      let home, away, date, time;
      if (phase === 'prelim' || phase === 'main') {
        [date, time] = clean(z.children('span.A').text()).split(' ');
        home = clean(z.children('span.B').text());
        away = clean(z.children('span.D').text());
      } else {
        const a2 = z.children('span.A').html() || '';
        [date, time] = a2.split(/<br\s*\/?>/i).map((x) => clean(cheerio.load(x).text()));
        const teams = (z.children('span.C').last().html() || '').split(/<br\s*\/?>/i);
        home = clean(cheerio.load(teams[0] || '').text());
        away = clean(cheerio.load(teams[1] || '').text());
      }
      matches.push({ no, href, phase, group: phase === 'prelim' || phase === 'main' ? group : null, date, time: time || null, home, away });
    });
  });

  return { groups, matches };
}

// ---------- Spieldetails ----------

function parsePlayers($, side) {
  const players = [];
  $(`div.${side} tr[onclick]`).each((_, tr) => {
    const $tr = $(tr);
    const id = ($tr.attr('onclick').match(/o=(\d+)/) || [])[1] || null;
    const name = clean($tr.find('td b').filter((_, b) => !$(b).closest('td').hasClass('f_14')).first().text());
    const goalsTxt = clean($tr.find('td.f_14 b').text());
    const imgs = $tr.find('img').map((_, i) => $(i).attr('src') || '').get();
    players.push({
      id,
      number: num($tr.find('span[class^="number"]').text()),
      name,
      goals: goalsTxt === '-' || goalsTxt === '' ? 0 : num(goalsTxt) ?? 0,
      twoMin: imgs.filter((s) => /match\/2min\d/.test(s)).length,
      yellow: imgs.some((s) => /yellow/i.test(s)),
      red: imgs.some((s) => /red(card)?\.(png|gif)/i.test(s)),
    });
  });
  return players;
}

function parseMatchPage(html) {
  const $ = cheerio.load(html);
  const box = $('div.matchBox table').first();
  const names = box.find('span.f_14').map((_, x) => clean($(x).text())).get();
  const scores = box.find('span.f_28').map((_, x) => num($(x).text())).get();

  const center = $('td[style*="width: 252px"] table').first();
  const centerRows = center.children('tbody').length ? center.children('tbody').children('tr') : center.children('tr');
  const cellsOf = (tr) => $(tr).children('td').map((_, td) => clean($(td).text())).get();

  let halftime = null, sevenM = null, venue = null, city = null, country = null, spectators = null;
  const timeouts = { home: [], away: [] };
  centerRows.each((i, tr) => {
    const t = cellsOf(tr).join(' | ');
    if (i === 0) {
      const c = cellsOf(tr);
      if (num(c[0]) !== null && num(c[2]) !== null) halftime = [num(c[0]), num(c[2])];
    }
    const next = centerRows.eq(i + 1);
    if (/7M GIVEN/.test(t)) {
      const c = cellsOf(next).filter(Boolean).map((x) => x.split('/').map(num));
      if (c.length === 2) sevenM = { home: { attempts: c[0][0], goals: c[0][1] }, away: { attempts: c[1][0], goals: c[1][1] } };
    }
    if (/^TIMEOUT$/.test(t)) {
      const tds = $(next).children('td');
      const split = (td) => ($(td).html() || '').split(/<br\s*\/?>/i).map((x) => clean(cheerio.load(x).text())).filter((x) => x && x !== '~');
      timeouts.home = split(tds.eq(0));
      timeouts.away = split(tds.eq(2));
    }
    if (/^VENUE$/.test(t)) {
      const td = $(next).children('td').first();
      const m = clean(td.find('b').first().text()).match(/^(.*)\((\w{3})\)$/);
      if (m) { city = clean(m[1]); country = m[2]; }
      const parts = (td.html() || '').split(/<br\s*\/?>/i);
      venue = clean(cheerio.load(parts[1] || '').text()) || null;
    }
    if (/^SPECTATORS$/.test(t)) spectators = num($(next).text());
  });

  const homePlayers = parsePlayers($, 'left');
  const awayPlayers = parsePlayers($, 'right');
  const hasScore = scores.length === 2 && scores.every((s) => s !== null);

  return {
    homeName: names[0] || null,
    awayName: names[1] || null,
    homeScore: hasScore ? scores[0] : null,
    awayScore: hasScore ? scores[1] : null,
    halftime,
    sevenM,
    timeouts,
    venue,
    city,
    country,
    spectators,
    players: { home: homePlayers, away: awayPlayers },
  };
}

// ---------- Torschützenliste ----------

function parseScorers(html) {
  const $ = cheerio.load(html);
  const out = [];
  let lastRank = null;
  $('a[href*="/player/"]').each((_, a) => {
    const $a = $(a);
    const tr = $a.closest('tr');
    const tds = tr.children('td');
    const lastName = clean($a.find('b').text());
    const m = clean($a.text()).slice(lastName.length).trim().match(/^(.*)\((\w{3})\)$/);
    const goals = num(tds.eq(3).text());
    if (!m || goals === null) return;
    lastRank = num(tds.eq(0).text()) ?? lastRank;
    out.push({
      rank: lastRank,
      id: ($a.attr('href').match(/player\/(\d+)/) || [])[1] || null,
      lastName,
      firstName: clean(m[1]),
      code: m[2],
      team: clean(tds.eq(6).find('b').text()),
      goals,
    });
  });
  return out;
}

// ---------- News ----------

function parseRss(xml) {
  const $ = cheerio.load(xml, { xmlMode: true });
  return $('item')
    .map((_, it) => {
      const $it = $(it);
      return {
        title: clean($it.children('title').text()),
        link: clean($it.children('link').text()).replace(/^http:/, 'https:'),
        description: clean(cheerio.load($it.children('description').text()).text()),
        date: new Date(clean($it.children('pubDate').text())).toISOString(),
      };
    })
    .get()
    .filter((n) => /women|euro|EURO/i.test(`${n.title} ${n.description}`));
}

// ---------- Hilfsfunktionen ----------

function kickoffIso(date, time, country) {
  if (!date || !time) return null;
  const [d, m, y] = date.split('.').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const off = COUNTRY_UTC_OFFSET[country] ?? 1; // EHF gibt Ortszeit an
  return new Date(Date.UTC(y, m - 1, d, hh - off, mm)).toISOString();
}

function dateOnlyIso(date) {
  if (!date) return null;
  const [d, m, y] = date.split('.').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

async function cached(name, maxAgeMin, loader) {
  const file = join(CACHE, name);
  try {
    const s = await stat(file);
    if (maxAgeMin === Infinity || Date.now() - s.mtimeMs < maxAgeMin * 60_000) return await readFile(file, 'utf8');
  } catch {}
  const text = await loader();
  await writeFile(file, text);
  return text;
}

// ---------- Hauptprogramm ----------

async function main() {
  await mkdir(CACHE, { recursive: true });
  await mkdir(dirname(OUT), { recursive: true });

  log('Lade Turnierübersicht …');
  const overviewHtml = await fetchText(`${BASE}${COMP}/`);
  const { groups, matches } = parseOverview(overviewHtml);
  if (!groups.length || !matches.length) throw new Error('Übersichtsseite konnte nicht gelesen werden (Aufbau geändert?)');

  // Hauptrunden-Spiele, die aus der Vorrunde übernommen wurden, kennzeichnen
  const firstMain = matches.filter((m) => m.phase === 'main').map((m) => dateOnlyIso(m.date)).sort();
  const lastPrelim = matches.filter((m) => m.phase === 'prelim').map((m) => dateOnlyIso(m.date)).sort().at(-1);
  for (const m of matches) m.carried = m.phase === 'main' && dateOnlyIso(m.date) <= lastPrelim;
  void firstMain;

  log(`${groups.length} Gruppen, ${matches.length} Spiele gefunden. Lade Spieldetails …`);
  const now = Date.now();
  const details = new Map();
  const queue = matches.filter((m) => !m.carried);
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      const start = m.date ? new Date(dateOnlyIso(m.date)).getTime() : 0;
      // Gespielte Spiele, die länger als 1 Tag zurückliegen, ändern sich nicht mehr: dauerhaft cachen.
      // Eine zwischengespeicherte Seite ohne Ergebnis wird dagegen immer neu geladen.
      const old = start && now - start > 36 * 3600_000;
      let html = await cached(`match-${m.no}.html`, old ? Infinity : 5, () => fetchText(BASE + m.href));
      let d = parseMatchPage(html);
      if (old && !(d.homeScore + d.awayScore > 0)) {
        html = await fetchText(BASE + m.href);
        await writeFile(join(CACHE, `match-${m.no}.html`), html);
        d = parseMatchPage(html);
      }
      details.set(m.no, d);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));

  const out = [];
  for (const m of matches) {
    if (m.carried) continue;
    const d = details.get(m.no) || {};
    const played = d.homeScore !== null && d.homeScore !== undefined && (d.homeScore + d.awayScore > 0);
    out.push({
      no: m.no,
      phase: m.phase,
      group: m.group,
      date: dateOnlyIso(m.date),
      localTime: m.time,
      kickoff: kickoffIso(m.date, m.time, d.country),
      home: d.homeName || m.home,
      away: d.awayName || m.away,
      homeScore: played ? d.homeScore : null,
      awayScore: played ? d.awayScore : null,
      halftime: played ? d.halftime : null,
      played,
      venue: d.venue,
      city: d.city,
      country: d.country,
      spectators: played ? d.spectators : null,
      sevenM: played ? d.sevenM : null,
      timeouts: played ? d.timeouts : null,
      players: played ? d.players : null,
      url: BASE + m.href,
      reportUrl: null,
    });
  }
  out.sort((a, b) => (a.kickoff || a.date || '').localeCompare(b.kickoff || b.date || '') || a.no - b.no);

  log('Lade Torschützenliste …');
  const scorers = parseScorers(await fetchText(`${BASE}${COMP}/scorers`));

  log('Lade News …');
  let news = [];
  try {
    news = parseRss(await fetchText(RSS)).slice(0, 25);
  } catch (err) {
    console.warn('News konnten nicht geladen werden:', err.message);
  }

  // Teamliste mit Kürzeln aus den Tabellen
  const teams = {};
  for (const g of groups) for (const r of g.standings) {
    teams[r.name] = { name: r.name, code: r.code, de: TEAM_DE[r.name] || r.name };
  }

  const data = {
    updatedAt: new Date().toISOString(),
    source: `${BASE}${COMP}/`,
    teams,
    groups,
    matches: out,
    scorers,
    news,
  };
  // Nur schreiben, wenn sich inhaltlich etwas geändert hat (sonst unnötige Commits und Deploys)
  let previous = null;
  try { previous = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  const strip = (d) => JSON.stringify({ ...d, updatedAt: null });
  const played = out.filter((m) => m.played).length;
  if (previous && strip(previous) === strip(data)) {
    log(`Keine Änderungen (${played} von ${out.length} Spielen gespielt).`);
    return;
  }
  await writeFile(OUT, JSON.stringify(data, null, 1));
  log(`Fertig: ${out.length} Spiele (${played} gespielt), ${scorers.length} Torschützinnen, ${news.length} News → ${OUT}`);
}

main().catch((err) => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
