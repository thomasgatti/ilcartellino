// Sezione VALORE (17/12/2026): quote dei bookmaker italiani più alte di quelle «vere» di Pinnacle.
// Pinnacle ha margini bassi e accetta chi vince, quindi le sue quote senza margine sono la stima più vicina alla probabilità vera.
// Per ogni partita di Serie A, Champions, Europa League ed EXTRA una sola lettura OddsPapi da 2 giorni a mezz'ora prima del via (dal 18/12; prima 6 ore):
// una richiesta /odds dà tutti i bookmaker e tutti i mercati. Mercati: 1X2, doppia chance, over/under 0,5-4,5, gol/no gol
// (soglia 3%); primo tempo 1X2 e over/under 0,5-1,5, angoli 7,5-13,5 (soglia 5%, dal 18/12).
// Segnale: bookmaker con licenza italiana (.it) con quota ≥ 3% sopra la quota vera, e quota Pinnacle fino a 5 (sotto, troppo rumore).
// Chiave: ODDSPAPI_KEY_ANGOLI, condivisa con le quote degli angoli (~120 richieste al mese): qui al massimo VALORE_MAX (110) al mese.
// A partita finita i segnali si giudicano col risultato (ESPN tramite lib_node) e vanno nello storico: guadagno a 1 € per segnale.
// Scrive data.json → valore. Uso: node cloud/valore.mjs
import fs from 'node:fs';
import './lib_node.mjs';

const KEY = process.env.ODDSPAPI_KEY_ANGOLI, DATA = 'bot/webapp/data.json', B = 'https://api.oddspapi.io/v4';
const MAX_MESE = +(process.env.VALORE_MAX || 110), MAX_GIRO = 4, FINESTRA = [0.5 * 3600, 48 * 3600], SOGLIA = 0.03, PIN_MAX = 5;
// FINESTRA 18/12, richiesta del proprietario: segnali presto, prima che le quote italiane scendano (prima era 6 ore)
const now = (process.env.CARTELLINO_ORA ? Date.parse(process.env.CARTELLINO_ORA) : Date.now()) / 1000, hour = 3600, day = 86400;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// mercati OddsPapi (sonda del 17/12): id esito → [mercato, esito]
const MK = { '1X2': { id: '101', es: [['101', '1'], ['102', 'X'], ['103', '2']] }, 'U/O 1,5': { id: '108', es: [['108', 'Over'], ['109', 'Under']] },
  'U/O 2,5': { id: '1010', es: [['1010', 'Over'], ['1011', 'Under']] }, 'U/O 3,5': { id: '1012', es: [['1012', 'Over'], ['1013', 'Under']] },
  'Gol/No gol': { id: '104', es: [['104', 'Gol'], ['105', 'No gol']] },
  // 18/12 (sonda_valore2.mjs, Roma-Juventus): mercati in più. Doppia chance: quota vera ricavata dall'1X2 di Pinnacle (esatta).
  // Primo tempo e angoli: margine Pinnacle più alto, quindi soglia al 5%. Cartellini esclusi: le quote Pinnacle e italiane
  // distano troppo (regole di conteggio diverse), i segnali sarebbero falsi. Secondo tempo: Pinnacle non lo quota.
  'U/O 0,5': { id: '106', es: [['106', 'Over'], ['107', 'Under']] }, 'U/O 4,5': { id: '1014', es: [['1014', 'Over'], ['1015', 'Under']] },
  'Doppia chance': { id: '101902', es: [['101902', '1X'], ['101903', '12'], ['101904', 'X2']], da1x2: true },
  '1T 1X2': { id: '10208', es: [['10208', '1'], ['10209', 'X'], ['10210', '2']], soglia: 0.05 },
  '1T U/O 0,5': { id: '10256', es: [['10256', 'Over'], ['10257', 'Under']], soglia: 0.05 },
  '1T U/O 1,5': { id: '10258', es: [['10258', 'Over'], ['10259', 'Under']], soglia: 0.05 },
  ...Object.fromEntries([7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5].map(l => { const o = String(10767 + 4 * (l - 0.5));
    return [`Angoli U/O ${String(l).replace('.', ',')}`, { id: o, es: [[o, 'Over'], [String(+o + 1), 'Under']], soglia: 0.05 }]; })) };
const TOUR = { sa: 23, ucl: 7, uel: 679, 'Premier League': 17, 'LaLiga': 8, 'Bundesliga': 35, 'Ligue 1': 34, 'FA Cup': 19, 'EFL Cup': 21, 'Copa del Rey': 329, 'DFB Pokal': 217, 'Coupe de France': 335, 'Coppa Italia': 328 };
const NOMI_BK = { 'sisal.it': 'Sisal', 'snai.it': 'Snai', 'bet365.it': 'bet365', 'eurobet.it': 'Eurobet', 'goldbet.it': 'Goldbet', 'lottomatica.it': 'Lottomatica', 'planetwin365.it': 'Planetwin365',
  'betflag.it': 'Betflag', 'admiralbet.it': 'AdmiralBet', '888sport.it': '888sport', 'williamhill.it': 'William Hill', 'betway.it': 'Betway', 'unibet.it': 'Unibet', 'leovegas.it': 'LeoVegas', 'starcasino.it': 'StarCasinò', 'netbet.it': 'NetBet', 'domusbet.it': 'Domusbet', 'vincitu.it': 'Vincitu', 'betsson.it': 'Betsson', 'bwin.it': 'bwin', 'pokerstars.it': 'PokerStars' };
const nomeBk = b => NOMI_BK[b] || b.replace(/\.it$/, '').replace(/^./, c => c.toUpperCase());

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const nuovo = !data.valore;   // primo giro: la sezione compare subito, anche senza partite da leggere
const V = data.valore ||= { updated: 0, matches: [], storico: [], uso: {}, fx: {}, lette: {} };
V.matches ||= []; V.storico ||= []; V.fx ||= {}; V.lette ||= {}; V.uso ||= {};
const mese = new Date(now * 1000).toISOString().slice(0, 7); if (V.uso.mese !== mese) V.uso = { mese, n: 0 };
let changed = nuovo;

// ---------- 1. esiti: segnali giudicati col risultato
// r = { gh, ga, hh, ha (primo tempo, null se non ricostruibile), ch, ca (angoli, null se mancano) }; null = non giudicabile
const esito = (s, r) => { const lin = () => parseFloat(s.mk.split(' ').pop().replace(',', '.'));
  if (s.mk.startsWith('Angoli')) { if (r.ch == null) return null; const t = r.ch + r.ca; return s.e === 'Over' ? t > lin() : t < lin(); }
  let gh = r.gh, ga = r.ga, mk = s.mk;
  if (mk.startsWith('1T ')) { if (r.hh == null) return null; gh = r.hh; ga = r.ha; mk = mk.slice(3); }
  const t = gh + ga, x = gh > ga ? '1' : gh === ga ? 'X' : '2';
  if (mk === '1X2') return s.e === x;
  if (mk === 'Doppia chance') return s.e.includes(x);
  if (mk.startsWith('U/O')) return s.e === 'Over' ? t > lin() : t < lin();
  if (mk === 'Gol/No gol') return s.e === 'Gol' ? gh > 0 && ga > 0 : !(gh > 0 && ga > 0); return null; };
// primo tempo dai gol della cronaca (solo se tornano col risultato finale) e angoli dalle statistiche
function dettagli(j, gh, ga) {
  const G = (j?.content?.matchFacts?.events?.events || []).filter(e => e.type === 'Goal');
  const n = h => G.filter(e => e.isHome === h).length, p1 = h => G.filter(e => e.isHome === h && e.time <= 45).length;
  const ht = n(true) === gh && n(false) === ga ? [p1(true), p1(false)] : [null, null];
  const S = j?.content?.stats?.Periods?.All?.stats?.flatMap(g => g.stats || []) || [], c = S.find(x => x.key === 'corners')?.stats;
  const cn = Array.isArray(c) && c.every(v => Number.isFinite(+v) && v !== null) ? c.map(Number) : [null, null];
  return { gh, ga, hh: ht[0], ha: ht[1], ch: cn[0], ca: cn[1] };
}
for (const m of [...V.matches]) {
  if (now < m.ko + 2.5 * hour) continue;
  let j = null; try { const r = await fetch('/api/data/matchDetails?matchId=' + m.id); if (r.ok) j = await r.json(); } catch {}
  const st = j?.header?.status, T = j?.header?.teams;
  const drop = () => { V.matches = V.matches.filter(x => x.id !== m.id); changed = true; };
  if (st?.cancelled || (now > m.ko + 2 * day && !st?.finished)) { drop(); continue; }
  if (!st?.finished || !T) continue;
  const gh = +T[0].score, ga = +T[1].score; if (!Number.isFinite(gh) || !Number.isFinite(ga)) continue;
  const R = dettagli(j, gh, ga);
  V.storico.unshift({ ...m, finale: `${gh}-${ga}`, ...(R.hh != null ? { pt: `${R.hh}-${R.ha}` } : {}), ...(R.ch != null ? { angoli: R.ch + R.ca } : {}),
    s: (m.s || []).map(s => { const k = esito(s, R); return { ...s, ok: k == null ? null : k ? 1 : 0 }; }) });
  drop(); console.log('VALORE archiviata', m.h, '-', m.a, `${gh}-${ga}`);
}
V.storico = V.storico.slice(0, 600);
for (const k of Object.keys(V.lette)) if (V.lette[k] < now - 7 * day) delete V.lette[k];

// ---------- 2. letture delle quote
async function main() {
  if (!KEY) { console.log('VALORE: manca ODDSPAPI_KEY_ANGOLI'); return; }
  if (V.stop && now - V.stop < day) { console.log('VALORE: quota OddsPapi finita, riprovo dopo 24 ore'); return; }
  if (V.uso.n >= MAX_MESE) { console.log(`VALORE: limite del mese raggiunto (${V.uso.n}/${MAX_MESE})`); return; }
  // partite candidate, in ordine di priorità: Serie A, Champions, Europa League, EXTRA
  const cand = [], seen = new Set(), add = (m, c, lega, tk) => { if (!m || seen.has(m.id)) return; seen.add(m.id); cand.push({ id: m.id, c, lega, ko: m.ko, h: m.h, a: m.a, en: m.en, hc: m.hc, ac: m.ac, tk }); };
  for (const m of data.matches || []) add(m, 'sa', 'Serie A', 'sa');
  for (const m of data.cups?.ucl?.matches || []) add(m, 'ucl', 'Champions League', 'ucl');
  for (const m of data.angoli?.matches || []) if (m.c === 'uel') add(m, 'uel', 'Europa League', 'uel');
  for (const m of data.extra?.matches || []) add(m, 'extra', m.comp, m.comp);
  const due = cand.filter(m => TOUR[m.tk] && !V.lette[m.id] && m.ko - now >= FINESTRA[0] && m.ko - now <= FINESTRA[1]).sort((a, b) => a.ko - b.ko).slice(0, MAX_GIRO);   // prima le più vicine
  if (!due.length) { console.log('VALORE: nessuna partita nella finestra'); return; }
  class QuotaFinita extends Error {}
  const get = async (p, q) => { if (V.uso.n >= MAX_MESE) return null; await sleep(3500); V.uso.n++; changed = true;
    const u = new URL(B + p); for (const [k, v] of Object.entries({ ...q, apiKey: KEY })) u.searchParams.set(k, v);
    const r = await fetch(u, { signal: AbortSignal.timeout(25000) }); if (r.status === 429) { const t = await r.text(); if (/REQUEST_LIMIT/i.test(t)) throw new QuotaFinita(t.slice(0, 100)); return null; }
    return r.ok ? r.json() : null; };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(fc|ac|as|ss|us|ssc|calcio|cf|club|sv|afc|sc)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const tri = s => { const t = new Set(), x = '  ' + norm(s) + ' '; for (let i = 0; i < x.length - 2; i++) t.add(x.slice(i, i + 3)); return t; };
  const sim = (a, b) => { const A = tri(a), C = tri(b); let k = 0; for (const x of A) if (C.has(x)) k++; return k / Math.max(1, Math.min(A.size, C.size)); };
  try {
    for (const m of due) {
      const t = TOUR[m.tk], fx = V.fx[t];
      if (!fx || now - fx.agg > 20 * hour || !fx.L.some(f => Math.abs(f.t - m.ko) < 6 * hour)) {
        const d0 = new Date((now - day) * 1000).toISOString().slice(0, 10), d1 = new Date((now + 3 * day) * 1000).toISOString().slice(0, 10);
        const r = await get('/fixtures', { tournamentId: t, from: d0, to: d1 }); const F = Array.isArray(r) ? r : r?.data || [];
        V.fx[t] = { agg: Math.round(now), L: F.map(f => ({ id: f.fixtureId, p1: f.participant1Name, p2: f.participant2Name, t: Date.parse(f.startTime) / 1000 })) };
      }
      const en = m.en || [m.h, m.a];
      const best = (V.fx[t]?.L || []).map(f => ({ f, s: Math.max(sim(en[0], f.p1), sim(m.h, f.p1)) + Math.max(sim(en[1], f.p2), sim(m.a, f.p2)), dt: Math.abs(f.t - m.ko) }))
        .filter(x => x.dt < 6 * hour).sort((a, b) => b.s - a.s)[0];
      V.lette[m.id] = Math.round(now);
      if (!best || best.s < .9) { console.log('VALORE: partita non trovata su OddsPapi', m.h, '-', m.a); continue; }
      const o = await get('/odds', { fixtureId: best.f.id }); if (!o) continue;
      const BK = o.bookmakerOdds || {}, price = (b, oid, mid) => { const x = Object.values(BK[b]?.markets?.[mid]?.outcomes?.[oid]?.players || {})[0]; return x && x.active !== false && x.price > 1 ? x.price : null; };
      const ita = Object.keys(BK).filter(b => /\.it$/.test(b));
      const s = [], tab = {}; let f1x2 = null;
      for (const [mk, { id: mid, es, da1x2, soglia = SOGLIA }] of Object.entries(MK)) {
        const pin = es.map(([oid]) => price('pinnacle', oid, mid)); if (pin.some(x => !x)) continue;
        const inv = pin.map(x => 1 / x), tot = inv.reduce((a, b) => a + b, 0);
        let fair = inv.map(x => x / tot);   // margine tolto in proporzione
        if (da1x2) {   // doppia chance dall'1X2 (1X, 12, X2); se non torna con le quote DC di Pinnacle, il mercato si salta
          if (!f1x2) continue; const [a, x, b] = f1x2; fair = [a + x, a + b, x + b];
          if (fair.some((f, i) => Math.abs(f - inv[i] / (tot / 2)) > 0.05)) { console.log('VALORE: doppia chance non coerente con l\'1X2, saltata'); continue; }
        }
        if (mk === '1X2') f1x2 = fair;
        tab[mk] = es.map(([oid, e], i) => { let bb = null; for (const b of ita) { const q = price(b, oid, mid); if (q && (!bb || q > bb[1])) bb = [b, q]; }
          const val = bb ? fair[i] * bb[1] - 1 : null;
          if (bb && val >= soglia && pin[i] <= PIN_MAX) s.push({ mk, e, pin: pin[i], fair: +fair[i].toFixed(4), b: nomeBk(bb[0]), q: bb[1], val: +val.toFixed(4) });
          return [e, +fair[i].toFixed(3), pin[i], bb ? nomeBk(bb[0]) : null, bb ? bb[1] : null]; });
      }
      s.sort((a, b) => b.val - a.val);
      V.matches = V.matches.filter(x => x.id !== m.id);
      V.matches.push({ id: m.id, c: m.c, lega: m.lega, ko: m.ko, h: m.h, a: m.a, hc: m.hc || null, ac: m.ac || null, agg: Math.round(now), nb: ita.length, pinOk: Object.keys(tab).length > 0, s, tab });
      changed = true;
      console.log(`VALORE ${m.h}-${m.a}: ${ita.length} bookmaker italiani, ${Object.keys(tab).length} mercati con Pinnacle, ${s.length} segnali ${s.map(x => `${x.mk} ${x.e} ${x.b} ${x.q} (+${Math.round(x.val * 100)}%)`).join(', ')}`);
    }
    if (V.stop) { delete V.stop; changed = true; }
  } catch (e) {
    if (e instanceof QuotaFinita) { V.stop = Math.round(now); changed = true; console.log('::warning title=OddsPapi valore::quota mensile finita: stop per 24 ore'); }
    else console.log('VALORE:', e.message);
  }
}
await main();
V.matches.sort((a, b) => a.ko - b.ko);
if (changed) { V.updated = Math.round(now); fs.writeFileSync(DATA, JSON.stringify(data)); }
console.log(`VALORE: richieste del mese ${V.uso.n}/${MAX_MESE} · in pagina ${V.matches.length} · storico ${V.storico.length}`);
