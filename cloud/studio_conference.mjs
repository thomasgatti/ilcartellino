// Studio «over 14,5 angoli» sulle partite di Conference League di un giorno (17/12/2026), su richiesta del proprietario.
// Il modello degli Angoli (cloud/angoli_modello.mjs) sulla Conference falliva (RUNBOOK 18/11): le squadre avevano poche gare in archivio.
// Qui la storia di ogni squadra arriva da ESPN (campionato + Conference di questa stagione), con le sole variabili che ESPN ha:
// angoli, tiri, possesso (variante 3). Coefficienti allenati sull'archivio FotMob dei club (dati/extra), soglia 15 angoli.
// 1) ESPN: partite di oggi, campionato di ogni squadra, calendari, tabellini   2) prova del modello sulle giornate di Conference già giocate
// 3) stime di oggi   4) quote over 14,5 (OddsPapi, chiave degli angoli, poche richieste).  Uscita: log + studio/report.json
import fs from 'node:fs';
import { loadExtra, walk, train } from './angoli_modello.mjs';

const S = 'https://site.api.espn.com/apis/site/v2/sports/soccer/', CONF = 'uefa.europa.conf';
const DAY = process.env.GIORNO || '20261217', SOGLIA = +(process.env.SOGLIA || 15), OUT = 'studio';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function j(u) { for (let k = 0; k < 3; k++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.json(); if (r.status === 404 || r.status === 400) return null; } catch {} await sleep(800 * (k + 1)); } return null; }
async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); await sleep(120); } })); return out; }
const r2 = v => Math.round(v * 100) / 100, pct = v => (100 * v).toFixed(1) + '%';

// ---------- 1. ESPN
const sb = await j(S + CONF + '/scoreboard?dates=' + DAY);
const oggi = (sb?.events || []).map(e => { const c = e.competitions[0], s = ha => c.competitors.find(t => t.homeAway === ha).team;
  return { eid: +e.id, ko: Date.parse(e.date) / 1000, h: +s('home').id, a: +s('away').id, hn: s('home').displayName, an: s('away').displayName }; });
console.log(`Partite di Conference del ${DAY}: ${oggi.length}`);
const teamIds = [...new Set(oggi.flatMap(m => [m.h, m.a]))];
const leagueOf = {};
await pool(teamIds, 4, async id => { const t = await j(S + 'all/teams/' + id); const href = (t?.team?.defaultLeague?.links || []).map(l => l.href).find(h => /\/name\//.test(h)) || '';
  const m = href.match(/name\/([a-z0-9._]+)/); leagueOf[id] = m && !m[1].startsWith('uefa') ? m[1] : null; });
const evs = new Map();
await pool(teamIds.flatMap(id => [[id, CONF], ...(leagueOf[id] ? [[id, leagueOf[id]]] : [])]), 4, async ([id, L]) => {
  const sc = await j(S + L + '/teams/' + id + '/schedule');
  for (const e of sc?.events || []) if (e.competitions?.[0]?.status?.type?.completed && !evs.has(+e.id)) evs.set(+e.id, { L, ts: Date.parse(e.date) / 1000 });
});
console.log('Campionati:', JSON.stringify(Object.entries(leagueOf).reduce((o, [k, v]) => ((o[v] = (o[v] || 0) + 1), o), {})));
console.log('Partite giocate da scaricare:', evs.size);
const espn = [], buchi = {};
await pool([...evs.entries()], 5, async ([eid, { L, ts }]) => {
  const sm = await j(S + L + '/summary?event=' + eid); const comp = sm?.header?.competitions?.[0];
  const side = ha => comp?.competitors?.find(t => t.homeAway === ha);
  const st = id => Object.fromEntries((sm?.boxscore?.teams?.find(t => +t.team.id === id)?.statistics || []).map(s => [s.name, parseFloat(s.displayValue)]));
  const H = side('home'), A = side('away'); if (!H || !A) { buchi[L] = (buchi[L] || 0) + 1; return; }
  const sh = st(+H.id), sa = st(+A.id);
  if (![sh.wonCorners, sa.wonCorners, sh.totalShots, sa.totalShots, sh.possessionPct, sa.possessionPct].every(Number.isFinite)) { buchi[L] = (buchi[L] || 0) + 1; return; }
  espn.push({ id: eid, src: 'espn', lg: L === CONF ? 'conf' : L, ts, h: +H.id, a: +A.id, hn: H.team?.displayName, an: A.team?.displayName,
    t: { angoli: [sh.wonCorners, sa.wonCorners], tiri: [sh.totalShots, sa.totalShots], possesso: [sh.possessionPct, sa.possessionPct], tocchi_area: [1, 1], xg: [1, 1] } });
});
console.log(`Tabellini con angoli, tiri e possesso: ${espn.length} · senza statistiche: ${JSON.stringify(buchi)}`);
fs.writeFileSync(OUT + '/espn.json', JSON.stringify({ oggi, leagueOf, espn }));

// classifica della fase campionato (17/12): chi ha ancora qualcosa da giocarsi
{ const st = await j('https://site.api.espn.com/apis/v2/sports/soccer/' + CONF + '/standings');
  const E = (st?.children || [st]).flatMap(c => c?.standings?.entries || []);
  const R = E.map(e => { const v = Object.fromEntries((e.stats || []).map(x => [x.name, x.value])); return { id: +e.team.id, n: e.team.displayName, pos: v.rank, pt: v.points, gd: v.pointDifferential, g: v.gamesPlayed }; }).sort((a, b) => a.pos - b.pos);
  console.log('CLASSIFICA ' + R.map(r => `${r.pos}. ${r.n} ${r.pt}pt (${r.gd > 0 ? '+' : ''}${r.gd})`).join(' | ')); }
// ---------- 2. modello: coefficienti dall'archivio dei club (FotMob), variante 3, ultime 20 gare
const club = loadExtra('dati/extra');
console.log(`Archivio club: ${club.length} partite`);
// prova sul passato fra i club: stagione 2026/27 stimata con le precedenti, variante 2 (pagina) contro variante 3 (solo variabili ESPN)
const ll = (p, y) => -(y ? Math.log(p) : Math.log(1 - p)), auc = P => { const pos = P.filter(x => x[1]), neg = P.filter(x => !x[1]); let s = 0; for (const a of pos) for (const b of neg) s += a[0] > b[0] ? 1 : a[0] === b[0] ? .5 : 0; return s / (pos.length * neg.length || 1); };
const baseOf = ms => { const seen = {}, b = {}; for (const m of ms) { const L = (seen[m.lg] ||= []), X = L.slice(-380); b[m.id] = X.length >= 60 ? (X.filter(t => t >= SOGLIA).length + 1) / (X.length + 14) : null; L.push(m.t.angoli[0] + m.t.angoli[1]); } return b; };
const report = { soglia: SOGLIA, giorno: DAY, prove: {} };
{ const b = baseOf(club);
  for (const V of [2, 3]) { const W = walk(club, { variante: V, n: 20 }), M = train(W.rows.filter(r => r.m.season < 2026), SOGLIA);
    const T = W.rows.filter(r => r.m.season === 2026 && b[r.m.id] != null).map(r => ({ p: M.pred(r.f).p, b: b[r.m.id], y: r.yh + r.ya >= SOGLIA ? 1 : 0 }));
    const L = k => T.reduce((s, x) => s + ll(x[k], x.y), 0) / T.length, top = [...T].sort((a, c) => c.p - a.p).slice(0, Math.round(T.length / 10));
    report.prove['club_v' + V] = { n: T.length, eventi: T.reduce((s, x) => s + x.y, 0), ll_rif: L('b'), ll_mod: L('p'), auc: auc(T.map(x => [x.p, x.y])), top10: top.reduce((s, x) => s + x.y, 0) / top.length };
    console.log(`Club 2026/27, variante ${V}: ${T.length} gare, ${SOGLIA}+ ${pct(report.prove['club_v' + V].eventi / T.length)}, log loss ${L('b').toFixed(4)} → ${L('p').toFixed(4)}, AUC ${report.prove['club_v' + V].auc.toFixed(3)}, 10% più alto ${pct(report.prove['club_v' + V].top10)}`); } }
const M = train(walk(club, { variante: 3, n: 20 }).rows, SOGLIA);
// storia ESPN + Conference d'archivio (solo per la media della competizione prima delle gare ESPN)
const primaEspn = Math.min(...espn.filter(m => m.lg === 'conf').map(m => m.ts));
const confArch = loadExtra('dati/extra', ['10216'], 'conf').filter(m => m.ts < primaEspn);
const E = [...confArch, ...espn].sort((a, b) => a.ts - b.ts), b = baseOf(E);
const W = walk(E, { variante: 3, n: 20, min: 5 });
console.log(`Conference d'archivio prima di ESPN: ${confArch.length} · gare ESPN di Conference: ${espn.filter(m => m.lg === 'conf').length}`);

// ---------- prova sulle giornate di Conference già giocate (ogni gara vede solo le gare precedenti)
const T = W.rows.filter(r => r.m.src === 'espn' && r.m.lg === 'conf' && b[r.m.id] != null).map(r => { const p = M.pred(r.f); return { m: r.m, p: p.p, mu: p.mh + p.ma, b: b[r.m.id], tot: r.yh + r.ya, y: r.yh + r.ya >= SOGLIA ? 1 : 0, nh: r.f.nh, na: r.f.na }; });
if (T.length) { const L = k => T.reduce((s, x) => s + ll(x[k], x.y), 0) / T.length, srt = [...T].sort((a, c) => c.p - a.p), q = Math.max(1, Math.round(T.length / 5));
  const corr = (() => { const n = T.length, mx = T.reduce((s, x) => s + x.mu, 0) / n, my = T.reduce((s, x) => s + x.tot, 0) / n; let sxy = 0, sxx = 0, syy = 0; for (const x of T) { sxy += (x.mu - mx) * (x.tot - my); sxx += (x.mu - mx) ** 2; syy += (x.tot - my) ** 2; } return sxy / Math.sqrt(sxx * syy); })();
  report.prove.conf = { n: T.length, eventi: T.reduce((s, x) => s + x.y, 0), previsti: T.reduce((s, x) => s + x.p, 0), ll_rif: L('b'), ll_mod: L('p'), auc: auc(T.map(x => [x.p, x.y])),
    top20: srt.slice(0, q).reduce((s, x) => s + x.y, 0) / q, top20_media_angoli: srt.slice(0, q).reduce((s, x) => s + x.tot, 0) / q, resto_media_angoli: srt.slice(q).reduce((s, x) => s + x.tot, 0) / (T.length - q), corr_attesi_veri: corr,
    top: srt.slice(0, 12).map(x => [x.m.hn + ' - ' + x.m.an, r2(x.p), r2(x.mu), x.tot]) };
  const P = report.prove.conf;
  console.log(`\nPROVA Conference (giornate già giocate): ${P.n} gare, ${SOGLIA}+ ${P.eventi} (previste ${P.previsti.toFixed(1)}); log loss media ${P.ll_rif.toFixed(4)} → modello ${P.ll_mod.toFixed(4)} (Δ ${(P.ll_mod - P.ll_rif).toFixed(4)}); AUC ${P.auc.toFixed(3)}`);
  console.log(`  20% più alto: ${pct(P.top20)} con ${SOGLIA}+, media angoli ${P.top20_media_angoli.toFixed(1)} contro ${P.resto_media_angoli.toFixed(1)} del resto · correlazione angoli attesi/veri ${P.corr_attesi_veri.toFixed(3)}`);
  for (const t of P.top) console.log('   ', t.join(' · ')); }

// ---------- 3. stime di oggi
const last = {}; for (const m of E) for (const [id, o] of [[m.h, 0], [m.a, 1]]) (last[id] ||= []).push({ ts: m.ts, lg: m.lg, f: m.t.angoli[o], c: m.t.angoli[1 - o], tot: m.t.angoli[0] + m.t.angoli[1], sh: m.t.tiri[o] });
const desc = id => { const L = (last[id] || []).slice(-10); const av = k => L.reduce((s, x) => s + x[k], 0) / (L.length || 1);
  return { n: (last[id] || []).length, f: r2(av('f')), c: r2(av('c')), tot: r2(av('tot')), q15: L.filter(x => x.tot >= SOGLIA).length, n10: L.length, tiri: r2(av('sh')), conf: (last[id] || []).filter(x => x.lg === 'conf').slice(-5).map(x => x.tot) }; };
const stime = oggi.map(m => { const f = W.feats('conf', m.h, m.a); const p = f ? M.pred(f) : null;
  return { ...m, lega: [leagueOf[m.h], leagueOf[m.a]], p: p ? r2(p.p * 1000) / 1000 : null, mu: p ? [r2(p.mh), r2(p.ma)] : null, dh: desc(m.h), da: desc(m.a) }; }).sort((a, c) => (c.p ?? -1) - (a.p ?? -1));
console.log(`\nSTIME ${DAY} (probabilità ${SOGLIA}+ angoli; media della Conference ${pct(b[Math.max(...[...Object.keys(b)].map(Number))] || 0)}):`);
for (const s of stime) console.log(`  ${s.p == null ? ' -- ' : pct(s.p).padStart(6)}  ${s.hn} - ${s.an}  [${s.lega.join(' / ')}]  attesi ${s.mu ? (s.mu[0] + s.mu[1]).toFixed(1) + ' (' + s.mu.join(' + ') + ')' : '-'}  |  casa ult.10: ${s.dh.f}+${s.dh.c}=${s.dh.tot}, ${s.dh.q15}/${s.dh.n10} con ${SOGLIA}+, Conf ${s.dh.conf.join(',')}  |  trasf.: ${s.da.f}+${s.da.c}=${s.da.tot}, ${s.da.q15}/${s.da.n10}, Conf ${s.da.conf.join(',')}  (storia ${s.dh.n}/${s.da.n})`);
report.stime = stime;

// ---------- 4. quote over 14,5 (e 13,5) sulle prime 6
const KEY = process.env.ODDSPAPI_KEY_ANGOLI;
if (KEY) {
  let n = 0; const op = async (p, q) => { await sleep(3500); n++; const u = new URL('https://api.oddspapi.io/v4' + p); for (const [k, v] of Object.entries({ ...q, apiKey: KEY })) u.searchParams.set(k, v); const r = await fetch(u); if (!r.ok) { console.log('OddsPapi', p, r.status, (await r.text()).slice(0, 150)); return null; } return r.json(); };
  try {
    const mk = await op('/markets', { sportId: 10 }), A = Array.isArray(mk) ? mk : mk?.data || [];
    const linee = Object.fromEntries([13.5, 14.5, 15.5].map(h => [h, A.find(m => /corner/i.test(m.marketType + ' ' + m.marketName) && /^totals/.test(m.marketType) && !/team/i.test(m.marketType) && m.period === 'fulltime' && +m.handicap === h)]).filter(([, m]) => m)
      .map(([h, m]) => [h, { id: String(m.marketId), over: String(m.outcomes.find(o => /over/i.test(o.outcomeName)).outcomeId), under: String(m.outcomes.find(o => /under/i.test(o.outcomeName)).outcomeId) }]));
    console.log('\nMercati angoli:', JSON.stringify(linee));
    const d0 = DAY.slice(0, 4) + '-' + DAY.slice(4, 6) + '-' + DAY.slice(6), d1 = new Date(Date.parse(d0) + 86400000).toISOString().slice(0, 10);
    let fx = await op('/fixtures', { tournamentId: 34480, from: d0, to: d1 }); let F = Array.isArray(fx) ? fx : fx?.data || [];
    console.log('Partite OddsPapi Conference:', F.length);
    const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(fc|ac|as|sc|fk|sk|cf|club|afc|bk|if|nk|hnk|gnk)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    const tri = s => { const t = new Set(), x = '  ' + norm(s) + ' '; for (let i = 0; i < x.length - 2; i++) t.add(x.slice(i, i + 3)); return t; };
    const sim = (a, c) => { const X = tri(a), Y = tri(c); let k = 0; for (const x of X) if (Y.has(x)) k++; return k / Math.max(1, Math.min(X.size, Y.size)); };
    const BOOKS = ['sisal.it', 'bet365.it', 'eurobet.it', 'snai.it', 'goldbet.it', 'bet365', 'pinnacle'];
    for (const s of stime.filter(s => s.p != null).slice(0, 6)) {
      const best = F.map(f => ({ f, s: sim(s.hn, f.participant1Name) + sim(s.an, f.participant2Name) })).sort((a, c) => c.s - a.s)[0];
      if (!best || best.s < .8) { console.log(`  ${s.hn} - ${s.an}: partita non trovata su OddsPapi`); continue; }
      const o = await op('/odds', { fixtureId: best.f.fixtureId, bookmakers: BOOKS.join(',') }); if (!o) continue;
      s.quote = {};
      for (const [h, L] of Object.entries(linee)) for (const bk of BOOKS) { const pr = oid => { const x = Object.values(o.bookmakerOdds?.[bk]?.markets?.[L.id]?.outcomes?.[oid]?.players || {})[0]; return x && x.active !== false && x.price > 1 ? x.price : null; };
        const ov = pr(L.over), un = pr(L.under); if (ov) (s.quote[h] ||= {})[bk] = [ov, un]; }
      console.log(`  ${s.hn} - ${s.an}: ${JSON.stringify(s.quote)}`);
    }
  } catch (e) { console.log('Quote:', e.message); }
  console.log('Richieste OddsPapi:', n);
}
fs.writeFileSync(OUT + '/report.json', JSON.stringify(report, null, 1));
