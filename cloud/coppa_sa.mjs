// 16/12: modello completo della Serie A (lo stesso di giornata.mjs: avversario diretto, testa calda, contesto quote, etichette
// Storico/Poca esperienza/Diffidato) per le partite EXTRA fra due squadre di Serie A (Coppa Italia). Gira in un processo a sé,
// così il modello Serie A non si mescola con i modelli per paese di extra.mjs, che lo chiama.
// Uso: node cloud/coppa_sa.mjs <id,id,...> [archivio fotmob] → ultima riga: COPPA_SA <JSON di saFinal()>
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { loadLib } from './lib_node.mjs';
import { loadContesto } from './contesto.mjs';
const ids = String(process.argv[2] || '').split(',').map(Number).filter(Boolean), historic = process.argv[3] || 'dati/fotmob';
if (!ids.length) { console.log('COPPA_SA []'); process.exit(0); }
loadLib(['fotmob_scrape.js', 'fm_model.js', 'cup_model.js', 'cup_model2.js', 'ext_model.js', 'cup_x2.js',
  'deep_feats.js', 'cup_x3.js', 'hot_feats.js', 'ctx_feats.js', 'sa_export.js', 'amm_boot.js']);
const sk = {};
for (const id of ids) sk[id] = await (await fetch('/api/data/matchDetails?matchId=' + id)).json();
const cutoff = Math.min(Date.now() / 1000, ...ids.map(id => Date.parse(sk[id]?.general?.matchTimeUTCDate) / 1000).filter(Number.isFinite));
const all = fs.readdirSync(historic).filter(f => f.endsWith('.json.gz')).flatMap(f => Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(historic, f))))));
const before = all.filter(m => m.ts && m.ts < cutoff && m.pl?.length > 20);
globalThis.idbAll = async name => Object.fromEntries(before.flatMap(m => {
  if (name === 'amm') return m.lg === 55 ? [[m.id, m]] : [];
  if (name === 'amm_ucl') return m.lg === 42 ? [[m.id, m]] : [];
  if (name === 'amm_dom') return ![55, 42].includes(m.lg) ? [[m.id, m]] : [];
  return m.x ? [[m.id, m.x]] : [];
}));
try { globalThis.__CTX = loadContesto(path.dirname(historic), before); } catch (e) { console.warn('Contesto non caricato:', e.message); }
const odds = globalThis.fmOdds;
globalThis.fmOdds = async x => Object.fromEntries(Object.entries(await odds(x)).filter(([, v]) => v.p));
await globalThis.ammBuild();
globalThis.saPatchVs();
// come giornata.mjs (prepareLineup + filtro su fmPredict3): sulle probabili fuori gli infortunati e squalificati segnati nella scheda (non i dubbi)
const excluded = {};
for (const id of ids) {
  const lu = sk[id]?.content?.lineup; excluded[id] = new Set(); if (!lu || lu.lineupType === 'standard') continue;
  for (const T of [lu.homeTeam, lu.awayTeam]) for (const p of T?.unavailable || []) {
    const r = p.unavailability; if (+p.id && /^(injury|suspension)$/i.test(r?.type || '') && !/doubtful|back in training/i.test(r.expectedReturn || '')) excluded[id].add(+p.id);
  }
}
const predict = globalThis.fmPredict3;
globalThis.fmPredict3 = (id, model, extra = []) => predict(id, model, extra.filter(p => !excluded[id]?.has(+p.id)));
globalThis.__SAX = await globalThis.saExport(ids);
console.log('COPPA_SA ' + JSON.stringify(globalThis.saFinal()));
