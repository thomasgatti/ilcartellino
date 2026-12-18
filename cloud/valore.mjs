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
// 18/12: margine di Pinnacle tolto in tre modi (inv = 1/quota). Pubblicato il proporzionale; Shin e power registrati per il
// confronto fissato nel RUNBOOK. Shin: p_i = (√(z² + 4(1−z)·π_i²/Σπ) − z) / (2(1−z)), z tale che Σp = 1. Power: p_i = π_i^k con Σp = 1.
const bisez = (f, lo, hi) => { for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; } return (lo + hi) / 2; };
const shin = inv => { const B = inv.reduce((a, b) => a + b, 0); if (B <= 1) return inv.map(x => x / B);
  const p = z => inv.map(x => (Math.sqrt(z * z + 4 * (1 - z) * x * x / B) - z) / (2 * (1 - z)));
  const z = bisez(z => p(z).reduce((a, b) => a + b, 0) - 1, 0, 0.99); const r = p(z), t = r.reduce((a, b) => a + b, 0); return r.map(x => x / t); };
const power = inv => { const B = inv.reduce((a, b) => a + b, 0); if (B <= 1) return inv.map(x => x / B);
  const k = bisez(k => inv.reduce((a, x) => a + x ** k, 0) - 1, 1, 10); const r = inv.map(x => x ** k), t = r.reduce((a, b) => a + b, 0); return r.map(x => x / t); };
const nomeBk = b => NOMI_BK[b] || b.replace(/\.it$/, '').replace(/^./, c => c.toUpperCase());

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const nuovo = !data.valore;   // primo giro: la sezione compare subito, anche senza partite da leggere
const V = data.valore ||= { updated: 0, matches: [], storico: [], uso: {}, fx: {}, lette: {} };
V.matches ||= []; V.storico ||= []; V.fx ||= {}; V.lette ||= {}; V.uso ||= {}; V.tent ||= {};
const mese = new Date(now * 1000).toISOString().slice(0, 7); if (V.uso.mese !== mese) V.uso = { mese, n: 0 };
let changed = nuovo;

// ---------- 1. esiti: segnali giudicati col risultato
// 18/12 (revisione di Codex): si giudica sui 90 minuti (supplementari e rigori esclusi, come da regole Pinnacle); un dato mancante
// lascia il segnale in attesa e si riprova fino a 7 giorni; rinvii e sospensioni seguono la regola Sisal/Eurobet (vedi sotto);
// nelle 48 ore dopo il via gli esiti archiviati si ricontrollano (rettifiche della fonte) senza toccare prezzi e probabilità.
// r = { gh, ga (90 minuti), hh, ha (primo tempo), ch, ca (angoli) }: null = dato mancante, segnale non giudicabile per ora
const esito = (s, r) => { const lin = () => parseFloat(s.mk.split(' ').pop().replace(',', '.'));
  if (s.mk.startsWith('Angoli')) { if (r.ch == null) return null; const t = r.ch + r.ca; return s.e === 'Over' ? t > lin() : t < lin(); }
  let gh = r.gh, ga = r.ga, mk = s.mk;
  if (mk.startsWith('1T ')) { gh = r.hh; ga = r.ha; mk = mk.slice(3); }
  if (gh == null || ga == null) return null;
  const t = gh + ga, x = gh > ga ? '1' : gh === ga ? 'X' : '2';
  if (mk === '1X2') return s.e === x;
  if (mk === 'Doppia chance') return s.e.includes(x);
  if (mk.startsWith('U/O')) return s.e === 'Over' ? t > lin() : t < lin();
  if (mk === 'Gol/No gol') return s.e === 'Gol' ? gh > 0 && ga > 0 : !(gh > 0 && ga > 0); return null; };
const intero = v => v !== null && v !== undefined && v !== '' && Number.isInteger(+v) && +v >= 0 ? +v : null;
// risultato dei 90 minuti, primo tempo e angoli. Fonte dei tempi: parziali ESPN; altrimenti gol della cronaca, solo se tornano col finale.
function dettagli(j) {
  const st = j?.header?.status || {}, T = j?.header?.teams || [];
  const fh = intero(T[0]?.score), fa = intero(T[1]?.score);
  const P = Array.isArray(st.parziali) && st.parziali.length >= 2 && st.parziali.flat().every(v => intero(v) != null) ? st.parziali : null;
  // supplementari dal nome ESPN dello stato, a parole intere: «PEN» dentro «SUSPENDED» non vale (trovato con le prove di Codex)
  const supp = /(^|_)(AET|PEN|PENALTIES|EXTRA|EXTRATIME|SHOOTOUT|OVERTIME)(_|$)/i.test(st.tipo || '') || /^(AET|Pen|AP|DTS)/i.test(st.reason?.short || '') || (P?.length || 0) > 2;
  // 18/12 (quarta verifica di Codex): senza tipo e senza parziali non si sa se ci sono stati i supplementari: il finale non è un 90 minuti verificato
  const tipoNoto = !!st.tipo || /^(FT|AET|Pen|AP|DTS)/i.test(st.reason?.short || '');
  const G = (j?.content?.matchFacts?.events?.events || []).filter(e => e.type === 'Goal');
  const n = (h, max = 999) => G.filter(e => e.isHome === h && e.time <= max).length;
  const cronacaOk = fh != null && fa != null && n(true) === fh && n(false) === fa;
  let r90 = supp || !tipoNoto ? [null, null] : [fh, fa], ht = [null, null];
  if (P) { ht = P[0]; r90 = [P[0][0] + P[1][0], P[0][1] + P[1][1]]; }
  else if (cronacaOk) { ht = [n(true, 45), n(false, 45)]; if (supp || !tipoNoto) r90 = tipoNoto ? [n(true, 90), n(false, 90)] : [null, null]; }
  // 18/12 (quinta verifica di Codex): coerenza alla fonte, comune a prima archiviazione e rettifiche. Per squadra primo tempo ≤ 90
  // minuti ≤ finale, e 90 minuti = finale senza supplementari. Se i dati si contraddicono non si sceglie: 90 minuti e primo tempo
  // restano sconosciuti (i giudizi aspettano o finiscono non giudicati), il finale resta registrato.
  let incoerente = false; const le = (a, b) => a[0] <= b[0] && a[1] <= b[1];
  if (r90[0] != null && fh != null && fa != null && (!le(r90, [fh, fa]) || (!supp && (r90[0] !== fh || r90[1] !== fa)))) { r90 = [null, null]; ht = [null, null]; incoerente = true; }
  if (ht[0] != null) { const lim = r90[0] != null ? r90 : fh != null && fa != null ? [fh, fa] : null; if (lim && !le(ht, lim)) { ht = [null, null]; incoerente = true; } }
  // angoli: solo due interi non negativi, e mai dopo i supplementari (non si separano dai 90 minuti)
  const S = j?.content?.stats?.Periods?.All?.stats?.flatMap(g => g.stats || []) || [], c = S.find(x => x.key === 'corners')?.stats;
  const cn = !supp && Array.isArray(c) && c.length === 2 && c.every(v => intero(v) != null) ? c.map(Number) : [null, null];
  return { gh: r90[0], ga: r90[1], hh: ht[0], ha: ht[1], ch: cn[0], ca: cn[1], finale: fh != null && fa != null ? `${fh}-${fa}` : null, supp, tipoNoto, P: !!P, incoerente };
}
// fine del terzo giorno dopo la data originale, ora italiana (Sisal ed Eurobet: scommesse valide se la partita si gioca entro quel termine).
// 18/12 (terza verifica di Codex): l'offset è quello della mezzanotte di scadenza, non del calcio d'inizio (cambio dell'ora legale).
const offRoma = ts => { const z = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'shortOffset' }).formatToParts(ts * 1000).find(p => p.type === 'timeZoneName')?.value || 'GMT+1';
  const m = z.match(/GMT([+-]\d+)/); return m ? +m[1] : 0; };
const scadenzaRinvio = ko => { const [y, mo, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ko * 1000).split('-').map(Number);
  const mezz = Date.UTC(y, mo - 1, d + 4) / 1000; let t = mezz - offRoma(mezz) * 3600; t = mezz - offRoma(t) * 3600; return t; };
// fotografia al momento della sospensione: punteggio, primo tempo solo se concluso (parziali del secondo tempo presenti), angoli
const istantanea = j => { const T = j?.header?.teams || [], gh = intero(T[0]?.score), ga = intero(T[1]?.score), R = dettagli(j), P = j?.header?.status?.parziali;
  // primo tempo concluso: parziali del secondo tempo E prova che il secondo tempo era iniziato (minuto > 45 o intervallo)
  const minuto = parseInt(String(j?.header?.status?.liveTime?.short || '').replace(/[^0-9+].*$/, ''), 10);
  const ptChiuso = Array.isArray(P) && P.length >= 2 && R.hh != null && (minuto > 45 || /HALF_?TIME|HALFTIME|SECOND_HALF/i.test(j?.header?.status?.tipo || ''));
  return { gh, ga, hh: ptChiuso ? R.hh : null, ha: ptChiuso ? R.ha : null, ch: R.ch, ca: R.ca, quando: Math.round(now) }; };
// 18/12 (quarta verifica di Codex): fusione campo per campo. L'osservazione più recente della fonte vince (anche se corregge al
// ribasso: 3-0 → 2-0); un campo assente nella nuova risposta resta quello di prima. Le correzioni si contano in «cambi».
const piuDati = (a, b) => { if (!a) return b; const x = { ...a };
  for (const [k, v] of Object.entries(b)) if (v != null && k !== 'quando') { if (a[k] != null && a[k] !== v) x.cambi = (x.cambi || 0) + 1; x[k] = v; }
  if (b.gh != null && b.ga != null && b.hh == null && a.hh != null && (a.hh > b.gh || a.ha > b.ga)) { delete x.hh; delete x.ha; }   // primo tempo incompatibile
  x.quando = b.quando; return x; };
// esito già deciso sul campo al momento della sospensione (null = ancora aperto): over superato e gol di entrambe; mercati del
// primo tempo se il primo tempo è concluso; angoli solo se la linea è già superata. 1X2 e doppia chance restano aperti.
const maturato = (s, x) => { if (!x) return null; const lin = () => parseFloat(s.mk.split(' ').pop().replace(',', '.'));
  if (s.mk.startsWith('1T ')) return x.hh == null ? null : esito(s, { hh: x.hh, ha: x.ha });
  if (s.mk.startsWith('Angoli')) { if (x.ch == null || x.ca == null) return null; return x.ch + x.ca > lin() ? s.e === 'Over' : null; }
  if (x.gh == null || x.ga == null) return null;
  if (s.mk.startsWith('U/O')) return x.gh + x.ga > lin() ? s.e === 'Over' : null;
  if (s.mk === 'Gol/No gol') return x.gh > 0 && x.ga > 0 ? s.e === 'Gol' : null; return null; };
const giudica = (m, R) => (m.s || []).map(s => { const k = esito(s, R); return { ...s, ok: k == null ? null : k ? 1 : 0 }; });
const campi = R => ({ finale: R.finale, ...(R.gh != null ? { r90: `${R.gh}-${R.ga}` } : {}), ...(R.supp ? { supp: 1 } : {}),
  ...(R.hh != null ? { pt: `${R.hh}-${R.ha}` } : {}), ...(R.ch != null ? { angoli: R.ch + R.ca } : {}) });
const daCampi = x => { const p = v => v ? v.split('-').map(Number) : [null, null], [gh, ga] = p(x.r90), [hh, ha] = p(x.pt);
  return { gh, ga, hh, ha, ch: x.angoli ?? null, ca: x.angoli != null ? 0 : null, supp: !!x.supp }; };
const leggi = async id => { try { const r = await fetch('/api/data/matchDetails?matchId=' + id); if (r.ok) return await r.json(); } catch {} return null; };
for (const m of [...V.matches]) {
  if (now < m.ko + 2.5 * hour) continue;
  const j = await leggi(m.id), st = j?.header?.status, scad = scadenzaRinvio(m.ko);
  // fonte non disponibile: non si presume nulla (né recupero né rimborso); dopo 14 giorni senza risposta, «da verificare»
  if (!j) { if (now > m.ko + 14 * day) { V.storico.unshift({ ...m, stato: 'da verificare', motivo: 'fonte non disponibile', s: (m.s || []).map(s => ({ ...s, ok: null })) }); V.matches = V.matches.filter(x => x.id !== m.id); changed = true; } continue; }
  const archivia = (extra, s) => { const { sosp, ...resto } = m; V.storico.unshift({ ...resto, ...extra, s }); V.matches = V.matches.filter(x => x.id !== m.id); changed = true; };
  // termine scaduto senza una partita valida: esiti già decisi alla sospensione giudicati, il resto rimborsato
  const regola = perche => { const x = m.sosp, sospesa = x && ((x.gh || 0) + (x.ga || 0) > 0 || x.hh != null);
    archivia({ stato: sospesa ? 'sospesa' : 'rinviata', motivo: perche, ...(sospesa && x.gh != null ? { al_momento: `${x.gh}-${x.ga}` } : {}) },
      (m.s || []).map(s => { const k = maturato(s, x); return k == null ? { ...s, ok: null, rimborso: 1 } : { ...s, ok: k ? 1 : 0, maturato: 1 }; }));
    console.log('VALORE', perche, m.h, '-', m.a); };
  if (st?.cancelled) {   // rinviata o sospesa: in attesa fino al termine; si conserva la fotografia più completa della sospensione
    const x = istantanea(j), y = piuDati(m.sosp, x);
    if (JSON.stringify(y) !== JSON.stringify(m.sosp) || m.attesa !== 'rinviata') { m.sosp = y; m.attesa = 'rinviata'; changed = true; }
    if (now >= scad) regola(`termine scaduto (${st.tipo || 'rinviata'})`);
    continue;
  }
  // 18/12 (terza verifica di Codex): dopo un rinvio il termine vale ancora quando la fonte ridà la partita come programmata o finita.
  // Orario effettivo dalla fonte; se il recupero è (o sarà) oltre il termine, rimborso; se l'orario manca, «da verificare».
  const koEff = Date.parse(j?.general?.matchTimeUTCDate || st?.utcTime || '') / 1000;
  const spostata = m.attesa === 'rinviata' || (Number.isFinite(koEff) && koEff - m.ko > 2 * hour);
  if (spostata) {
    if (!Number.isFinite(koEff)) { if (now >= scad) archivia({ stato: 'da verificare', motivo: 'orario del recupero sconosciuto' }, (m.s || []).map(s => ({ ...s, ok: null }))); continue; }
    if (koEff >= scad) { if (now >= scad) regola('recupero oltre il termine'); continue; }
  }
  if (!st?.finished) { if (now > Math.max(m.ko, Number.isFinite(koEff) ? koEff : 0) + 7 * day) archivia({ stato: 'senza esito' }, (m.s || []).map(s => ({ ...s, ok: null }))); continue; }
  const R = dettagli(j), S = giudica(m, R);
  if (R.incoerente) console.log('VALORE dati incoerenti alla fonte, 90 minuti e primo tempo in attesa:', m.h, '-', m.a, R.finale);
  if (R.finale == null) { if (now > m.ko + 7 * day) archivia({ stato: 'senza esito' }, S); continue; }
  // manca un dato che può ancora arrivare: si riprova al giro dopo (gli angoli dopo i supplementari non arriveranno mai: non giudicati)
  // anche senza segnali si aspetta il risultato dei 90 minuti: serve al confronto fra i metodi (RUNBOOK, protocollo del 18/12)
  if ((S.some(s => s.ok == null && !(R.supp && s.mk.startsWith('Angoli'))) || R.gh == null) && now < m.ko + 7 * day) continue;
  archivia({ ...campi(R), ...(spostata ? { recupero: Math.round(koEff) } : {}) }, S); console.log('VALORE archiviata', m.h, '-', m.a, R.finale, R.supp ? `(90 minuti ${R.gh}-${R.ga})` : '');
}
// rettifiche: gli esiti delle ultime 48 ore si ricontrollano (solo giudizi e risultati, mai prezzi e probabilità), anche senza segnali.
// 18/12 (terza verifica di Codex): aggiornamento campo per campo. Un dato assente nella nuova risposta non cancella quello già verificato;
// un passaggio verificato ai supplementari invalida angoli e 90 minuti vecchi; un finale cambiato invalida il primo tempo se non riconfermato.
const firma = x => JSON.stringify([x.finale, x.r90, x.pt, x.angoli, x.supp]);
for (const m of V.storico.filter(m => !m.stato && m.ko > now - 2 * day)) {
  const j = await leggi(m.id); if (!j?.header?.status?.finished) continue;
  const R = dettagli(j); if (R.finale == null) continue;
  const n = campi(R), tipoNoto = R.tipoNoto, x = { finale: n.finale, r90: m.r90, pt: m.pt, angoli: m.angoli, supp: m.supp };
  if (tipoNoto && R.supp && !m.supp) { x.supp = 1; delete x.angoli; delete x.r90; }   // ora risultano i supplementari
  if (tipoNoto && !R.supp && m.supp) { delete x.supp; }                               // ora risulta finita ai 90 minuti
  if (n.finale !== m.finale) { delete x.pt; if (!x.supp) delete x.r90; }            // finale cambiato: primo tempo da riconfermare
  for (const k of ['r90', 'pt', 'angoli']) if (n[k] != null) x[k] = n[k];
  // coerenza per squadra: primo tempo ≤ 90 minuti ≤ finale (e 90 minuti = finale senza supplementari); un dato incompatibile si invalida
  const nn = v => v ? v.split('-').map(Number) : null, F = nn(x.finale), N = nn(x.r90), H = nn(x.pt), le = (a, b) => a[0] <= b[0] && a[1] <= b[1];
  if (N && F && (!le(N, F) || (!x.supp && (N[0] !== F[0] || N[1] !== F[1])))) { console.log('VALORE incoerenza', m.h, '-', m.a, '90 minuti', x.r90, 'finale', x.finale); delete x.r90; }
  if (H && ((x.r90 && !le(H, nn(x.r90))) || (F && !le(H, F)))) delete x.pt;
  for (const k of Object.keys(x)) if (x[k] == null) delete x[k];
  const S = giudica(m, daCampi(x));
  if (JSON.stringify(S.map(s => s.ok)) !== JSON.stringify((m.s || []).map(s => s.ok)) || firma(x) !== firma(m)) {
    for (const k of ['r90', 'pt', 'angoli', 'supp']) delete m[k];
    console.log('VALORE rettifica', m.h, '-', m.a, m.finale, '→', x.finale);
    Object.assign(m, x, { s: S, rettificato: Math.round(now) }); changed = true;
  }
}
V.storico = V.storico.slice(0, 600);
for (const k of Object.keys(V.lette)) if (V.lette[k] < now - 7 * day) delete V.lette[k];
for (const k of Object.keys(V.tent || {})) if (V.tent[k].ultimo < now - 7 * day) delete V.tent[k];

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
  // 18/12: «letta» solo dopo una risposta valida; un tentativo fallito (errore, calendario mancante) si ripete fino a 3 volte, a
  // un'ora di distanza; una lettura senza Pinnacle si ripete una volta nelle ultime 6 ore
  // 18/12: anche la rilettura senza Pinnacle rispetta tentativi (al massimo 3) e intervallo (un'ora)
  const tentOk = t => !t || (t.n < 3 && now - t.ultimo >= hour);
  const puo = m => V.lette[m.id] ? !!(V.riprova?.[m.id] && m.ko - now <= 6 * hour && tentOk(V.tent[m.id])) : tentOk(V.tent[m.id]);
  const due = cand.filter(m => TOUR[m.tk] && puo(m) && m.ko - now >= FINESTRA[0] && m.ko - now <= FINESTRA[1]).sort((a, b) => a.ko - b.ko).slice(0, MAX_GIRO);   // prima le più vicine
  if (!due.length) { console.log('VALORE: nessuna partita nella finestra'); return; }
  class QuotaFinita extends Error {}
  class BudgetFinito extends Error {}
  const get = async (p, q) => { if (V.uso.n >= MAX_MESE) throw new BudgetFinito(); await sleep(3500); V.uso.n++; changed = true;
    const u = new URL(B + p); for (const [k, v] of Object.entries({ ...q, apiKey: KEY })) u.searchParams.set(k, v);
    let r; try { r = await fetch(u, { signal: AbortSignal.timeout(25000) }); } catch { return null; }
    if (r.status === 429) { const t = await r.text(); if (/REQUEST_LIMIT/i.test(t)) throw new QuotaFinita(t.slice(0, 100)); return null; }
    return r.ok ? r.json() : null; };
  const tentativo = (m, perche) => { const t = V.tent[m.id] ||= { n: 0, ultimo: 0 }; t.n++; t.ultimo = Math.round(now); t.perche = perche; changed = true;
    console.log(`VALORE ${m.h}-${m.a}: ${perche} (tentativo ${t.n}/3)`); };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(fc|ac|as|ss|us|ssc|calcio|cf|club|sv|afc|sc)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const tri = s => { const t = new Set(), x = '  ' + norm(s) + ' '; for (let i = 0; i < x.length - 2; i++) t.add(x.slice(i, i + 3)); return t; };
  const sim = (a, b) => { const A = tri(a), C = tri(b); let k = 0; for (const x of A) if (C.has(x)) k++; return k / Math.max(1, Math.min(A.size, C.size)); };
  try {
    for (const m of due) {
      const t = TOUR[m.tk], fx = V.fx[t];
      if (!fx || now - fx.agg > 20 * hour || !fx.L.some(f => Math.abs(f.t - m.ko) < 6 * hour)) {
        const d0 = new Date((now - day) * 1000).toISOString().slice(0, 10), d1 = new Date((now + 3 * day) * 1000).toISOString().slice(0, 10);
        const r = await get('/fixtures', { tournamentId: t, from: d0, to: d1 }); const F = Array.isArray(r) ? r : r?.data;
        if (!Array.isArray(F)) { tentativo(m, 'calendario OddsPapi non disponibile'); continue; }
        V.fx[t] = { agg: Math.round(now), L: F.map(f => ({ id: f.fixtureId, p1: f.participant1Name, p2: f.participant2Name, t: Date.parse(f.startTime) / 1000 })) };
      }
      // abbinamento: entrambe le squadre plausibili (≥ 0,6 ciascuna), orario entro 6 ore e netto distacco dal secondo candidato
      const en = m.en || [m.h, m.a];
      const C = (V.fx[t]?.L || []).filter(f => Math.abs(f.t - m.ko) < 6 * hour).map(f => { const sh = Math.max(sim(en[0], f.p1), sim(m.h, f.p1)), sa = Math.max(sim(en[1], f.p2), sim(m.a, f.p2)); return { f, sh, sa, s: sh + sa }; })
        .sort((a, b) => b.s - a.s);
      const best = C[0];
      if (!best || best.sh < .6 || best.sa < .6) { tentativo(m, 'partita non trovata su OddsPapi'); continue; }
      if (C[1] && C[1].sh >= .6 && C[1].sa >= .6 && best.s - C[1].s < .3) { tentativo(m, `abbinamento non verificato (${best.f.p1}-${best.f.p2} o ${C[1].f.p1}-${C[1].f.p2})`); continue; }
      const o = await get('/odds', { fixtureId: best.f.id });
      if (!o?.bookmakerOdds) { tentativo(m, 'quote non ricevute'); continue; }
      // 18/12: un prezzo vale solo con bookmaker attivo e non sospeso, mercato attivo e prezzo attivo, finito e > 1
      // (bookmakerIsActive false = prezzi forse fermi; documentazione OddsPapi, get-odds)
      const BK = o.bookmakerOdds, pl = (b, oid, mid) => { const B_ = BK[b], M = B_?.markets?.[mid];
        if (!B_ || B_.bookmakerIsActive === false || B_.suspended === true || !M || M.marketActive === false) return null;
        const x = Object.values(M.outcomes?.[oid]?.players || {})[0]; return x && x.active !== false && Number.isFinite(x.price) && x.price > 1 ? x : null; };
      const price = (b, oid, mid) => pl(b, oid, mid)?.price ?? null;
      const ita = Object.keys(BK).filter(b => /\.it$/.test(b));
      const s = [], tab = {}, tab3 = {}; let f1x2 = null, f1x2S = null, f1x2W = null;
      for (const [mk, { id: mid, es, da1x2, soglia = SOGLIA }] of Object.entries(MK)) {
        const pin = es.map(([oid]) => price('pinnacle', oid, mid)); if (pin.some(x => !x)) continue;
        const inv = pin.map(x => 1 / x), tot = inv.reduce((a, b) => a + b, 0);
        let fair = inv.map(x => x / tot), fS = shin(inv), fW = power(inv);   // pubblicato: proporzionale; Shin e power registrati in parallelo
        if (da1x2) {   // doppia chance dall'1X2 (1X, 12, X2); se non torna con le quote DC di Pinnacle, il mercato si salta
          if (!f1x2) continue; const dc = ([a, x, b]) => [a + x, a + b, x + b]; fair = dc(f1x2); fS = dc(f1x2S); fW = dc(f1x2W);
          if (fair.some((f, i) => Math.abs(f - inv[i] / (tot / 2)) > 0.05)) { console.log('VALORE: doppia chance non coerente con l\'1X2, saltata'); continue; }
        }
        if (mk === '1X2') { f1x2 = fair; f1x2S = fS; f1x2W = fW; }
        tab3[mk] = fair.map((f, i) => [+f.toFixed(4), +fS[i].toFixed(4), +fW[i].toFixed(4)]);
        tab[mk] = es.map(([oid, e], i) => { let bb = null; for (const b of ita) { const q = price(b, oid, mid); if (q && (!bb || q > bb[1])) bb = [b, q]; }
          const val = bb ? fair[i] * bb[1] - 1 : null;
          if (bb && val >= soglia && pin[i] <= PIN_MAX) { const x = pl(bb[0], oid, mid);
            s.push({ mk, e, pin: pin[i], fair: +fair[i].toFixed(4), b: nomeBk(bb[0]), bk: bb[0], q: bb[1], val: +val.toFixed(4),
              val_s: +(fS[i] * bb[1] - 1).toFixed(4), val_p: +(fW[i] * bb[1] - 1).toFixed(4), cambiata: x?.changedAt || null, cambiata_bk: x?.bookmakerChangedAt || null }); }
          return [e, +fair[i].toFixed(3), pin[i], bb ? nomeBk(bb[0]) : null, bb ? bb[1] : null]; });
      }
      s.sort((a, b) => b.val - a.val);
      V.matches = V.matches.filter(x => x.id !== m.id);
      const pinOk = Object.keys(tab).length > 0;
      V.matches.push({ id: m.id, c: m.c, lega: m.lega, ko: m.ko, h: m.h, a: m.a, hc: m.hc || null, ac: m.ac || null, agg: Math.round(now), nb: ita.length, pinOk, s, tab, tab3,
        fx: best.f.id, metodo: 'proporzionale', v: 2 });
      V.lette[m.id] = Math.round(now); delete V.tent[m.id]; V.riprova ||= {};
      if (!pinOk && !V.riprova[m.id]) V.riprova[m.id] = 1; else delete V.riprova[m.id];   // senza Pinnacle: una sola rilettura
      changed = true;
      console.log(`VALORE ${m.h}-${m.a}: ${ita.length} bookmaker italiani, ${Object.keys(tab).length} mercati con Pinnacle, ${s.length} segnali ${s.map(x => `${x.mk} ${x.e} ${x.b} ${x.q} (+${Math.round(x.val * 100)}%)`).join(', ')}`);
    }
    if (V.stop) { delete V.stop; changed = true; }
  } catch (e) {
    if (e instanceof BudgetFinito) console.log(`VALORE: limite del mese raggiunto (${V.uso.n}/${MAX_MESE}), le partite restano in attesa`);
    else if (e instanceof QuotaFinita) { V.stop = Math.round(now); changed = true; console.log('::warning title=OddsPapi valore::quota mensile finita: stop per 24 ore'); }
    else console.log('VALORE:', e.message);
  }
}
await main();
V.matches.sort((a, b) => a.ko - b.ko);
if (changed) { V.updated = Math.round(now); fs.writeFileSync(DATA, JSON.stringify(data)); }
console.log(`VALORE: richieste del mese ${V.uso.n}/${MAX_MESE} · in pagina ${V.matches.length} · storico ${V.storico.length}`);
