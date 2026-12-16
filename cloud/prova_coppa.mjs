// Prova una tantum: modello completo di Serie A (saExport) su una partita di coppa fra squadre di Serie A.
// Uso: node cloud/prova_coppa.mjs <id> [archivio fotmob]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { loadLib } from './lib_node.mjs';
import { loadContesto } from './contesto.mjs';
const id = +process.argv[2], historic = process.argv[3] || 'dati/fotmob';
loadLib(['field_lineups.js']);
loadLib(['fotmob_scrape.js', 'fm_model.js', 'cup_model.js', 'cup_model2.js', 'ext_model.js', 'cup_x2.js',
  'deep_feats.js', 'cup_x3.js', 'hot_feats.js', 'ctx_feats.js', 'sa_export.js', 'amm_boot.js']);
const j = await (await fetch('/api/data/matchDetails?matchId=' + id)).json();
console.log('Scheda:', j.general?.leagueName, j.header?.teams?.map(t => t.name).join(' - '), j.content?.lineup?.lineupType, j.general?.fonte || '');
const cutoff = Math.min(Date.now() / 1000, Date.parse(j.general.matchTimeUTCDate) / 1000);
const all = fs.readdirSync(historic).filter(f => f.endsWith('.json.gz')).flatMap(f => Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(historic, f))))));
const before = all.filter(m => m.ts && m.ts < cutoff && m.pl?.length > 20);
globalThis.idbAll = async name => Object.fromEntries(before.flatMap(m => {
  if (name === 'amm') return m.lg === 55 ? [[m.id, m]] : [];
  if (name === 'amm_ucl') return m.lg === 42 ? [[m.id, m]] : [];
  if (name === 'amm_dom') return ![55, 42].includes(m.lg) ? [[m.id, m]] : [];
  return m.x ? [[m.id, m.x]] : [];
}));
try { globalThis.__CTX = loadContesto(path.dirname(historic), before); } catch (e) { console.warn('Contesto:', e.message); }
const odds = globalThis.fmOdds;
globalThis.fmOdds = async ids => Object.fromEntries(Object.entries(await odds(ids)).filter(([, v]) => v.p));
const st = await globalThis.ammBuild(); console.log('Moduli:', JSON.stringify(st));
globalThis.saPatchVs();
await globalThis.fieldLineups([id]).catch(e => console.warn('fieldLineups:', e.message));
globalThis.__SAX = await globalThis.saExport([id]);
const out = globalThis.saFinal();
console.log('RISULTATO ' + JSON.stringify(out));
