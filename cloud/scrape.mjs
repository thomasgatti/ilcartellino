// Scaricamento dati FotMob nel cloud (GitHub Actions). Un file per campionato e stagione: dati/<lg>_<stagione>.json.gz
// = { "<id partita>": partita in formato fmParse (+ lg) con x = statistiche extra per giocatore [dribbling riusciti, tentati, tocchi, intercetti, recuperi, palloni persi] }.
// Salta le partite già presenti. Uso: node cloud/scrape.mjs <cartella dati> [minuti massimi]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { loadLib } from './lib_node.mjs';
// 9/12: con FotMob chiuso l'archivio si allunga con le partite ESPN (ripiego di cloud/espn_fm.mjs). Prova del 9/12 sulle 128 partite di
// Serie A 2026/27 presenti in tutte e due le fonti: con le righe ESPN al posto di quelle FotMob il modello di produzione dà la stessa
// log loss (0,36834 contro 0,36844) e gli stessi primi 3 (81 contro 82 su 128). Le righe ESPN non hanno duelli, contrasti, dribbling
// subiti, età e statistiche extra (null: cup_x2.js e deep_feats.js le saltano). Solo la stagione in corso; se FotMob riapre, la sua
// versione di una partita sostituisce quella ESPN.
process.env.ESPN_PASSATO_GIORNI ||= '14';
loadLib(['fotmob_scrape.js', 'deep_scrape.js']);
const { CARTELLINI_V } = await import('./espn_fm.mjs');
const OUT = process.argv[2] || 'dati', MAXMIN = +(process.argv[3] || 300), T0 = Date.now(); fs.mkdirSync(OUT, { recursive: true });
const S = (a, b) => { const r = []; for (let y = a; y <= b; y++) r.push(y + '/' + (y + 1)); return r; };
export const SPEC = { 55: S(2020, 2026), 42: S(2021, 2026), 73: S(2023, 2026), 10216: S(2023, 2026),
  47: S(2021, 2026), 87: S(2021, 2026), 54: S(2021, 2026), 53: S(2021, 2026), 57: S(2022, 2026), 61: S(2022, 2026),
  71: S(2023, 2026), 40: S(2023, 2026), 135: S(2024, 2026), 38: S(2024, 2026), 122: S(2024, 2026), 64: S(2024, 2026), 69: S(2024, 2026), 46: S(2024, 2026), 441: S(2024, 2026),
  176: S(2025, 2026), 262: S(2025, 2026), 48: S(2025, 2026), 59: ['2025', '2026'],
  86: S(2026, 2026) };   // 29/12: Serie B (solo da ESPN, stagione in corso), per storico e avversari diretti delle partite di B
// Nazionali (cartella a parte, dati/nazionali): Nations League A-D, Europei, Mondiali e qualificazioni UEFA. Uso: SCRAPE_SET=naz node cloud/scrape.mjs dati/nazionali 60
export const SPEC_NAZ = { 9806: ['2022/2023', '2024/2025', '2026/2027'], 9807: ['2022/2023', '2024/2025', '2026/2027'], 9808: ['2022/2023', '2024/2025', '2026/2027'],
  9809: ['2022/2023', '2024/2025', '2026/2027'], 50: ['2024'], 77: ['2022', '2026'], 10607: ['2022/2023', '2023'], 10195: ['2021/2022', '2025/2026'] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => { for (let k = 0; k < 4; k++) { try { const r = await fetch(u); if (r.status === 200) return await r.json(); if (r.status === 429) await sleep(5000); } catch (e) {} await sleep(1000); } return null; };
const file = (lg, s) => path.join(OUT, lg + '_' + s.replace('/', '-') + '.json.gz');
const load = f => fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : {};
const save = (f, o) => fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(o)));
let tot = 0, calOk = 0, calKo = 0, detKo = 0, parseKo = 0, incompleti = 0;   // 17/11: conteggi per non far passare un giro vuoto per errore come riuscito
outer: for (const [lg, seasons] of Object.entries(process.env.SCRAPE_SET === 'naz' ? SPEC_NAZ : SPEC)) for (const s of seasons) {
  const f = file(lg, s), have = load(f);
  const L = await get('/api/data/leagues?id=' + lg + '&season=' + encodeURIComponent(s)); if (!Array.isArray(L?.fixtures?.allMatches)) { calKo++; console.log(L ? 'calendario senza partite (risposta incompleta)' : 'niente calendario', lg, s); continue; } calOk++;   // 17/11: un JSON senza calendario non conta come arrivato
  const espn = L.details?.fonte === 'espn';
  if (espn && s !== seasons[seasons.length - 1]) continue;   // ESPN dà solo la stagione in corso
  // 10/12: le partite ESPN salvate con la lettura vecchia dei cartellini (rigori segnati scambiati per rossi) si riscaricano una volta
  const vecchia = x => x?.fonte === 'espn' && (x.cv || 0) < CARTELLINI_V;
  const todo = (L.fixtures?.allMatches || []).filter(m => m.status?.finished && !m.status?.cancelled && (!have[m.id] || vecchia(have[m.id]))).map(m => +m.id);
  let i = 0, n = 0;
  await Promise.all([0, 1, 2, 3].map(async () => { while (i < todo.length) { const id = todo[i++]; const j = await get('/api/data/matchDetails?matchId=' + id); if (!j) { detKo++; continue; }
    try { const m = fmParse(j, s); m.lg = +lg; m.x = deepExtra(j);
      if (j.general?.fonte === 'espn') { for (const r of m.pl) { r[8] = r[9] = r[10] = r[11] = r[14] = null; } m.x = null; m.fonte = 'espn'; m.cv = CARTELLINI_V; }
      // la stessa partita con l'altro id (ESPN o FotMob): vale quella FotMob, più completa
      const twin = Object.keys(have).find(k => +k !== id && have[k].h?.[0] === m.h[0] && have[k].a?.[0] === m.a[0] && Math.abs(have[k].ts - m.ts) < 6 * 3600);
      if (twin) { if (m.fonte === 'espn' || have[twin].fonte !== 'espn') { await sleep(80); continue; } delete have[twin]; }
      // 17/11: nelle 48 ore dopo la partita si salva solo un tabellino completo (punteggi, cronaca, minuti dei titolari), altrimenti
      // si riprova al prossimo giro, perché una partita salvata non viene più riscaricata. Dopo si salva com'è: per alcuni campionati
      // (id 441 e 122) FotMob non pubblica mai i minuti (853 partite su 21.765 in archivio al 17/11).
      // L'eccezione dopo 48 ore vale solo per i minuti: punteggi e cronaca sono sempre obbligatori (anche nei campionati senza minuti
      // FotMob li dà; in archivio 0 partite senza punteggio). Una partita senza esito valido si riprova e non viene mai salvata a metà.
      const esitoOk = Number.isFinite(m.hs) && Number.isFinite(m.as) && Array.isArray(j.content?.matchFacts?.events?.events);
      const minuti = m.pl.some(r => r[4] === 1 && r[5] > 0);
      if (m.pl.length > 20 && esitoOk && (minuti || Date.now() / 1000 - m.ts > 2 * 86400)) { have[id] = m; n++; } else incompleti++; } catch (e) { parseKo++; } await sleep(80); } }));
  if (n) save(f, have); tot += n; console.log(lg, s, 'nuove', n, 'totale', Object.keys(have).length);
  if ((Date.now() - T0) / 60000 > MAXMIN) { console.log('tempo massimo raggiunto: riprende al prossimo giro'); break outer; }
}
console.log('partite nuove in tutto:', tot, '· calendari arrivati', calOk, 'mancati', calKo, '· tabellini non arrivati', detKo, 'illeggibili', parseKo, 'incompleti', incompleti);
if (!calOk) { console.log('::error title=FotMob irraggiungibile::nessun calendario arrivato'); process.exit(1); }
if (calKo || detKo || parseKo || incompleti) console.log(`::warning title=FotMob incompleto::calendari mancati ${calKo}, tabellini non arrivati ${detKo}, illeggibili ${parseKo}, incompleti ${incompleti}: riprende al prossimo giro`);
