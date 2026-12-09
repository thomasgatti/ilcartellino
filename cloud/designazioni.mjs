// Designazioni arbitrali della Serie A (9/12/2026).
// ESPN non dà l'arbitro (lo dava solo fino a settembre) e FotMob è chiuso dal 1/12: il modello usava un arbitro «medio».
// La Lega Serie A pubblica le designazioni ufficiali dell'AIA in una notizia per giornata, di solito 2-3 giorni prima
// (https://www.legaseriea.it/serie-a/news/le-designazioni-arbitrali-della-14a). Questo script la legge per la giornata in pagina
// e per la successiva e scrive bot/webapp/designazioni.json: per ogni partita il cognome pubblicato e, quando l'archivio FotMob
// conosce l'arbitro, il suo nome completo e il suo id. cloud/espn_fm.mjs lo mette nella scheda della partita come faceva FotMob
// (matchFacts.infoBox.Referee), così il modello ritrova le medie dell'arbitro dall'archivio.
// Il sito dell'AIA non si può leggere dai server di GitHub (pagina di controllo anti-robot): si usa solo la Lega Serie A.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
import './lib_node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(root, 'bot/webapp/data.json'), OUT = path.join(root, 'bot/webapp/designazioni.json');
const ARCH = process.env.CARTELLINO_ARCHIVIO || path.resolve('dati/fotmob');
const nrm = s => String(s || '').replace(/['’`]/g, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ').trim();

// testo della notizia → [{h, a, cognome}]
export function parseDesignazioni(html) {
  const ps = [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => ({ raw: m[1], t: text(m[1]) }));
  const out = [];
  for (let i = 0; i < ps.length - 1; i++) {
    const strong = ps[i].raw.match(/<strong>([\s\S]*?)<\/strong>/);
    const teams = strong && text(strong[1]).split(/\s+[–—-]\s+/);
    if (!teams || teams.length !== 2) continue;
    const ref = ps[i + 1].t.split('(')[0].trim();   // «MARCENARO (ZINGARELLI – MORO) IV: …» → MARCENARO; «SACCHI J.L.» resta con l'iniziale
    if (ref && /^[A-ZÀ-Ý' .]+$/.test(ref)) out.push({ h: teams[0].trim(), a: teams[1].trim(), cognome: ref });
  }
  return out;
}

// arbitri dell'archivio FotMob (Serie A, ultime stagioni): [{id, name, n}]
function refsArchivio() {
  const by = new Map();
  if (!fs.existsSync(ARCH)) return [];
  for (const f of fs.readdirSync(ARCH).filter(f => /^55_\d{4}-\d{4}\.json\.gz$/.test(f)))
    for (const m of Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ARCH, f)))))) if (m.ref?.[0]) {
      const e = by.get(m.ref[0]) || { id: m.ref[0], name: m.ref[1], n: 0 }; e.n++; by.set(m.ref[0], e);
    }
  return [...by.values()];
}
// «DI BELLO» → Marco Di Bello; «SACCHI J.L.» → Juan Luca Sacchi; «ROSSI C.» fra più Rossi → quello con l'iniziale giusta
export function matchRef(cognome, refs) {
  const w = nrm(cognome.replace(/\b([A-Z])\./g, ' $1 ')), ini = w.filter(x => x.length === 1), sur = w.filter(x => x.length > 1);
  const c = refs.filter(r => { const t = nrm(r.name); return sur.length && t.slice(-sur.length).join(' ') === sur.join(' ') && ini.every((x, k) => t[k]?.startsWith(x)); });
  return c.length ? c.sort((a, b) => b.n - a.n)[0] : null;
}
const sameTeam = (x, y) => { const a = nrm(x), b = nrm(y); return a.join(' ') === b.join(' ') || a.some(t => t.length > 3 && b.includes(t)) || (a[0] && b[0] && (a[0].startsWith(b[0]) || b[0].startsWith(a[0]))); };

async function page(n) {
  for (const slug of [`le-designazioni-arbitrali-della-${n}a`, `le-designazioni-arbitrali-della-${n}a-giornata`]) {
    try { const r = await fetch(`https://www.legaseriea.it/serie-a/news/${slug}`); if (r.ok) { const h = await r.text(); if (/<strong>/.test(h)) return { slug, html: h }; } } catch {}
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { partite: [] };
  const refs = refsArchivio(), now = Date.now() / 1000;
  const round = +data.round, matches = data.matches || [];
  // restano 12 giorni dopo la partita (o dopo la lettura, se l'orario non si conosce): servono anche a cloud/scrape.mjs, che
  // archivia le partite ESPN fino a 14 giorni dopo, con l'arbitro come nelle righe FotMob
  const keep = (old.partite || []).filter(p => (p.ko ?? p.letto ?? 0) > now - 12 * 86400);
  const giornate = process.env.DESIGNAZIONI_GIORNATE ? process.env.DESIGNAZIONI_GIORNATE.split(',').map(Number) : [round - 2, round - 1, round, round + 1];
  for (const n of giornate) {
    if ((keep.filter(p => p.giornata === n).length >= 10)) continue;
    const pg = await page(n); if (!pg) { console.log(`DESIGNAZIONI ${n}ª: non ancora pubblicate`); continue; }
    const list = parseDesignazioni(pg.html); let nuove = 0;
    for (const d of list) {
      const m = matches.find(m => sameTeam(m.h, d.h) && sameTeam(m.a, d.a));
      if (n === round && !m) continue;   // la notizia deve riguardare le partite in pagina (stessa stagione)
      const r = matchRef(d.cognome, refs);
      const rec = { giornata: n, h: m?.h || d.h, a: m?.a || d.a, ko: m?.ko || null, id_partita: m?.id || null, cognome: d.cognome, arbitro: r?.name || null, id: r?.id || null, letto: Math.round(now) };
      const i = keep.findIndex(p => p.giornata === n && sameTeam(p.h, rec.h) && sameTeam(p.a, rec.a));
      if (i >= 0) keep[i] = rec; else keep.push(rec);
      nuove++;
    }
    console.log(`DESIGNAZIONI ${n}ª (${pg.slug}): ${nuove} partite · ` + keep.filter(p => p.giornata === n).map(p => `${p.h}-${p.a} ${p.arbitro || p.cognome + ' (non in archivio)'}`).join(', '));
  }
  const out = { _nota: 'Designazioni AIA della Serie A lette dalla Lega Serie A (cloud/designazioni.mjs). arbitro/id: nome e id FotMob dall\'archivio.', aggiornato: Math.round(now), partite: keep };
  if (JSON.stringify(out.partite) !== JSON.stringify(old.partite)) fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
}
