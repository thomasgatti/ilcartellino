// Sezione EXTRA: big match dei grandi campionati esteri e delle coppe nazionali (più le partite scelte dall'utente),
// con tris di ammoniti (modello Serie A FotMob riallenato sul campionato del paese) e angoli previsti per squadra
// (regressione di Poisson su angoli, tiri, tocchi in area, xG e possesso delle ultime 10 gare di campionato).
// Scrive data.json → extra = { updated, matches: [...], storico: [...] }. Gira dopo cloud/giornata.mjs nel workflow.
// Uso: node cloud/extra.mjs [archivio fotmob] [archivio extra]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { loadLib } from './lib_node.mjs';
import { makeTagger } from './etichette.mjs';
import { CARTELLINI_V } from './espn_fm.mjs';
import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';

const HIST = process.argv[2] || 'dati/fotmob', XDIR = process.argv[3] || 'dati/extra';
const DATA = 'bot/webapp/data.json', CFG = 'bot/webapp/extra_scelte.json';
const hour = 3600, day = 86400;
const now = (process.env.CARTELLINO_ORA ? Date.parse(process.env.CARTELLINO_ORA) : Date.now()) / 1000;
const FORCE = process.env.EXTRA_FORZA === '1';

// competizioni: campionati (con classifica) e coppe nazionali
const COMPS = {
  47: ['Premier League', 'ENG'], 87: ['LaLiga', 'ESP'], 54: ['Bundesliga', 'GER'], 53: ['Ligue 1', 'FRA'],
  132: ['FA Cup', 'ENG'], 133: ['EFL Cup', 'ENG'], 138: ['Copa del Rey', 'ESP'], 209: ['DFB Pokal', 'GER'], 134: ['Coupe de France', 'FRA'], 141: ['Coppa Italia', 'ITA'],
};
const LEAGUE_OF = { ENG: 47, ESP: 87, GER: 54, FRA: 53, ITA: 55 };
const DERBY = [['Real Madrid', 'Barcelona'], ['Real Madrid', 'Atlético Madrid'], ['Barcelona', 'Atlético Madrid'], ['Sevilla', 'Real Betis'], ['Athletic Club', 'Real Sociedad'],
  ['Barcelona', 'Espanyol'], ['Valencia', 'Villarreal'], ['Liverpool', 'Everton'], ['Manchester United', 'Manchester City'], ['Arsenal', 'Tottenham Hotspur'],
  ['Liverpool', 'Manchester United'], ['Arsenal', 'Chelsea'], ['Chelsea', 'Tottenham Hotspur'], ['Liverpool', 'Manchester City'], ['Newcastle United', 'Sunderland'],
  ['Borussia Dortmund', 'Bayern München'], ['Borussia Dortmund', 'Schalke 04'], ['Hamburger SV', 'Werder Bremen'], ['1. FC Köln', 'Borussia Mönchengladbach'],
  ['Paris Saint-Germain', 'Marseille'], ['Lyon', 'Saint-Étienne'], ['Nice', 'Monaco'], ['Lens', 'Lille'],
  ['Inter', 'AC Milan'], ['Juventus', 'Torino'], ['Roma', 'Lazio'], ['Inter', 'Juventus'], ['Genoa', 'Sampdoria'], ['Napoli', 'Roma']];
const TOP = 7, MAX_AUTO = 8, AHEAD = 14 * day;
// Big Six: tutti gli scontri diretti inglesi (campionato e coppe) hanno un posto garantito.
// Non sono automaticamente derby: il flag derby mantiene il significato precedente.
const BIG_SIX = new Set([9825, 8455, 8650, 8456, 10260, 8586]);
const BIG_SIX_NAMES = new Set(['arsenal', 'chelsea', 'liverpool', 'manchester city', 'manchester united', 'tottenham hotspur', 'tottenham', 'man city', 'man united', 'man utd', 'spurs']);
const bigSixTeam = t => BIG_SIX.has(+t?.id) || BIG_SIX_NAMES.has(String(t?.name || '').toLowerCase().trim().replace(/\s+fc$/, ''));
const isBigSix = (country, h, a) => country === 'ENG' && bigSixTeam(h) && bigSixTeam(a);
const SELECTION_VERSION = 2;

const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const data = read(DATA);
const cfg = fs.existsSync(CFG) ? read(CFG) : { aggiunte: [], escluse: [] };
const ex = data.extra ||= { updated: 0, matches: [], storico: [] };
ex.storico ||= [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => { for (let k = 0; k < 4; k++) { try { const r = await fetch(u); if (r.status === 200) return await r.json(); if (r.status === 429) await sleep(4000); } catch {} await sleep(800); } return null; };
const short = n => { const w = String(n || '').trim().split(/\s+/); return w.length > 1 ? w[0][0] + '. ' + w.slice(1).join(' ') : w[0]; };

// --- quando ricalcolare: ogni 3 ore, oppure se una partita inizia entro 2 ore senza formazioni ufficiali, oppure se c'è un esito da archiviare
const due = ex.matches.some(m => (m.ko > now && m.ko - now < 2 * hour && !m.uff) || now > m.ko + 2.5 * hour) || !!process.env.EXTRA_RIFAI
  || ex.storico.some(r => r.ko >= Date.UTC(2026, 11, 1) / 1000 && (r.cv || 0) < CARTELLINI_V);   // 10/12: esiti da rileggere (cartellini ESPN)
if (!FORCE && ex.selectionVersion === SELECTION_VERSION && now - (ex.updated || 0) < 3 * hour && !due) { console.log('EXTRA: niente da fare'); process.exit(0); }

loadLib(['fotmob_scrape.js', 'fm_model.js', 'field_lineups.js']);
const loadGz = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const archive = (dir, lg) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.startsWith(lg + '_') && f.endsWith('.json.gz')).flatMap(f => Object.values(loadGz(path.join(dir, f)))) : [];

// --- 1. esiti delle partite finite
// 17/11 (revisione ChatGPT): ogni partita in un try a sé (una scheda difettosa non ferma le altre); si archivia solo un tabellino
// completo (due squadre, due punteggi, cronaca degli eventi, statistiche giocatori), altrimenti si riprova al giro dopo;
// i cartellini si attribuiscono per ID FotMob (nome preso da playerStats, lato dall'evento), i cambi anche per lato;
// un rinvio non cancella la partita: se FotMob dà una nuova data la si aggiorna, senza risposta si aspetta;
// nelle 48 ore dopo la fine si rilegge il tabellino e si aggiorna l'esito se FotMob ha corretto i cartellini.
function esito(m, j) {
  const st = j?.header?.status, H = j?.header?.teams, ev = j?.content?.matchFacts?.events?.events, ps = Object.values(j?.content?.playerStats || {});
  if (!st?.finished || H?.length !== 2 || !H.every(t => Number.isFinite(t.score)) || !Array.isArray(ev) || ps.length < 22) return null;
  const names = {}; for (const p of ps) if (p?.id) names[p.id] = short(p.name);
  const cards = ev.filter(e => e.type === 'Card' && ['Yellow', 'YellowRed', 'Red'].includes(e.card) && names[e.player?.id])
    .map(e => [e.time, names[e.player.id], e.card === 'Red' ? 'R' : e.card === 'YellowRed' ? 'GR' : 'G', e.isHome ? 'h' : 'a', e.player.id]);
  const subs = {}, subsLato = { h: {}, a: {} };
  for (const e of ev.filter(e => e.type === 'Substitution' && e.swap?.length === 2)) {
    const out = names[e.swap[1].id] || short(e.swap[1].name), inn = names[e.swap[0].id] || short(e.swap[0].name);
    subs[out] = inn; subsLato[e.isHome ? 'h' : 'a'][out] = inn;
  }
  const corners = (j.content?.stats?.Periods?.All?.stats || []).flatMap(g => g.stats || []).find(s => s.key === 'corners')?.stats;
  return { id: m.id, comp: m.comp, h: m.h, a: m.a, hc: m.hc, ac: m.ac, ko: m.ko, finale: `${H[0].score}-${H[1].score}`, tris: m.tris, ...(m.rifatto ? { rifatto: 1 } : {}),
    angoli_prev: m.corners ? [m.corners.h.mu, m.corners.a.mu] : m.angoli_prev ?? null,
    lati: m.pl ? Object.fromEntries(Object.entries(m.pl.reduce((o, r) => ((o[r[0]] ||= new Set()).add(r[1]), o), {})).map(([n, v]) => [n, [...v]])) : m.lati,
    ammoniti: cards, sostituzioni: subs, sost_lato: subsLato, angoli: Array.isArray(corners) && corners.every(Number.isFinite) ? corners : null,
    ...(j.general?.fonte === 'espn' ? { cv: CARTELLINI_V } : {}) };
}
// 3/12: EXTRA_RIFAI=id,id ricalcola partite già iniziate o finite sulle formazioni ufficiali (titolari veri), come se il ricalcolo
// fosse arrivato prima del via (2/12 il ripiego ESPN è andato online dopo il fischio d'inizio). In questo giro non si archiviano.
const RIFAI = new Set(String(process.env.EXTRA_RIFAI || '').split(/[ ,]+/).filter(Boolean).map(Number));
const appena = new Set();   // archiviate in questo giro: la rilettura parte dal giro dopo
for (const m of [...ex.matches]) {
  if (now < m.ko + 2.5 * hour || RIFAI.has(m.id)) continue;
  try {
    const j = await get('/api/data/matchDetails?matchId=' + m.id), st = j?.header?.status;
    if (!j) { console.log('EXTRA: nessuna risposta per', m.h, m.a, '(riprovo)'); continue; }
    if (st?.cancelled || st?.awarded) { ex.matches = ex.matches.filter(x => x.id !== m.id); console.log('EXTRA tolta (annullata o a tavolino)', m.h, m.a); continue; }
    if (!st?.finished) {
      const nuovo = Date.parse(j.general?.matchTimeUTCDate) / 1000;
      if (Number.isFinite(nuovo) && nuovo > m.ko + hour && !st?.started) { console.log('EXTRA rinviata', m.h, m.a, '→', new Date(nuovo * 1000).toISOString()); m.ko = nuovo; m.rinviata = 1; continue; }   // rinviata: tenuta anche se il calendario non la riporta ancora
      if (now > m.ko + 7 * day) { ex.matches = ex.matches.filter(x => x.id !== m.id); console.log('::warning title=EXTRA tolta senza esito::' + `${m.h}-${m.a}: dopo 7 giorni nessun risultato`); }
      continue;
    }
    const r = esito(m, j);
    if (!r) { console.log('EXTRA: tabellino incompleto per', m.h, m.a, '(riprovo)'); if (now > m.ko + 7 * day) { ex.matches = ex.matches.filter(x => x.id !== m.id); console.log('::warning title=EXTRA tolta senza esito::' + `${m.h}-${m.a}: tabellino incompleto per 7 giorni`); } continue; }
    r.archiviato = Math.round(now); appena.add(m.id);
    ex.storico = [r, ...ex.storico.filter(x => x.id !== m.id)];
    ex.matches = ex.matches.filter(x => x.id !== m.id);
    console.log('EXTRA archiviata', m.h, m.a, r.finale, 'cartellini', r.ammoniti.length);
  } catch (e) { console.log('::warning title=EXTRA esito::' + `${m.h}-${m.a}: ${String(e.message || e).slice(0, 150)}`); }
}
// Correzioni di FotMob nelle 48 ore dopo l'archiviazione (o dopo il via per gli esiti senza `archiviato`), dal giro successivo.
// Si confrontano punteggio, cartellini, cambi e angoli. Se la nuova risposta ha la cronaca vuota mentre l'esito ne aveva una,
// la si applica solo se si ripete uguale al giro dopo (una risposta vuota passeggera non azzera un esito valido).
// 10/12: in più, una volta, gli esiti dal 1/12 letti con la vecchia lettura ESPN dei cartellini (rigori segnati scambiati per rossi).
const vecchiaLettura = r => r.ko >= Date.UTC(2026, 11, 1) / 1000 && (r.cv || 0) < CARTELLINI_V;
for (const r of ex.storico.filter(r => !appena.has(r.id) && (now < (r.archiviato || r.ko) + 2 * day || vecchiaLettura(r)))) {
  try {
    const j = await get('/api/data/matchDetails?matchId=' + r.id), n = j && esito(r, j); if (!n) continue;
    if (j.general?.fonte === 'espn' || vecchiaLettura(r)) r.cv = CARTELLINI_V;
    const firma = x => JSON.stringify([x.finale, x.ammoniti, x.sost_lato || x.sostituzioni, x.angoli]);
    if (firma(n) === firma(r)) { delete r.in_attesa; continue; }
    const svuota = !n.ammoniti.length && !Object.keys(n.sostituzioni).length && (r.ammoniti.length || Object.keys(r.sostituzioni || {}).length);
    if (svuota && r.in_attesa !== firma(n)) { r.in_attesa = firma(n); console.log('EXTRA: cronaca vuota per', r.h, r.a, '(aspetto conferma al giro dopo)'); continue; }
    delete r.in_attesa;
    Object.assign(r, { finale: n.finale, ammoniti: n.ammoniti, sostituzioni: n.sostituzioni, sost_lato: n.sost_lato, angoli: n.angoli ?? r.angoli, corretto: Math.round(now) });
    console.log('EXTRA esito corretto da FotMob', r.h, r.a);
  } catch (e) { console.log('::warning title=EXTRA rilettura::' + `${r.h}-${r.a}: ${String(e.message || e).slice(0, 150)}`); }
}
ex.storico = ex.storico.slice(0, 150);

// --- 2. calendario e classifiche
const comps = {};
for (const id of Object.keys(COMPS).concat(['55'])) { comps[id] = await get('/api/data/leagues?id=' + id); await sleep(150); }
const rank = {};   // id squadra → posizione nel suo campionato
for (const lg of [47, 87, 54, 53, 55]) {
  const t = comps[lg]?.table?.[0]?.data; const rows = t?.table?.all || t?.tables?.flatMap(x => x.table?.all || []) || [];
  for (const r of rows) rank[r.id] = r.idx;
}
const isDerby = (a, b) => DERBY.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
const cand = [];
for (const [cid, [cname, country]] of Object.entries(COMPS)) {
  for (const f of comps[cid]?.fixtures?.allMatches || []) {
    const ko = Date.parse(f.status?.utcTime) / 1000;
    if (!(ko > now) || ko > now + AHEAD || f.status?.cancelled) continue;
    const rh = rank[f.home?.id] ?? 99, ra = rank[f.away?.id] ?? 99, derby = isDerby(f.home?.name, f.away?.name);
    const chosen = (cfg.aggiunte || []).includes(+f.id);
    if (!chosen && (cfg.escluse || []).includes(+f.id)) continue;
    const bigSix = isBigSix(country, f.home, f.away);
    if (chosen || bigSix || derby || (rh <= TOP && ra <= TOP)) cand.push({ id: +f.id, comp: cname, cid: +cid, country, ko, h: f.home.name, a: f.away.name, hid: f.home.id, aid: f.away.id, derby, chosen, bigSix, score: rh + ra - (derby ? 6 : 0) });
  }
}
const CID = Object.fromEntries(Object.entries(COMPS).map(([cid, [cname, country]]) => [cname, [+cid, country]]));
for (const m of ex.matches.filter(m => RIFAI.has(m.id) && CID[m.comp]))
  cand.push({ id: m.id, comp: m.comp, cid: CID[m.comp][0], country: CID[m.comp][1], ko: m.ko, h: m.h, a: m.a, hid: m.hid, aid: m.aid, derby: !!m.derby, chosen: true, rifai: true, hc: m.hc, ac: m.ac, score: -99 });
for (const r of ex.storico.filter(r => RIFAI.has(r.id) && CID[r.comp] && !ex.matches.some(m => m.id === r.id))) {
  const T = (await get('/api/data/matchDetails?matchId=' + r.id))?.header?.teams; if (T?.length !== 2) { console.log('EXTRA: nessuna scheda per', r.h, r.a); continue; }
  cand.push({ id: r.id, comp: r.comp, cid: CID[r.comp][0], country: CID[r.comp][1], ko: r.ko, h: r.h, a: r.a, hid: T[0].id, aid: T[1].id, derby: false, chosen: true, rifai: true, storico: true, score: -99 });
}
cand.sort((a, b) => b.chosen - a.chosen || a.score - b.score);
// Le scelte manuali e gli scontri Big Six non consumano gli otto posti ordinari.
const picked = [...cand.filter(c => c.chosen || c.bigSix), ...cand.filter(c => !c.chosen && !c.bigSix).slice(0, MAX_AUTO)].sort((a, b) => a.ko - b.ko);
console.log('EXTRA partite:', picked.map(c => `${c.h}-${c.a} (${c.comp})`).join(', ') || 'nessuna');

// --- 3. modelli per paese
let tagger = null;
const LINES = [2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
function cornerModel(lg) {
  const ms = archive(XDIR, lg).filter(m => ['angoli', 'tiri', 'tocchi_area', 'xg', 'possesso'].every(k => m.t?.[k])).sort((a, b) => a.ts - b.ts);
  const K = ['angoli', 'tiri', 'tocchi_area', 'xg', 'possesso'], hist = {}, lgH = [], rowsH = [], rowsA = [];
  const avg = (H, k, i) => H.reduce((s, x) => s + x[k][i], 0) / H.length;
  const feats = (th, ta) => { const Hh = (hist[th] || []).slice(-10), Ha = (hist[ta] || []).slice(-10); if (Hh.length < 3 || Ha.length < 3 || lgH.length < 100) return null;
    const L = lgH.slice(-380), lh = L.reduce((s, x) => s + x[0], 0) / L.length, la = L.reduce((s, x) => s + x[1], 0) / L.length, lx = v => Math.log(Math.max(v, .05));
    const side = (A, B, lgm) => [1, lx(lgm), lx(avg(A, 'angoli', 0)), lx(avg(B, 'angoli', 1)), lx(avg(A, 'tiri', 0)), lx(avg(B, 'tiri', 1)), lx(avg(A, 'tocchi_area', 0)), lx(avg(B, 'tocchi_area', 1)),
      lx(avg(A, 'xg', 0)), lx(avg(B, 'xg', 1)), lx(avg(A, 'possesso', 0)), lx(avg(B, 'possesso', 0))];
    return [side(Hh, Ha, lh), side(Ha, Hh, la)]; };
  for (const m of ms) {
    const f = feats(m.h[0], m.a[0]); if (f) { rowsH.push([f[0], m.t.angoli[0]]); rowsA.push([f[1], m.t.angoli[1]]); }
    for (const [team, o] of [[m.h[0], 0], [m.a[0], 1]]) (hist[team] ||= []).push(Object.fromEntries(K.map(k => [k, [m.t[k][o], m.t[k][1 - o]]])));
    lgH.push(m.t.angoli);
  }
  const fit = rows => { const k = rows[0][0].length; let b = new Array(k).fill(0); b[0] = Math.log(rows.reduce((s, r) => s + r[1], 0) / rows.length);
    for (let it = 0; it < 40; it++) { const Hm = Array.from({ length: k }, () => new Array(k).fill(0)), g = new Array(k).fill(0);
      for (const [x, y] of rows) { const mu = Math.exp(x.reduce((s, v, i) => s + v * b[i], 0)); for (let i = 0; i < k; i++) { g[i] += (y - mu) * x[i]; for (let c = 0; c < k; c++) Hm[i][c] += mu * x[i] * x[c]; } }
      for (let i = 1; i < k; i++) { Hm[i][i] += 1; g[i] -= b[i]; }
      const A = Hm.map((r, i) => [...r, g[i]]); for (let i = 0; i < k; i++) { let mx = i; for (let r = i + 1; r < k; r++) if (Math.abs(A[r][i]) > Math.abs(A[mx][i])) mx = r; [A[i], A[mx]] = [A[mx], A[i]];
        for (let r = 0; r < k; r++) if (r !== i) { const q = A[r][i] / A[i][i]; for (let c = i; c <= k; c++) A[r][c] -= q * A[i][c]; } }
      const step = A.map((r, i) => r[k] / r[i]); b = b.map((v, i) => v + step[i]); if (Math.max(...step.map(Math.abs)) < 1e-7) break; }
    // dispersione (binomiale negativa): var = mu + mu^2 / r
    let num = 0, den = 0; for (const [x, y] of rows) { const mu = Math.exp(x.reduce((s, v, i) => s + v * b[i], 0)); num += mu * mu; den += (y - mu) ** 2 - mu; }
    return { b, r: den > 0 ? num / den : 50 }; };
  if (rowsH.length < 300) return null;
  const MH = fit(rowsH), MA = fit(rowsA);
  return (th, ta) => { const f = feats(th, ta); if (!f) return null; return { h: [Math.exp(f[0].reduce((s, v, i) => s + v * MH.b[i], 0)), MH.r], a: [Math.exp(f[1].reduce((s, v, i) => s + v * MA.b[i], 0)), MA.r] }; };
}
const nbPmf = (mu, r, n = 30) => { const p = r / (r + mu), out = [Math.pow(p, r)]; for (let k = 1; k <= n; k++) out.push(out[k - 1] * (k - 1 + r) / k * (1 - p)); return out; };
const cornerOut = c => {
  if (!c) return null;
  const ph = nbPmf(...c.h), pa = nbPmf(...c.a), over = pm => LINES.map(L => +(1 - pm.slice(0, Math.floor(L) + 1).reduce((s, x) => s + x, 0)).toFixed(3));
  let hw = 0, dr = 0; for (let i = 0; i < ph.length; i++) for (let k = 0; k < pa.length; k++) { if (i > k) hw += ph[i] * pa[k]; else if (i === k) dr += ph[i] * pa[k]; }
  return { h: { mu: +c.h[0].toFixed(2), o: over(ph) }, a: { mu: +c.a[0].toFixed(2), o: over(pa) }, piu_casa: +hw.toFixed(3), pari: +dr.toFixed(3), linee: LINES };
};

// --- 4. previsioni
// 16/12: Coppa Italia fra due squadre di Serie A → modello completo della Serie A (cloud/coppa_sa.mjs, lo stesso di giornata.mjs:
// avversario diretto, testa calda, contesto quote, etichette). Le altre partite restano sul modello per paese.
const serieA = new Set(); { const t = comps[55]?.table?.[0]?.data; for (const r of t?.table?.all || t?.tables?.flatMap(x => x.table?.all || []) || []) serieA.add(+r.id); }
const coppaSA = picked.filter(c => c.comp === 'Coppa Italia' && serieA.has(+c.hid) && serieA.has(+c.aid));
const SA = {};
if (coppaSA.length) try {
  const txt = execFileSync('node', [path.join(path.dirname(fileURLToPath(import.meta.url)), "coppa_sa.mjs"), coppaSA.map(c => c.id).join(','), HIST],
    { encoding: 'utf8', timeout: 6 * 60e3, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'inherit'] });
  const line = txt.split('\n').reverse().find(l => l.startsWith('COPPA_SA '));
  for (const m of JSON.parse(line.slice(9))) if (m.pl?.length) SA[m.id] = m;
  console.log('EXTRA modello Serie A:', coppaSA.map(c => `${c.h}-${c.a}${SA[c.id] ? '' : ' (non riuscito)'}`).join(', '));
} catch (e) { console.log('::warning title=EXTRA Coppa Italia::modello Serie A non riuscito, resta il modello per paese: ' + String(e.message || e).slice(0, 160)); }
// tris come lo sceglie la pagina (template.html: slotP, combos, jointK, parità): 2 + 1, regola del sostituto, prime 7 per squadra
const SUBQ = data.subq || { D: 0.019, M: 0.042, F: 0.039 };
function trisPagina(pl) {
  const slot = r => { const p = r[2], st = r[6] ?? 100, q = SUBQ[r[3]] ?? 0.03; return st >= 100 ? 1 - (1 - p) * (1 - q) : p + Math.max(0, st / 100 - p) * q; };
  const ps = pl.map(r => ({ r, p: slot(r) })).sort((a, b) => b.p - a.p), res = [];
  for (const two of ['h', 'a']) {
    const A = ps.filter(x => x.r[1] === two).slice(0, 7), B = ps.filter(x => x.r[1] !== two).slice(0, 7);
    for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) for (const b of B) res.push({ t: [A[i], A[j], b].sort((x, y) => y.p - x.p), p3: A[i].p * A[j].p * b.p * 1.16, two });
  }
  res.sort((a, b) => b.p3 - a.p3); if (!res.length) return [];
  const E = sd => ps.filter(x => x.r[1] === sd).reduce((a, x) => a + x.p, 0), alt = res.find(c => c.two !== res[0].two);
  const best = alt && alt.p3 >= res[0].p3 * .95 && E(alt.two) > E(res[0].two) ? alt : res[0];
  return best.t.map(({ r, p }) => ({ n: r[0], s: r[1], p: +p.toFixed(4), r: r[3], num: r[4] }));
}
const CAMPO = path.join(path.dirname(DATA), 'lineups_extra.txt');
const campo = new Map(fs.existsSync(CAMPO) ? fs.readFileSync(CAMPO, 'utf8').split(/\r?\n/).filter(Boolean).map(l => [+l.split('|')[0], l]) : []);
const byCountry = {}; for (const c of picked) (byCountry[c.country] ||= []).push(c);
const out = [];
for (const [country, list] of Object.entries(byCountry)) {
  const lg = LEAGUE_OF[country];
  const ms = archive(HIST, lg).filter(m => m.pl?.length > 20 && m.ts < now);
  window.__FMM = Object.fromEntries(ms.map(m => [m.id, m])); fmBuild();
  const seasons = [...new Set(window.__ROWS.map(d => d.season))].sort();
  // + divario di forza con il segno (Elo del campionato, casa +60): la sfavorita prende più gialli di quanto dicono le sole variabili di squadra.
  // Studio 12/11 (ricerca/nazionali/sfavorita_campionati.mjs, test per stagione): log loss Premier −0,00068, LaLiga −0,00040, Bundesliga −0,00023,
  // Ligue 1 −0,00043, Serie A −0,00097 con questo modello (nel modello Serie A di produzione invece non aggiunge nulla: c'è già forza_ruolo).
  const ELO = {}, GAP = {};
  for (const m of [...ms].filter(m => m.ts && m.hs != null).sort((a, b) => a.ts - b.ts)) { const eh = ELO[m.h[0]] ?? 1500, ea = ELO[m.a[0]] ?? 1500; GAP[m.id] = ea - eh - 60;
    const e = 1 / (1 + 10 ** ((ea - eh - 60) / 400)), r = m.hs > m.as ? 1 : m.hs === m.as ? .5 : 0; ELO[m.h[0]] = eh + 20 * (r - e); ELO[m.a[0]] = ea - 20 * (r - e); }
  const sg = d => (d.home ? 1 : -1) * (GAP[d.mid] ?? globalThis.__CURGAP ?? 0) / 100;
  const G = fmGroups(window.__ROWS), FS = [...G.filter(g => ['base', 'lega', 'squadre', 'duelli'].includes(g[0])).flatMap(g => g[1]), d => Math.max(0, sg(d)), d => Math.max(0, -sg(d))];
  const fin = { model: fitLogit(window.__ROWS.filter(d => seasons.slice(0, -1).includes(d.season)), FS) };
  const cm = cornerModel(lg);
  for (const c of list) {
    const old = ex.matches.find(m => m.id === c.id);
    let pl = [], lt = null, ref = null; const tags = {};
    try {
      globalThis.__CURGAP = (ELO[c.aid] ?? 1500) - (ELO[c.hid] ?? 1500) - 60;   // squadre di altri campionati (coppe): 1500
      const r = await fmPredictMatch(c.id, fin.model);
      lt = r.lineupType || null; ref = r.ref || null;
      const num = {}; const j = await get('/api/data/matchDetails?matchId=' + c.id);
      for (const T of [j?.content?.lineup?.homeTeam, j?.content?.lineup?.awayTeam]) for (const p of [...(T?.starters || []), ...(T?.subs || [])]) num[p.id] = p.shirtNumber;
      const tc = j?.general?.teamColors?.lightMode; if (tc) { c.hc = [tc.home, '#ffffff']; c.ac = [tc.away, '#ffffff']; }
      pl = r.out.filter(x => x.st).map(x => [short(x.name), x.side ? 'h' : 'a', +x.p.toFixed(4), x.role, num[x.id] ?? null]).sort((a, b) => b[2] - a[2]);
      // etichette (ex di turno, gialli contro l'avversaria, rientro da squalifica, testa calda) dall'archivio di tutti i campionati
      tagger ??= makeTagger(fs.readdirSync(HIST).filter(f => f.endsWith('.json.gz')).flatMap(f => Object.values(loadGz(path.join(HIST, f)))));
      for (const x of r.out.filter(x => x.st)) {
        const t = tagger(+x.id, +(x.side ? c.hid : c.aid), +(x.side ? c.aid : c.hid), x.side ? c.a : c.h, c.ko, true);
        if (t.length) tags[short(x.name)] = t;
      }
    } catch (e) { console.log('EXTRA senza formazioni', c.h, c.a, String(e).slice(0, 80)); }
    // Coppa Italia fra squadre di Serie A: righe del modello completo [nome, lato, p, ruolo, numero, avversario diretto, titolare %]
    const sa = SA[c.id];
    if (sa) {
      const j = await get('/api/data/matchDetails?matchId=' + c.id), numN = {};
      for (const T of [j?.content?.lineup?.homeTeam, j?.content?.lineup?.awayTeam]) for (const p of [...(T?.starters || []), ...(T?.subs || [])]) numN[short(p.name)] = p.shirtNumber;
      const nomi = sa.pl.map(r => r[0]), vsN = v => { const s = short(v); if (!v || nomi.includes(s)) return s || '';
        const cg = s.replace(/^\S+\.\s/, ''), hit = nomi.filter(n => n.replace(/^\S+\.\s/, '') === cg); return hit.length === 1 ? hit[0] : s; };
      pl = sa.pl.map(r => [r[0], r[1], r[4], r[2], numN[r[0]] ?? null, vsN(r[5]), r[6]]).sort((a, b) => b[2] - a[2]);
      for (const r of sa.pl) if (r[8]?.length) tags[r[0]] = [...new Set([...(tags[r[0]] || []), ...r[8]])];
      lt = sa.lt || lt;
    }
    const tris = pl.length ? trisPagina(pl) : [];
    if (!pl.length) lt = null;           // FotMob segna 'standard' anche quando non ci sono ancora titolari
    // 3/12: formazione in campo anche per gli EXTRA (lineups_extra.txt → m.lu in build.py), come per Serie A e Champions
    if (pl.length) try { const line = globalThis.fieldExport(await globalThis.fieldLineups([c.id])); if (line) campo.set(c.id, line); } catch {}
    const uff = lt === 'standard' ? 1 : 0;
    // 1X2 dalle quote FotMob (bet365, senza margine), come per Serie A e Champions
    let odds = old?.odds || null;
    const oj = await get('/api/data/matchOdds?matchId=' + c.id + '&ccode3=ESP');
    const r1 = (oj?.odds?.oddsTabMarkets || []).flatMap(x => x.markets || []).find(x => x.headerTranslationKey === 'who_will_win');
    if (r1?.selections?.length === 3) { const q = r1.selections.map(x => 1 / +x.oddsDecimal), t = q.reduce((a, b) => a + b, 0); odds = `${Math.round(q[0] / t * 100)}/${Math.round(q[2] / t * 100)}`; }
    const lgAvg = ms.slice(-380).reduce((a, m) => a + (m.cards || []).length, 0) / Math.max(1, ms.slice(-380).length);
    // partita già archiviata: si aggiorna solo il tris nello storico (titolari ufficiali), segnato come ricalcolato dopo il via
    if (c.storico) {
      const r = ex.storico.find(x => x.id === c.id);
      if (r && uff && tris.length === 3) { r.tris_prima = r.tris_prima || r.tris; r.tris = tris; r.rifatto = 1;
        r.lati = Object.fromEntries(Object.entries(pl.reduce((o, x) => ((o[x[0]] ||= new Set()).add(x[1]), o), {})).map(([n, v]) => [n, [...v]]));
        console.log('EXTRA ricalcolata sulle ufficiali (storico)', c.h, c.a, tris.map(t => t.n).join(', '), '— prima:', r.tris_prima.map(t => t.n).join(', ')); }
      else console.log('EXTRA: ricalcolo non riuscito per', c.h, c.a, 'formazione', lt);
      continue;
    }
    out.push({ id: c.id, comp: c.comp, ko: c.ko, h: c.h, a: c.a, hid: c.hid, aid: c.aid, hc: c.hc || old?.hc || null, ac: c.ac || old?.ac || null, derby: c.derby ? 1 : 0, scelta: c.chosen ? 1 : 0, ...(sa ? { modello: 'serie_a' } : {}), lt, uff, ref, odds, lgAvg,
      tags: Object.keys(tags).length ? tags : old?.tags || {}, tris: tris.length ? tris : old?.tris || [], ...(c.rifai && uff ? { rifatto: 1 } : old?.rifatto ? { rifatto: 1 } : {}), pl: pl.length ? pl.slice(0, 22) : old?.pl || [], corners: cornerOut(cm && cm(c.hid, c.aid)) || old?.corners || null });
  }
}
// linea cartellini stimata (come in giornata.mjs): media cartellini del campionato × √(somma probabilità titolari / media delle partite EXTRA)
const sumP = m => (m.pl || []).reduce((a, p) => a + p[2], 0), withPl = out.filter(m => m.pl?.length >= 20), meanP = withPl.reduce((a, m) => a + sumP(m), 0) / Math.max(1, withPl.length);
for (const m of out) {
  const lambda = m.lgAvg * (m.pl?.length >= 20 && meanP ? Math.sqrt(sumP(m) / meanP) : 1); delete m.lgAvg;
  if (!(lambda > 0)) continue;
  let k = 0, term = Math.exp(-lambda), cdf = term; while (cdf < .5) { k++; term *= lambda / k; cdf += term; }
  m.line = (k + .5).toFixed(1).replace('.', ','); m.line_est = 1;
}
// arbitro: cartellini e gialli a gara in tutto l'archivio
if (out.some(m => m.ref)) {
  const all = fs.readdirSync(HIST).filter(f => f.endsWith('.json.gz')).flatMap(f => Object.values(loadGz(path.join(HIST, f))));
  const nrm = n => String(n).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}]/gu, '');
  for (const m of out.filter(m => m.ref)) {
    const g = all.filter(x => x.ref?.[1] && nrm(x.ref[1]) === nrm(m.ref) && x.ts < m.ko); if (!g.length) continue;
    const c = g.reduce((a, x) => a + (x.cards || []).length, 0), y = g.reduce((a, x) => a + (x.cards || []).filter(k => k[2] !== 'Red').length, 0), d = v => v.toFixed(1).replace('.', ',');
    m.refnote = `${d(c / g.length)} cartellini/gara · ${d(y / g.length)} gialli · ${g.length} gare in archivio`;
  }
}
// 17/11: non perdere partite già pubblicate. Una partita iniziata resta finché il passo 1 non la archivia (o la toglie se annullata);
// se il calendario della sua competizione non è arrivato, resta anche quella futura, con la stima di prima.
const feedOk = new Set(Object.entries(COMPS).filter(([cid]) => Array.isArray(comps[cid]?.fixtures?.allMatches)).map(([, [cname]]) => cname));
const outIds = new Set(out.map(m => m.id)), tenute = [];
for (const m of ex.matches) if (!outIds.has(m.id) && (m.ko <= now || m.rinviata || (!feedOk.has(m.comp) && m.ko <= now + AHEAD))) { out.push(m); tenute.push(`${m.h}-${m.a}`); }
// una rinviata che il calendario riporta di nuovo torna una partita normale (la sua scheda nuova sostituisce quella vecchia)
if (tenute.length) console.log('EXTRA tenute dal giro precedente:', tenute.join(', '));
const nessunCalendario = feedOk.size === 0;
if (nessunCalendario) console.log('::warning title=EXTRA senza calendari::nessun calendario FotMob arrivato; partite tenute dal giro precedente');
ex.matches = out.sort((a, b) => a.ko - b.ko);
if (feedOk.has('Premier League')) ex.selectionVersion = SELECTION_VERSION;
if (!nessunCalendario) ex.updated = Math.round(now);   // senza calendari non conta come aggiornamento: il giro dopo riprova
fs.writeFileSync(DATA, JSON.stringify(data));
const vivi = new Set(ex.matches.map(m => m.id));
fs.writeFileSync(CAMPO, [...campo].filter(([id]) => vivi.has(id)).map(([, l]) => l).join('\n') + '\n');
console.log('EXTRA aggiornata:', ex.matches.length, 'partite,', ex.storico.length, 'nello storico');
