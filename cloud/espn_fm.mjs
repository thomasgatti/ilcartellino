// Ripiego ESPN per FotMob (2/12/2026).
// Dal 1/12 FotMob risponde 401 a tutte le richieste che non portano la firma del suo sito: calendari, classifiche e tabellini.
// Il bot chiede sempre prima a FotMob. Se rifiuta (401/403) o non risponde, le stesse richieste
// (/api/data/leagues?id=… e /api/data/matchDetails?matchId=…) sono servite da ESPN, che è pubblico e senza chiave,
// tradotte nel formato FotMob che giornata.mjs, extra.mjs, angoli.mjs e il modello già leggono. Se FotMob riapre, si torna da soli a FotMob.
// - Squadre e giocatori ESPN prendono gli ID FotMob dall'archivio (dati/fotmob, ultime due stagioni) abbinando i nomi:
//   così il modello ritrova lo storico di ogni giocatore. Senza abbinamento: id 1e9 + id ESPN (per il modello è un giocatore nuovo).
// - Le partite caricate da ESPN tengono l'id ESPN (≈ 4·10^8, mai in conflitto con gli id FotMob, ≈ 5·10^6).
//   Le partite già in pagina con id FotMob si ritrovano su ESPN per data e squadre (indizi letti da bot/webapp/data.json).
// - ESPN non ha formazioni probabili: prima delle ufficiali si usa l'ultima formazione schierata dalla squadra nello stesso torneo
//   (lineupType 'lastStarting11', «ultima formazione» sul sito). Le ufficiali ESPN escono circa un'ora prima del via.
// - Niente arbitro (ESPN non lo dà), niente indisponibili. Disposizione da formationPlace Opta e modulo; ripiego sui ruoli se gli slot non sono validi.
// ESPN_REGISTRA=<cartella> salva ogni risposta ESPN; ESPN_RIPRODUCI=<cartella> le rilegge senza rete (prove in locale).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/', STAND = 'https://site.api.espn.com/apis/v2/sports/soccer/';
// FotMob → ESPN; le tre leghe di Nations League non si traducono (finestra chiusa fino a marzo 2027: calendario vuoto)
export const ESPN_OF = { 55: 'ita.1', 42: 'uefa.champions', 73: 'uefa.europa', 47: 'eng.1', 87: 'esp.1', 54: 'ger.1', 53: 'fra.1',
  132: 'eng.fa', 133: 'eng.league_cup', 138: 'esp.copa_del_rey', 209: 'ger.dfb_pokal', 134: 'fra.coupe_de_france', 141: 'ita.coppa_italia',
  // 9/12: gli altri campionati dell'archivio (cloud/scrape.mjs), per continuare lo storico dei giocatori di Champions ed EXTRA
  10216: 'uefa.europa.conf', 57: 'ned.1', 61: 'por.1', 71: 'tur.1', 40: 'bel.1', 135: 'gre.1', 38: 'aut.1', 122: 'cze.1', 64: 'sco.1', 69: 'sui.1',
  46: 'den.1', 441: 'ukr.1', 176: 'svk.1', 48: 'eng.2', 86: 'ita.2' };
const FM_OF = Object.fromEntries(Object.entries(ESPN_OF).map(([k, v]) => [v, +k]));
const NAZ = new Set([9806, 9807, 9808]);
const COMP_FM = { 'Premier League': 47, 'LaLiga': 87, 'Bundesliga': 54, 'Ligue 1': 53, 'FA Cup': 132, 'EFL Cup': 133, 'Copa del Rey': 138,
  'DFB Pokal': 209, 'Coupe de France': 134, 'Coppa Italia': 141, 'Serie A': 55, 'Champions League': 42, 'Europa League': 73 };
const day = 86400, SYN = 1e9;
const REC = process.env.ESPN_REGISTRA, REPLAY = process.env.ESPN_RIPRODUCI;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('ESPN:', ...a);

// ---------- rete ----------
let base = null;
const cache = new Map();
const keyOf = url => crypto.createHash('sha1').update(url).digest('hex').slice(0, 16) + '.json';
// 9/12: ESPN_TTL (ms) fa scadere le risposte in memoria. cloud/attesa.mjs, che controlla ogni minuto l'uscita delle ufficiali, usa 45 s:
// prima rileggeva sempre la prima risposta e non le vedeva mai (le scopriva solo il giro dopo, fino a 20 minuti più tardi).
// Negli altri script le risposte valgono per tutto il giro, come prima (meno richieste a ESPN).
const born = new Map();
function ej(url) {
  const ttl = +process.env.ESPN_TTL || Infinity;
  if (cache.has(url) && Date.now() - born.get(url) > ttl) cache.delete(url);
  if (!cache.has(url)) born.set(url, Date.now()), cache.set(url, (async () => {
    if (REPLAY) { const f = path.join(REPLAY, keyOf(url)); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).j : null; }
    for (let k = 0; k < 3; k++) {
      try {
        const r = await base(url, { signal: AbortSignal.timeout(15000) });
        if (r.ok) { const j = await r.json(); if (REC) { fs.mkdirSync(REC, { recursive: true }); fs.writeFileSync(path.join(REC, keyOf(url)), JSON.stringify({ url, j })); } return j; }
        if ((r.status === 400 || r.status === 404) && k > 0) return null;   // 9/12: un 404 passeggero di ESPN si riprova una volta prima di arrendersi
      } catch {}
      await sleep(800 * (k + 1));
    }
    throw new Error('ESPN non risponde: ' + url.replace(SITE, '').replace(STAND, ''));
  })().catch(e => { cache.delete(url); throw e; }));
  return cache.get(url);
}
async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })); return out; }

// ---------- nomi ----------
const nrm = s => String(s || '').replace(/['’`ʼ]/g, '').replace(/ı/g, 'i').replace(/[øØ]/g, 'o').replace(/ß/g, 'ss').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').replace(/æ/g, 'ae')
  .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const wPre = (a, b) => a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a));
const STOP = new Set(['fc', 'cf', 'ac', 'as', 'ss', 'us', 'ssc', 'afc', 'sc', 'sv', 'vfb', 'vfl', 'tsg', 'fk', 'sk', 'nk', 'cd', 'ud', 'rc', 'rcd', 'sd', 'ca', 'club',
  'calcio', 'de', 'the', 'and', '1', '04', '05', '1899', '1846', '1907', '1909', '1913', 'bc', 'sl', 'if', 'bk', 'aik', 'kv', 'krc', 'ogc', 'osc', 'losc', 'stade']);
const ALIAS = { internazionale: 'inter', 'stade rennais': 'rennes', 'bayern munich': 'bayern munchen', 'fc cologne': 'koln', cologne: 'koln', 'sporting lisbon': 'sporting cp',
  'wolverhampton wanderers': 'wolverhampton wanderers', 'nottingham forest': 'nottingham forest', 'atletico de madrid': 'atletico madrid', 'man utd': 'manchester united' };
const teamToks = n => { const j = nrm(n).join(' '); return nrm(ALIAS[j] || j).filter(t => !STOP.has(t)); };
const fullEq = (a, b) => { const x = teamToks(a).join(' '), y = teamToks(b).join(' '); return x && x === y; };
function teamScore(a, b) {   // quante parole del nome più corto trovano un pari nell'altro (tutte, altrimenti 0)
  const A = teamToks(a), B = teamToks(b); if (!A.length || !B.length) return 0;
  const hit = A.filter(t => B.some(u => u === t || wPre(u, t))).length;
  return hit >= Math.min(A.length, B.length) ? hit : 0;
}
function nameScore(espn, fm) {
  const a = nrm(espn), b = nrm(fm); if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 4;
  const la = a[a.length - 1], lb = b[b.length - 1];
  if (la === lb) {
    if (a.length === 1 || b.length === 1) return 2;
    const fa = a[0], fb = b[0];
    if (fa === fb || wPre(fa, fb) || (fa.length === 1 && fb.startsWith(fa)) || (fb.length === 1 && fa.startsWith(fb))) return 3;
    return 2;
  }
  const long = a.filter(t => t.length >= 4 && b.includes(t)).length;
  if (long && (b.includes(la) || a.includes(lb))) return 2;
  return long ? 1 : 0;
}

// ---------- archivio FotMob (ultime due stagioni) ----------
let IDX = null;
function idx() {
  if (IDX) return IDX;
  const dir = process.env.CARTELLINO_ARCHIVIO || path.resolve('dati/fotmob');
  const teams = new Map(), players = new Map(), lgTeams = new Map(), allNames = new Map();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /_(2025-2026|2026-2027)\.json\.gz$/.test(f)) : [];
  for (const f of files) for (const m of Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))))) {
    for (const t of [m.h, m.a]) {
      if (!t?.[0]) continue;
      const e = teams.get(t[0]) || { id: t[0], name: t[1], last: 0 };
      if (m.ts >= e.last) { e.name = t[1]; e.last = m.ts; } teams.set(t[0], e);
      if (!lgTeams.has(m.lg)) lgTeams.set(m.lg, new Set()); lgTeams.get(m.lg).add(t[0]);
    }
    for (const r of m.pl || []) {
      const tid = r[2] ? m.h[0] : m.a[0];
      if (!players.has(tid)) players.set(tid, new Map());
      const P = players.get(tid), p = P.get(r[0]) || { id: r[0], name: r[1], last: 0, pos: {} };
      if (m.ts >= p.last) { p.name = r[1]; p.last = m.ts; }
      if (r[3] != null) p.pos[r[3]] = (p.pos[r[3]] || 0) + 1;
      P.set(r[0], p);
      if (!allNames.has(r[0])) allNames.set(r[0], new Set()); allNames.get(r[0]).add(r[1]);   // tutti i nomi avuti in archivio (es. «Pedro Goncalves» e poi «Pote»)
    }
  }
  log(`archivio per gli abbinamenti: ${teams.size} squadre da ${files.length} file`);
  return IDX = { teams, players, lgTeams, allNames };
}
const teamCache = new Map();
function teamFm(t, lg) {   // t: squadra ESPN {id, displayName, ...} → {id FotMob, name FotMob}
  const k = String(t?.id);
  if (teamCache.has(k)) return teamCache.get(k);
  const { teams, lgTeams } = idx(), names = [t?.displayName, t?.shortDisplayName, t?.name, t?.location].filter(Boolean);
  const pool0 = lg && lgTeams.has(lg) ? [...lgTeams.get(lg)].map(id => teams.get(id)) : [];
  let best = null;
  for (const cand of [pool0, [...teams.values()]]) {
    for (const c of cand) {
      const s = names.some(n => fullEq(n, c.name)) ? 100 : Math.max(...names.map(n => teamScore(n, c.name)));
      if (s && (!best || s > best.s || (s === best.s && c.last > best.c.last))) best = { s, c };
    }
    if (best) break;
  }
  const out = best ? { id: best.c.id, name: best.c.name } : { id: SYN + +t.id, name: t.displayName || t.name || '?' };
  if (!best && [55, 42, 47, 87, 54, 53].includes(lg)) log('squadra senza abbinamento in archivio:', t.displayName);
  teamCache.set(k, out);
  return out;
}
const POS_ESPN = a => !a ? null : a === 'G' ? 0 : /^(CD|LB|RB|LWB|RWB|WB|D|SW)/.test(a) ? 1 : /^(DM|CM|LM|RM|AM|M)/.test(a) ? 2 : /^(F|CF|LF|RF|LW|RW|ST|S)/.test(a) ? 3 : null;
function playerFm(teamId, a, used) {   // a: atleta ESPN → {id, name, pos (posizione abituale FotMob)}
  const P = idx().players.get(teamId);
  const names = [a.fullName, a.displayName].filter(Boolean);
  const all = idx().allNames;   // 9/12: si confrontano tutti i nomi che il giocatore ha avuto in archivio, non solo l'ultimo
  const sc = [...(P?.values() || [])].filter(p => !used?.has(p.id)).map(p => ({ p, s: Math.max(...names.flatMap(n => [...(all.get(p.id) || [p.name])].map(fm => nameScore(n, fm)))) })).filter(x => x.s);
  const top = Math.max(0, ...sc.map(x => x.s)), cands = sc.filter(x => x.s === top).sort((x, y) => y.p.last - x.p.last);
  // nome e cognome compatibili: il più recente; solo cognome (o una parola lunga in comune): soltanto se è l'unico
  const best = top >= 3 || cands.length === 1 ? cands[0] : null;
  if (best) {
    const pos = Object.entries(best.p.pos).sort((x, y) => y[1] - x[1])[0]?.[0];
    return { id: best.p.id, name: best.p.name, pos: pos == null ? null : +pos };
  }
  return { id: SYN + +a.id, name: a.displayName || a.fullName, pos: null };
}

// ---------- disposizione in campo (verticalLayout FotMob: y 0,1 portiere → 0,87 punte; x piccola = fascia destra) ----------
const DEPTH = a => !a ? 3 : a === 'G' ? 0 : /^CD/.test(a) ? 1 : /^(LB|RB|D)/.test(a) ? 1.1 : /WB/.test(a) ? 1.5 : /^DM/.test(a) ? 2 : /^CM|^M/.test(a) ? 3
  : /^(LM|RM)/.test(a) ? 3.2 : /^AM/.test(a) ? 4 : /^(LW|RW)/.test(a) ? 4.5 : /^(LF|RF|CF)/.test(a) ? 5 : /^(F|ST|S)$/.test(a) ? 5.5 : 3;
const LAT = a => !a ? 1 : /^R|-R$/.test(a) ? 0 : /^L|-L$/.test(a) ? 2 : 1;
// ESPN formationPlace = slot Opta, dipendente dal modulo, NON ordinamento numerico.
 // Riferimento degli slot: mplsoccer (MIT), https://github.com/andrewRowlinson/mplsoccer/blob/master/mplsoccer/soccer/formations.py
 // Righe qui dal lato destro al sinistro del giocatore; manteniamo la convenzione x piccola = destra.
const OPTA_ROWS = {
  '343': [[6,5,4],[2,7,8,3],[10,9,11]],
  '352': [[6,5,4],[2,7,11,8,3],[10,9]],
  '424': [[2,5,6,3],[4,8],[7,9,10,11]],
  '433': [[2,5,6,3],[7,4,8],[10,9,11]],
  '442': [[2,5,6,3],[7,4,8,11],[10,9]],
  '451': [[2,5,6,3],[7,4,10,8,11],[9]],
  '532': [[2,6,5,4,3],[7,8,11],[10,9]],
  '541': [[2,6,5,4,3],[7,8,10,11],[9]],
  '3142': [[5,4,6],[8],[2,7,11,3],[9,10]],
  '3241': [[6,5,4],[2,3],[10,7,8,11],[9]],
  '3331': [[6,5,4],[2,8,3],[10,7,11],[9]],
  '3412': [[6,5,4],[2,7,8,3],[9],[10,11]],
  '3421': [[6,5,4],[2,7,8,3],[10,11],[9]],
  '3511': [[6,5,4],[2,7,11,8,3],[10],[9]],   // 9/12: difesa da destra a sinistra 6-5-4 (CD-R, CD, CD-L) come negli altri moduli a tre
  '4132': [[2,5,6,3],[4],[7,8,11],[9,10]],
  '4141': [[2,5,6,3],[4],[7,8,10,11],[9]],
  '4222': [[2,5,6,3],[4,8],[7,11],[10,9]],
  '4231': [[2,5,6,3],[8,4],[7,10,11],[9]],
  '4312': [[2,5,6,3],[7,4,11],[8],[9,10]],
  '4321': [[2,5,6,3],[8,4,7],[10,11],[9]],
  '4411': [[2,5,6,3],[7,4,8,11],[10],[9]],
  '31312': [[6,5,4],[7],[2,8,3],[9],[10,11]],
  '41212': [[2,5,6,3],[4],[7,11],[8],[10,9]],
};
function optaLayout(formation, starters) {
  const shape = String(formation || '').replace(/-/g, '');
  const lines = OPTA_ROWS[shape];
  if (!lines || starters.length !== 11) return null;
  const bySlot = new Map(starters.map(p => [p.place, p]));
  if (bySlot.size !== 11 || ![1, ...lines.flat()].every(n => bySlot.has(n))) return null;
  const keeper = bySlot.get(1);
  // Se ESPN manda slot incoerenti con il portiere, non fingiamo di averli decodificati.
  if (starters.some(p => p.abbr === 'G') && keeper.abbr !== 'G') return null;
  const out = new Map([[keeper, { x: .5, y: .1 }]]);
  lines.forEach((row, i) => row.forEach((slot, j) => out.set(bySlot.get(slot), {
    x: +((j + .5) / row.length).toFixed(3),
    y: +(lines.length > 1 ? .29 + .58 * i / (lines.length - 1) : .5).toFixed(3),
  })));
  return out;
}
// 9/12: moduli in cui i posti ESPN (formationPlace) sono stati controllati sulle partite vere (ruolo scritto da ESPN per ogni posto,
// 404 partite di Serie A, Premier, LaLiga, Bundesliga, Ligue 1 e Champions). Gli altri moduli di OPTA_ROWS non si sono mai visti:
// la disposizione è segnata come indicativa («~» dopo il modulo; il sito lo scrive sotto il campo).
const VERIFIED = new Set(['3421', '433', '4231', '352', '442', '343', '532', '4141', '541', '4411', '4321', '3142', '3412']);
function layout(formation, starters) {
  const exact = optaLayout(formation, starters);
  if (exact) return { L: exact, approx: !VERIFIED.has(String(formation || '').replace(/-/g, '')) };
  log('formazione senza slot Opta validi o modulo non mappato:', formation, '— disposizione approssimativa');
  return { L: approximateLayout(formation, starters), approx: true };
}
function approximateLayout(formation, starters) {   // fallback storico solo per slot mancanti o non validi
  const out = new Map(), gk = starters.find(p => p.abbr === 'G') || starters.slice().sort((a, b) => a.place - b.place)[0];
  out.set(gk, { x: .5, y: .1 });
  const field = starters.filter(p => p !== gk).sort((a, b) => DEPTH(a.abbr) - DEPTH(b.abbr) || LAT(a.abbr) - LAT(b.abbr) || a.place - b.place);
  let lines = String(formation || '').split('-').map(Number);
  if (lines.some(n => !(n > 0)) || lines.reduce((s, n) => s + n, 0) !== field.length) lines = [4, 3, 3].reduce((s, n) => s + n, 0) === field.length ? [4, 3, 3] : [field.length];
  let k = 0;
  lines.forEach((n, li) => {
    const row = field.slice(k, k + n).sort((a, b) => LAT(a.abbr) - LAT(b.abbr) || a.place - b.place); k += n;
    const y = lines.length > 1 ? .29 + .58 * li / (lines.length - 1) : .5;
    row.forEach((p, i) => out.set(p, { x: +((i + .5) / n).toFixed(3), y: +y.toFixed(3) }));
  });
  return out;
}

// ---------- tabellino ----------
const clockMin = e => { const m = String(e?.clock?.displayValue || '').match(/^(\d+)'?(?:\+(\d+))?/); return m ? [+m[1], +(m[2] || 0)] : [Math.round((e?.clock?.value || 0) / 60), 0]; };
// 10/12: serve la parola «card». Prima /red/ prendeva anche «Penalty - Scored» (scoRED): ogni rigore segnato diventava un rosso
// al rigorista (Guirassy in Dortmund-Inter del 9/12), negli esiti e nell'archivio delle partite ESPN dal 1/12.
export const CARTELLINI_V = 2;   // versione della lettura dei cartellini ESPN (esiti e archivio si rileggono una volta se più vecchi)
export const cardOf = t => !/\bcard\b/i.test(t) ? null : /second yellow|yellow.*red/i.test(t) ? 'YellowRed' : /red/i.test(t) ? 'Red' : /yellow/i.test(t) ? 'Yellow' : null;
const stat = (p, n) => { const v = (p.stats || []).find(s => s.name === n)?.value; return Number.isFinite(+v) ? +v : 0; };
const validFormation = f => /^\d(?:-\d){1,4}$/.test(f || '') && f.split('-').reduce((s, n) => s + +n, 0) === 10;

function teamLineup(roster, team, withSubs) {   // roster ESPN di una squadra → squadra FotMob (starters, subs)
  const used = new Set();
  const rows = (roster?.roster || []).map(p => {
    const f = playerFm(team.id, p.athlete || {}, used); used.add(f.id);
    return { p, f, abbr: p.position?.abbreviation, place: +p.formationPlace || 99, starter: p.starter === true };
  });
  const st = rows.filter(r => r.starter);
  if (st.length !== 11 || !validFormation(roster?.formation)) return null;
  const { L, approx } = layout(roster.formation, st);
  const one = (r, vl) => {
    const g = POS_ESPN(r.abbr), pos = r.abbr === 'G' ? 0 : r.f.pos ?? g ?? 2;
    return { id: r.f.id, name: r.f.name, shirtNumber: r.p.jersey ? +r.p.jersey : null, usualPlayingPositionId: pos, positionId: r.abbr === 'G' ? 11 : null,
      ...(vl ? { verticalLayout: vl } : {}), espnId: +r.p.athlete?.id };
  };
  return { id: team.id, name: team.name, formation: roster.formation + (approx ? "~" : ""), starters: st.map(r => one(r, L.get(r))),
    subs: withSubs ? rows.filter(r => !r.starter).map(r => one(r, null)) : [], unavailable: [], rows };
}

// formazione dell'ultima partita finita della squadra: nei campionati lo stesso campionato (ultimi 28 giorni);
// nelle coppe la partita più recente fra la coppa e i campionati principali (ultimi 21 giorni): l'XI del weekend vale più di quello di due settimane prima
const DOMESTIC = ['ita.1', 'eng.1', 'esp.1', 'ger.1', 'fra.1', 'por.1', 'ned.1', 'bel.1', 'tur.1', 'sco.1', 'aut.1', 'sui.1', 'gre.1', 'den.1', 'nor.1', 'cze.1', 'cro.1', 'srb.1', 'ukr.1'];
async function lastXI(slug, espnTeam, before, team) {
  const cup = !/\.1$/.test(slug), slugs = cup ? [slug, ...DOMESTIC] : [slug], back = (cup ? 21 : 28) * day;
  const lists = await pool(slugs, 3, sl => events(sl, before - back, before - 3600).catch(() => []));
  const evs = lists.flat().filter(e => e.competitions?.[0]?.status?.type?.completed &&
    e.competitions[0].competitors.some(c => String(c.team?.id) === String(espnTeam.id))).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  for (const e of evs.slice(0, 2)) {
    const j = await ej(SITE + 'all/summary?event=' + e.id); const r = j?.rosters?.find(x => String(x.team?.id) === String(espnTeam.id));
    const T = r && teamLineup(r, team, false); if (T) return T;
  }
  return null;
}

async function details(eventId) {
  const j = await ej(SITE + 'all/summary?event=' + eventId);
  const cp = j?.header?.competitions?.[0]; if (!cp) return null;
  const slug = j.header.league?.slug, lg = FM_OF[slug] ?? null;
  const C = side => cp.competitors.find(c => c.homeAway === side);
  const Hc = C('home'), Ac = C('away'); if (!Hc || !Ac) return null;
  const R = side => j.rosters?.find(r => r.homeAway === side);
  const teamOf = c => ({ ...c.team, ...(R(c.homeAway)?.team || {}) });
  const th = teamFm(teamOf(Hc), lg), ta = teamFm(teamOf(Ac), lg);
  const ty = cp.status?.type || {}, name = ty.name || '', ko = Date.parse(cp.date) / 1000;
  const cancelled = /CANCEL|POSTPON|ABANDON|SUSPEND|FORFEIT/i.test(name) && !ty.completed;
  const started = ty.state === 'in' || ty.state === 'post', finished = ty.state === 'post' && ty.completed === true && !cancelled;
  const score = c => c.score != null && c.score !== '' && Number.isFinite(+c.score) ? +c.score : null;   // 18/12: '' non è 0
  // 18/12 (Valore): gol per tempo, se ESPN li dà (linescores: 1° e 2° tempo, poi supplementari)
  const ls = c => (c.linescores || []).map(x => x?.value ?? x?.displayValue).map(v => v === '' || v == null ? NaN : +v);
  const parziali = Hc.linescores?.length && Ac.linescores?.length === Hc.linescores.length ? ls(Hc).map((h, i) => [h, ls(Ac)[i]]) : null;
  // formazioni
  let H = teamLineup(R('home'), th, true), A = teamLineup(R('away'), ta, true), type = H && A ? 'standard' : null;
  if (!type && !started && slug) {
    const [h2, a2] = await Promise.all([lastXI(slug, teamOf(Hc), ko, th), lastXI(slug, teamOf(Ac), ko, ta)]);
    if (h2 && a2) { H = h2; A = a2; type = 'lastStarting11'; }
  }
  if (!type) { H = { id: th.id, name: th.name, starters: [], subs: [], unavailable: [], rows: [] }; A = { id: ta.id, name: ta.name, starters: [], subs: [], unavailable: [], rows: [] }; type = 'unavailable'; }
  // giocatori per id ESPN (cronaca e statistiche)
  const byEspn = new Map(); for (const [T, home] of [[H, true], [A, false]]) if (type === 'standard') for (const r of T.rows) byEspn.set(+r.p.athlete?.id, { r, home, team: T });
  const sideOf = e => String(e.team?.id) === String(Hc.team?.id) ? true : String(e.team?.id) === String(Ac.team?.id) ? false : null;
  const evs = [], subIn = new Map(), subOut = new Map(), redAt = new Map();
  for (const e of j.keyEvents || []) {
    const t = e.type?.text || '', isHome = sideOf(e); if (isHome == null) continue;
    const [time, over] = clockMin(e), who = k => { const a = e.participants?.[k]?.athlete; if (!a) return null; const b = byEspn.get(+a.id); return b ? { id: b.r.f.id, name: b.r.f.name } : { id: SYN + +a.id, name: a.displayName }; };
    if (/substitution/i.test(t)) {
      const pin = who(0), pout = who(1); if (!pin || !pout) continue;
      evs.push({ type: 'Substitution', time, overloadTime: over, isHome, swap: [pin, pout] });
      subIn.set(+e.participants[0].athlete.id, time); subOut.set(+e.participants[1].athlete.id, time);
    } else if (cardOf(t)) {
      let p = who(0); if (!p) continue;
      // 10/12: ESPN a volte cambia il giocatore collegato al cartellino ma lascia la cronaca com'era (Arsenal-Real Madrid del 9/12:
      // cronaca «Denzel Dumfries (Real Madrid) is shown the yellow card», giocatore collegato Konaté, che nessun'altra fonte ammonisce).
      // Se la cronaca nomina un altro giocatore della stessa squadra che è in distinta, vale la cronaca.
      const nt = (e.text || '').match(/^(?:second yellow card to )?(.+?) \([^()]+\)(?: is shown the| has been sent off| for |\.|$)/i)?.[1];
      if (nt && type === 'standard') {
        const k = x => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, '');
        const hit = [...byEspn.values()].filter(b => b.home === isHome && k(b.r.p.athlete?.displayName) === k(nt));
        if (hit.length === 1 && hit[0].r.f.id !== p.id) {
          console.warn(`ESPN ${eventId}: cartellino del ${time}' collegato a ${p.name}, la cronaca dice ${hit[0].r.f.name}: vale la cronaca`);
          p = { id: hit[0].r.f.id, name: hit[0].r.f.name };
        }
      }
      const card = cardOf(t); if (card !== 'Yellow') redAt.set(+([...byEspn].find(([, b]) => b.r.f.id === p.id)?.[0] ?? e.participants[0].athlete.id), time);
      evs.push({ type: 'Card', card, time, overloadTime: over, isHome, player: p, playerId: p.id });
    } else if (/^goal|own goal|penalty - scored/i.test(t) && e.scoringPlay) {
      evs.push({ type: 'Goal', time, overloadTime: over, isHome, player: who(0) });
    }
  }
  // statistiche individuali (solo chi è entrato in campo), come playerStats di FotMob
  const playerStats = {};
  if (type === 'standard' && started) for (const T of [H, A]) for (const r of T.rows) {
    const eid = +r.p.athlete?.id, inn = r.p.subbedIn === true || subIn.has(eid);
    if (!r.starter && !inn) continue;
    const from = r.starter ? 0 : subIn.get(eid) ?? 75, to = subOut.get(eid) ?? redAt.get(eid) ?? 90;
    const v = x => ({ stat: { value: x } });
    playerStats[r.f.id] = { id: r.f.id, name: r.f.name, teamId: T.id, usualPosition: r.f.pos,
      stats: [{ stats: { 'Minutes played': v(Math.max(1, to - from)), 'Fouls committed': v(stat(r.p, 'foulsCommitted')), 'Was fouled': v(stat(r.p, 'foulsSuffered')),
        'Yellow cards': v(stat(r.p, 'yellowCards')), 'Red cards': v(stat(r.p, 'redCards')) } }] };
  }
  const box = side => j.boxscore?.teams?.find(t => String(t.team?.id) === String(C(side).team?.id))?.statistics || [];
  const bs = (side, n) => { const v = box(side).find(s => s.name === n)?.displayValue; return /^\d+(\.\d+)?$/.test(String(v)) ? +v : null; };
  const pair = n => [bs('home', n), bs('away', n)];
  const stats = started ? { Periods: { All: { stats: [{ stats: [
    { key: 'fouls', rawStats: pair('foulsCommitted').map(value => ({ value })) },
    { key: 'corners', stats: pair('wonCorners') },
    { key: 'BallPossesion', stats: pair('possessionPct') },
  ] }] } } } : null;
  const strip = T => { const { rows, ...rest } = T; return rest; };
  const color = c => { const x = teamOf(c).color; return /^[0-9a-f]{6}$/i.test(x || '') ? '#' + x : null; };
  return {
    general: { matchId: String(eventId), matchTimeUTCDate: new Date(ko * 1000).toISOString(), leagueId: lg, parentLeagueId: lg, leagueName: j.header.league?.name,
      homeTeam: { id: th.id, name: th.name }, awayTeam: { id: ta.id, name: ta.name }, started, finished, fonte: 'espn',
      teamColors: { lightMode: { home: color(Hc) || '#444444', away: color(Ac) || '#888888' } } },
    header: { teams: [{ id: th.id, name: th.name, score: score(Hc) }, { id: ta.id, name: ta.name, score: score(Ac) }],
      status: { utcTime: new Date(ko * 1000).toISOString(), started, finished, cancelled, awarded: false, scoreStr: started ? `${score(Hc)} - ${score(Ac)}` : undefined,
        liveTime: { short: cp.status?.displayClock || '' }, reason: { short: ty.shortDetail || '' },
        tipo: name, ...(parziali && parziali.flat().every(Number.isFinite) ? { parziali } : {}) } },
    content: { lineup: { matchId: +eventId, lineupType: type, homeTeam: strip(H), awayTeam: strip(A) },
      matchFacts: { infoBox: referee(th, ta, ko), events: { events: evs } }, playerStats: type === 'standard' && started ? playerStats : null, ...(stats ? { stats } : {}) },
  };
}

// quote 1X2 (DraftKings via ESPN) nel formato /api/data/matchOdds di FotMob letto da fmOdds (amm_boot.js)
const dec = ml => Number.isFinite(+ml) && +ml !== 0 ? (+ml > 0 ? 1 + +ml / 100 : 1 + 100 / Math.abs(+ml)) : null;
async function odds(id) {
  const ev = id > 1e8 ? id : await findEvent(id); if (!ev) return null;
  const j = await ej(SITE + 'all/summary?event=' + ev), pc = (j?.pickcenter || [])[0];
  const q = [dec(pc?.homeTeamOdds?.moneyLine), dec(pc?.drawOdds?.moneyLine), dec(pc?.awayTeamOdds?.moneyLine)];
  if (q.some(x => !x)) return { odds: { oddsTabMarkets: [] } };
  return { odds: { oddsTabMarkets: [{ markets: [{ headerTranslationKey: 'who_will_win', selections: q.map(x => ({ oddsDecimal: x.toFixed(2) })) }] }] }, fonte: 'espn ' + (pc.provider?.name || '') };
}

// ---------- calendario e classifica ----------
async function calendar(slug) {
  const sb = await ej(SITE + slug + '/scoreboard');
  const L = sb?.leagues?.[0] || {};
  // calendario «day» (campionati): solo i giorni con partite; «list» (coppe e Champions): fasi lunghe mesi, si interroga ogni giorno
  const byDay = L.calendarType === 'day';
  const dates = byDay ? (L.calendar || []).filter(d => typeof d === 'string').map(d => d.slice(0, 10)) : null;
  return { name: L.name, season: L.season, dates: dates && [...new Set(dates)], today: sb?.events || [] };
}
async function events(slug, from, to) {
  const cal = await calendar(slug);
  const days = cal.dates ? cal.dates.filter(d => { const t = Date.parse(d + 'T12:00:00Z') / 1000; return t >= from - day && t <= to + day; })
    : Array.from({ length: Math.round((to - from) / day) + 1 }, (_, i) => new Date((from + i * day) * 1000).toISOString().slice(0, 10));
  const lists = await pool(days, 4, d => ej(SITE + slug + '/scoreboard?dates=' + d.replace(/-/g, '')).then(j => j?.events || []).catch(() => []));
  const seen = new Map(); for (const e of [...lists.flat(), ...cal.today]) seen.set(e.id, e);
  return [...seen.values()].filter(e => { const t = Date.parse(e.date) / 1000; return t >= from && t <= to; });
}
async function standings(slug) {
  const j = await ej(STAND + slug + '/standings').catch(() => null);
  return (j?.children || []).flatMap(c => c.standings?.entries || []);
}
// zone della classifica ESPN in italiano (come ZONE_IT di giornata.mjs)
const ZONE = [[/^champions league qualifying/i, 'Champions League (preliminari)'], [/^champions league/i, 'Champions League'],
  [/^europa league qualifying/i, 'Europa League (preliminari)'], [/^europa league/i, 'Europa League'], [/conference league/i, 'Conference League (preliminari)'],
  [/relegation play/i, 'Spareggio salvezza'], [/relegat/i, 'Retrocessione'], [/round of 16/i, 'Ottavi di finale'], [/playoffs? - seeded/i, 'Spareggi per gli ottavi (teste di serie)'],
  [/playoff/i, 'Spareggi per gli ottavi'], [/eliminat/i, 'Eliminata'], [/promotion play/i, 'Spareggio promozione'], [/promot/i, 'Promozione']];
const zona = t => ZONE.find(([r]) => r.test(t))?.[1] || t;
async function leagues(lg) {
  if (NAZ.has(lg)) return { details: { id: lg, name: 'Nations League' }, fixtures: { allMatches: [] }, table: [] };
  const slug = ESPN_OF[lg]; if (!slug) return null;
  const now = Date.now() / 1000;
  const [cal, evs, table] = await Promise.all([calendar(slug), events(slug, now - (+process.env.ESPN_PASSATO_GIORNI || 4) * day, now + 17 * day), standings(slug)]);
  const gp = new Map(), rows = [], legend = new Map();
  for (const e of table) {
    const t = teamFm(e.team, lg), s = n => { const v = e.stats?.find(x => x.name === n); return v ? +v.value : 0; };
    gp.set(t.id, s('gamesPlayed'));
    const col = e.note?.color || null; if (col && e.note?.description) legend.set(zona(e.note.description), col);
    rows.push({ idx: s('rank') || rows.length + 1, name: t.name, shortName: t.name, id: t.id, played: s('gamesPlayed'), wins: s('wins'), draws: s('ties'), losses: s('losses'),
      scoresStr: `${s('pointsFor')}-${s('pointsAgainst')}`, goalConDiff: s('pointDifferential'), pts: s('points'), qualColor: col });
  }
  rows.sort((a, b) => a.idx - b.idx);
  const fixtures = evs.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map(e => {
    const cp = e.competitions?.[0], C = side => cp?.competitors?.find(c => c.homeAway === side);
    const h = teamFm(C('home')?.team || {}, lg), a = teamFm(C('away')?.team || {}, lg), ty = cp?.status?.type || {};
    const cancelled = /CANCEL|POSTPON|ABANDON|SUSPEND|FORFEIT/i.test(ty.name || '') && !ty.completed;
    return { id: +e.id, home: { id: h.id, name: h.name }, away: { id: a.id, name: a.name },
      status: { utcTime: new Date(Date.parse(e.date)).toISOString(), started: ty.state !== 'pre', finished: ty.state === 'post' && !!ty.completed && !cancelled, cancelled,
        scoreStr: ty.state !== 'pre' ? `${C('home')?.score} - ${C('away')?.score}` : undefined } };
  });
  // giornata: partite giocate da ciascuna squadra (classifica ESPN) + 1, in ordine di data per le partite non ancora finite
  if (gp.size) { const cnt = new Map(gp); for (const f of fixtures) { if (f.status.finished || f.status.cancelled) continue;
    const r = Math.max(cnt.get(f.home.id) ?? 0, cnt.get(f.away.id) ?? 0) + 1; f.round = String(r); cnt.set(f.home.id, r); cnt.set(f.away.id, r); } }
  return { details: { id: lg, name: cal.name, selectedSeason: cal.season?.displayName || '', fonte: 'espn' }, fixtures: { allMatches: fixtures },
    table: rows.length ? [{ data: { table: { all: rows }, legend: [...legend].map(([title, color], i) => ({ title, color, tKey: null, indices: rows.filter(r => r.qualColor === color).map(r => r.idx - 1) })) } }] : [] };
}

// ---------- partite già in pagina con id FotMob → evento ESPN ----------
// 9/12: arbitro designato (Serie A) da bot/webapp/designazioni.json, scritto da cloud/designazioni.mjs con le designazioni della Lega Serie A.
// Nome e id sono quelli dell'archivio FotMob, come nelle schede di FotMob: il modello ritrova così le medie dell'arbitro.
let DESIG = null;
function referee(th, ta, ko) {
  if (!DESIG) { try { DESIG = JSON.parse(fs.readFileSync(path.resolve('bot/webapp/designazioni.json'), 'utf8')).partite || []; } catch { DESIG = []; } }
  const d = DESIG.find(p => (p.ko == null || Math.abs(p.ko - ko) < 3 * day) && (fullEq(p.h, th.name) || teamScore(p.h, th.name)) && (fullEq(p.a, ta.name) || teamScore(p.a, ta.name)));
  if (!d) return {};
  const nome = d.arbitro || d.cognome.toLowerCase().replace(/(^|[\s'])(\p{L})/gu, (x, a, b) => a + b.toUpperCase());
  // arbitro nuovo per l'archivio (es. Drigo, Mazzoni): id fisso ricavato dal nome, così le sue partite non si mescolano con altri arbitri
  const idNuovo = 2e9 + [...nrm(nome).join(' ')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1e8, 7);
  return { Referee: { id: d.id ?? idNuovo, text: nome, fonte: 'Lega Serie A (designazioni AIA)' } };
}
let HINTS = null;
function hints() {
  if (HINTS) return HINTS;
  HINTS = new Map();
  try {
    const d = JSON.parse(fs.readFileSync(path.resolve('bot/webapp/data.json'), 'utf8'));
    for (const m of d.matches || []) HINTS.set(+m.id, { ko: m.ko, h: m.h, a: m.a, lg: 55 });
    for (const m of d.cups?.ucl?.matches || []) HINTS.set(+m.id, { ko: m.ko, h: m.h, a: m.a, lg: 42 });
    for (const m of [...(d.extra?.matches || []), ...(d.extra?.storico || [])]) if (COMP_FM[m.comp]) HINTS.set(+m.id, { ko: m.ko, h: m.h, a: m.a, lg: COMP_FM[m.comp] });
    for (const m of d.angoli?.matches || []) { const lg = COMP_FM[m.lega] || { sa: 55, ucl: 42, uel: 73 }[m.c];
      if (lg && !HINTS.has(+m.id)) HINTS.set(+m.id, { ko: m.ko, h: m.en?.[0] || m.h, a: m.en?.[1] || m.a, lg }); }
  } catch {}
  return HINTS;
}
const espnOfFm = new Map();
async function findEvent(id) {
  if (espnOfFm.has(id)) return espnOfFm.get(id);
  const h = hints().get(id), slug = h && ESPN_OF[h.lg]; if (!slug) return null;
  const evs = await events(slug, h.ko - 2 * day, h.ko + 2 * day);
  const same = (n, t) => { const f = teamFm(t, h.lg).name; return fullEq(n, f) || teamScore(n, f) > 0 || fullEq(n, t.displayName) || teamScore(n, t.displayName) > 0; };
  const e = evs.find(e => { const cp = e.competitions?.[0], C = s => cp?.competitors?.find(c => c.homeAway === s)?.team;
    return Math.abs(Date.parse(e.date) / 1000 - h.ko) <= 3 * 3600 && C('home') && C('away') && same(h.h, C('home')) && same(h.a, C('away')); }) ||
    evs.find(e => { const cp = e.competitions?.[0], C = s => cp?.competitors?.find(c => c.homeAway === s)?.team;
      return C('home') && C('away') && same(h.h, C('home')) && same(h.a, C('away')); });   // rinviata: stesse squadre entro 2 giorni
  const out = e ? +e.id : null; espnOfFm.set(id, out); return out;
}
async function detailsFor(id) {
  const ev = id > 1e8 ? id : await findEvent(id); if (!ev) return null;
  const j = await details(ev); if (!j) return null;
  if (id !== ev) { j.general.matchId = String(id); j.content.lineup.matchId = id; }   // partita in pagina con id FotMob: resta il suo id
  return j;
}

// ---------- fetch con ripiego ----------
export function withEspn(baseFetch) {
  base = baseFetch;
  let down = null;
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  return async (u, o = {}) => {
    const url = String(u), m = url.match(/\/api\/data\/(leagues|matchDetails|matchOdds)\?(.*)$/);
    if (!m || process.env.ESPN_NO === '1' || /^https?:\/\/(?!www\.fotmob\.com)/.test(url)) return baseFetch(u, o);
    const q = new URLSearchParams(m[2]), kind = m[1], id = +(kind === 'leagues' ? q.get('id') : q.get('matchId'));
    if (!(kind !== 'leagues' && id > 1e8) && !down) {
      try {
        const r = await baseFetch(u, o);
        if (r.status !== 401 && r.status !== 403) return r;
        down = 'FotMob ' + r.status;
      } catch (e) { down = 'FotMob non raggiungibile (' + String(e.message || e).slice(0, 60) + ')'; }
      log(`${down}: da qui in avanti i dati arrivano da ESPN`);
    }
    try {
      const obj = kind === 'leagues' ? await leagues(id) : kind === 'matchOdds' ? await odds(id) : await detailsFor(id);
      return obj ? json(obj) : json({ error: 'non trovata su ESPN' }, 404);
    } catch (e) { log(`${kind} ${id}: ${String(e.message || e).slice(0, 160)}`); return json({ error: String(e.message || e) }, 502); }
  };
}
