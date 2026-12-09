// Squalifiche della Serie A dai provvedimenti ufficiali (9/12/2026).
// Con FotMob chiuso (1/12) le formazioni provvisorie arrivano da ESPN, che non dà gli indisponibili: uno squalificato restava
// nell'ultima formazione, fra i giocatori selezionabili e poteva finire nel tris (6 casi della 15ª: Fabbian, Mendy, Bowie,
// Dele-Bashiru, Deiola, Gaspar, più Kolo Muani dalla 13ª).
//
// Fonte: il Comunicato Ufficiale del Giudice Sportivo della Lega Serie A, uno per giornata, letto dall'archivio documenti
// della Lega (https://dapi.legaseriea.it/v2/content/it-it/documents/giudice-sportivo-serie-a-enilive-<stagione>-<N>a-giornata
// → PDF). Si leggono solo le righe della sezione «b) CALCIATORI» sotto un titolo «SQUALIFICA PER <n> GIORNAT(A/E) EFFETTIV(A/E)
// DI GARA» o «SQUALIFICA FINO AL / A TUTTO IL <data>».
//
// Ogni squalificato si abbina per id: squadra (nome del comunicato → id della squadra nel calendario/archivio) e giocatore
// (cognome e nomi del comunicato → id dell'archivio fra i giocatori di quella squadra). Se l'abbinamento non è unico resta
// «incerto» e nessuno viene escluso. Le giornate si scontano nelle gare di Serie A della squadra giocate dopo la pubblicazione
// del comunicato, in ordine di data (le partite rinviate non contano); un'altra squalifica dello stesso giocatore parte dopo
// la precedente. Il blocco vale solo per la Serie A: Coppa Italia e coppe europee hanno provvedimenti propri.
//
// Scrive bot/webapp/squalifiche.json; cloud/giornata.mjs toglie gli squalificati «certi» e «attivi» dalle formazioni non
// ufficiali di quelle partite (ultima formazione, probabili), dai giocatori selezionabili e quindi dal tris. Le ufficiali
// restano come sono.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
import './lib_node.mjs';
import { pdfText } from './pdf_testo.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(root, 'bot/webapp/data.json'), OUT = path.join(root, 'bot/webapp/squalifiche.json');
const ARCH = process.env.CARTELLINO_ARCHIVIO || path.resolve('dati/fotmob');
const DAPI = 'https://dapi.legaseriea.it/v2/content/it-it/documents/';
const LG = 55, H3 = 3 * 3600;

export const nrm = s => String(s || '').replace(/['’`]/g, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/đ/g, 'd').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const NUM = { UNA: 1, UNO: 1, DUE: 2, TRE: 3, QUATTRO: 4, CINQUE: 5, SEI: 6, SETTE: 7, OTTO: 8, NOVE: 9, DIECI: 10 };
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const dataIt = s => { const m = nrm(s).join(' ').match(/(\d{1,2}) ([a-z]+) (\d{4})/); const k = m ? MESI.indexOf(m[2]) : -1;
  return k < 0 ? null : Date.UTC(+m[3], k, +m[1], 22, 59) / 1000; };   // fine giornata, ora italiana

// «FABBIAN Giovanni (Parma): …», «DELE - BASHIRU Oluwafisayo Faruq (Lazio): …», «SOULE MALVANO Matias (Roma)»
function riga(line) {
  const m = line.match(/^(.+?)\s*\(([^()]+)\)\s*(?::|$)/); if (!m) return null;
  const tok = m[1].replace(/\s+-\s+/g, '-').split(/\s+/);
  const up = t => /\p{L}/u.test(t) && t === t.toUpperCase();
  let k = 0; while (k < tok.length && up(tok[k])) k++;
  if (!k || k === tok.length || tok.slice(k).some(up)) return null;
  return { cognome: tok.slice(0, k).join(' '), nome: tok.slice(k).join(' '), squadra: m[2].trim() };
}

// testo del comunicato → { numero, giocatori: [{cognome, nome, squadra, giornate | fino_al, titolo}] }
export function parseComunicato(text) {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  const numero = +(text.match(/\bN\.\s*(\d+)/)?.[1] || 0) || null;
  const out = []; let dentro = false, cur = null;
  for (const l of lines) {
    if (/^[a-z]\)\s*CALCIATORI\b/.test(l)) { dentro = true; cur = null; continue; }
    if (!dentro) continue;
    if (/^[a-z]\)\s*[A-ZÀ-Ý]/.test(l) || /^Il Giudice Sportivo/i.test(l)) { dentro = false; cur = null; continue; }   // c) ALLENATORI, fine
    const sq = l.match(/^SQUALIFICA PER (\S+) GIORNAT[AE] EFFETTIV[AE] DI GARA/);
    if (sq) { const n = NUM[sq[1]] ?? (+sq[1] || null); cur = n ? { giornate: n, titolo: l } : null; continue; }
    const fino = l.match(/^SQUALIFICA (?:FINO AL|A TUTTO IL)\s+(.+)/);
    if (fino) { const t = dataIt(fino[1]); cur = t ? { fino_al: t, titolo: l } : null; continue; }
    if (/^(CALCIATORI|AMMONIZIONE|AMMENDA|PER [A-Z]|(PRIMA|SECONDA|TERZA|QUARTA|QUINTA|SESTA|SETTIMA|OTTAVA|NONA|DECIMA) SANZIONE|DIFFIDA)/.test(l)) { cur = null; continue; }
    if (!cur) continue;
    const r = riga(l); if (r) out.push({ ...r, ...cur });
  }
  return { numero, giocatori: out };
}

// archivio della Serie A: partite giocate, squadre, ultima squadra di ogni giocatore
export function archivio(stagioni, ARCH_DIR = ARCH) {
  const partite = [], squadre = new Map(), gioc = new Map();
  if (!fs.existsSync(ARCH_DIR)) return { partite, squadre, gioc };
  for (const s of stagioni) {
    const f = path.join(ARCH_DIR, `${LG}_${s}.json.gz`); if (!fs.existsSync(f)) continue;
    for (const m of Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(f))))) {
      if (!m.ts || !m.h || !m.a) continue;
      const cur = s === stagioni.at(-1);
      if (cur) partite.push({ id: m.id, ko: m.ts, h: +m.h[0], a: +m.a[0], hn: m.h[1], an: m.a[1], fin: true });
      if (cur) { squadre.set(+m.h[0], m.h[1]); squadre.set(+m.a[0], m.a[1]); }
      for (const r of m.pl || []) {
        const team = +(r[2] ? m.h[0] : m.a[0]), g = gioc.get(+r[0]);
        if (!g || g.ts < m.ts) gioc.set(+r[0], { id: +r[0], nome: r[1], team, ts: m.ts });
      }
    }
  }
  return { partite, squadre, gioc };
}

export function squadraId(nome, squadre) {
  const a = nrm(nome).filter(t => !['fc', 'ac', 'as', 'ssc', 'us', 'calcio', '1907', '1913', '1919'].includes(t));
  const c = [...squadre].filter(([, n]) => { const b = nrm(n); return a.join(' ') === b.join(' ') || a.some(t => t.length > 3 && b.includes(t)); });
  return c.length === 1 ? c[0][0] : null;
}

// cognome e nomi del comunicato → giocatore dell'archivio fra quelli della squadra. Ritorna {id, nome} o {incerto: [...]}.
export function giocatoreId(e, rosa) {
  const cog = nrm(e.cognome.replace(/-/g, ' ')), cogJ = cog.join(''), nomi = nrm(e.nome);
  const punti = g => {
    const t = nrm(g.nome.replace(/-/g, ' '));
    for (let k = Math.min(3, t.length - 1); k >= 1; k--) if (t.slice(-k).join('') === cogJ) return 3;    // Giovanni Fabbian, Fisayo Dele-Bashiru
    if (t.length > 1 && (t.at(-1) === cog[0] || t.at(-1) === cog.at(-1))) return 2;                     // Matías Soulé ← SOULE MALVANO, Danilo Veiga ← DE MELO VEIGA
    if (t.length === 1 && (cog.includes(t[0]) || nomi.includes(t[0]))) return 1;                       // nomi d'arte di una parola
    return 0;
  };
  const nomeOk = g => { const t = nrm(g.nome); return t.length === 1 || nomi.some(x => t.some(y => y.length > 2 && (x.includes(y) || y.includes(x)))); };
  const c = rosa.map(g => ({ g, p: punti(g) })).filter(x => x.p > 0);
  if (!c.length) return { incerto: [] };
  const best = Math.max(...c.map(x => x.p)); let top = c.filter(x => x.p === best);
  if (top.length > 1) top = top.filter(x => nomeOk(x.g));
  if (top.length !== 1 || (best < 3 && !nomeOk(top[0].g))) return { incerto: c.map(x => x.g.nome) };
  return { id: top[0].g.id, nome: top[0].g.nome };
}

// gare da saltare: le prime n gare di Serie A della squadra dopo «da» (o tutte fino a «fino_al»), in ordine di data
export function gareDaSaltare(teamId, da, sq, partite) {
  const mie = partite.filter(p => (p.h === teamId || p.a === teamId) && p.ko > da && !p.annullata).sort((a, b) => a.ko - b.ko);
  return sq.giornate ? mie.slice(0, sq.giornate) : mie.filter(p => p.ko <= sq.fino_al);
}

async function leggiComunicato(slug) {
  const r = await fetch(DAPI + slug); if (r.status === 404) return null;
  if (!r.ok) throw new Error(`documento ${slug}: ${r.status}`);
  const doc = await r.json(), url = doc.file?.downloadUrl; if (!url) throw new Error(`documento ${slug} senza PDF`);
  const p = await fetch(url); if (!p.ok) throw new Error(`PDF ${slug}: ${p.status}`);
  const testo = await pdfText(Buffer.from(await p.arrayBuffer()));
  return { doc, url, testo };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const now = Math.round(Date.now() / 1000);
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const [y1] = String(data.season || '2026-27').split('-').map(Number), stag = `${y1}-${y1 + 1}`;
  const round = +data.round || 0;
  const comunicati = old.stagione === stag ? { ...(old.comunicati || {}) } : {};
  // comunicati della stagione: si rileggono quelli delle ultime due giornate (rettifiche), gli altri restano in memoria
  for (let n = 1; n <= round; n++) {
    const slug = `giudice-sportivo-serie-a-enilive-${stag}-${n}a-giornata`;
    if (comunicati[slug] && n < round - 1) continue;
    try {
      const c = await leggiComunicato(slug); if (!c) continue;
      const agg = Date.parse(c.doc.lastUpdatedDate || c.doc.contentDate) / 1000;
      if (comunicati[slug]?.aggiornato === agg) continue;
      const p = parseComunicato(c.testo);
      comunicati[slug] = { giornata: n, numero: p.numero, pubblicato: Math.round(Date.parse(c.doc.contentDate) / 1000), aggiornato: agg, url: c.url, giocatori: p.giocatori };
      console.log(`Comunicato ${p.numero} (${n}ª giornata): ${p.giocatori.length} squalificati · ` + p.giocatori.map(g => `${g.cognome} (${g.squadra}) ${g.giornate ? g.giornate + 'g' : 'fino al ' + new Date(g.fino_al * 1000).toISOString().slice(0, 10)}`).join(', '));
    } catch (e) { console.warn(`Giudice Sportivo ${n}ª: ${e.message}`); }
  }

  // calendario: archivio (giocate) + calendario della Lega da FotMob/ESPN (prossime, rinvii)
  const A = archivio([`${y1 - 1}-${y1}`, stag]);
  let cal = [];
  try {
    const r = await fetch(`/api/data/leagues?id=${LG}&season=${y1}%2F${y1 + 1}`);
    if (r.ok) cal = ((await r.json()).fixtures?.allMatches || []).map(m => ({ id: +m.id, ko: Date.parse(m.status?.utcTime) / 1000, h: +m.home.id, a: +m.away.id,
      hn: m.home.name, an: m.away.name, fin: !!m.status?.finished, annullata: !!m.status?.cancelled }));
    else console.warn('Calendario Serie A:', r.status);
  } catch (e) { console.warn('Calendario Serie A:', e.message); }
  for (const m of data.matches || []) cal.push({ id: m.id, ko: m.ko, hn: m.h, an: m.a, fin: false, daPagina: true });
  const squadre = new Map(A.squadre); for (const m of cal) if (m.h) { squadre.set(m.h, squadre.get(m.h) || m.hn); squadre.set(m.a, squadre.get(m.a) || m.an); }
  for (const m of cal.filter(m => m.daPagina)) { m.h = squadraId(m.hn, squadre); m.a = squadraId(m.an, squadre); }
  const partite = [...A.partite];
  for (const m of cal) {
    if (!m.h || !m.a || !Number.isFinite(m.ko)) continue;
    const i = partite.findIndex(p => p.h === m.h && p.a === m.a && Math.abs(p.ko - m.ko) < 6 * 3600);
    if (i < 0) partite.push(m);
    else partite[i] = { ...partite[i], ...m, id: m.daPagina ? m.id : partite[i].id, fin: partite[i].fin || m.fin };
  }
  const tenute = squalifiche(comunicati, A, partite, squadre, now);
  const out = { _nota: 'Squalifiche della Serie A dai comunicati ufficiali del Giudice Sportivo (cloud/squalifiche.mjs). Valgono solo per la Serie A; «incerta» = abbinamento non sicuro, nessuna esclusione.',
    stagione: stag, aggiornato: now, comunicati, squalifiche: tenute };
  const sameContent = JSON.stringify({ ...out, aggiornato: 0 }) === JSON.stringify({ ...old, aggiornato: 0 });
  if (!sameContent) fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
}

// comunicati letti + archivio + calendario → squalifiche con abbinamento, gare da saltare, stato e rientro
export function squalifiche(comunicati, A, partite, squadre, now) {
  const elenco = [], dopo = new Map();
  const tutti = Object.values(comunicati).flatMap(c => c.giocatori.map(g => ({ ...g, c }))).sort((x, y) => x.c.pubblicato - y.c.pubblicato);
  for (const e of tutti) {
    const team = squadraId(e.squadra, squadre);
    const rosa = [...A.gioc.values()].filter(g => g.team === team);
    const g = team ? giocatoreId(e, rosa) : { incerto: [] };
    const rec = { cognome_uff: e.cognome, nome_uff: e.nome, squadra_uff: e.squadra, squadra_id: team, squadra: team ? squadre.get(team) : null,
      giocatore_id: g.id || null, giocatore: g.nome || null, abbinamento: g.id ? 'certo' : 'incerto',
      ...(e.giornate ? { giornate: e.giornate } : { fino_al: e.fino_al }), comunicato: e.c.numero, giornata: e.c.giornata, pubblicato: e.c.pubblicato, url: e.c.url };
    if (!g.id) { rec.candidati = g.incerto; rec.stato = 'incerta'; elenco.push(rec); continue; }
    const da = Math.max(e.c.pubblicato, dopo.get(g.id) || 0);
    const gare = gareDaSaltare(team, da, e, partite);
    rec.gare = gare.map(p => ({ id: p.id, ko: p.ko, partita: `${squadre.get(p.h)} - ${squadre.get(p.a)}`, giocata: !!p.fin }));
    const completa = e.giornate ? gare.length === e.giornate : true;
    rec.stato = completa && gare.every(p => p.fin) && (e.giornate || now > e.fino_al) ? 'scontata' : 'attiva';
    if (gare.length) dopo.set(g.id, gare.at(-1).ko);
    const prossima = partite.filter(p => (p.h === team || p.a === team) && p.ko > (gare.at(-1)?.ko ?? da) && !p.annullata).sort((a, b) => a.ko - b.ko)[0];
    if (completa && prossima) rec.rientro = { id: prossima.id, ko: prossima.ko, partita: `${squadre.get(prossima.h)} - ${squadre.get(prossima.a)}` };
    elenco.push(rec);
  }
  // restano le squalifiche attive o incerte e quelle scontate da meno di 10 giorni (per il controllo del rientro)
  const tenute = elenco.filter(r => r.stato !== 'scontata' || (r.gare?.at(-1)?.ko ?? 0) > now - 10 * 86400);
  for (const r of tenute) console.log(`SQUALIFICA ${r.stato.toUpperCase()}: ${r.giocatore || r.cognome_uff + ' ' + r.nome_uff} (${r.squadra || r.squadra_uff}), ` +
    (r.giornate ? `${r.giornate} giornat${r.giornate > 1 ? 'e' : 'a'}` : 'a tempo') + ` dal comunicato ${r.comunicato}` +
    (r.gare ? ` · salta: ${r.gare.map(g => g.partita + (g.giocata ? ' (giocata)' : '')).join(', ') || 'nessuna gara in calendario'}` : ` · abbinamento incerto: ${(r.candidati || []).join(', ') || 'nessun giocatore'}`) +
    (r.rientro ? ` · rientra: ${r.rientro.partita}` : ''));
  return tenute;
}
