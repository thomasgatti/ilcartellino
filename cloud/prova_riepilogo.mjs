// Riepilogo di una prova della Giornata automatica (solo log, non scrive nulla): per ogni partita di Serie A in pagina
// gli squalificati tolti, il controllo che non siano rimasti fra i giocatori e il tris prima (HEAD) e dopo la prova.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const head = f => { try { return JSON.parse(execFileSync('git', ['show', 'HEAD:' + f], { encoding: 'utf8', maxBuffer: 1 << 28 })); } catch { return null; } };
const data = read('bot/webapp/data.json'), prima = head('bot/webapp/tris_app.json') || [], dopo = read('bot/webapp/tris_app.json');
const sq = fs.existsSync('bot/webapp/squalifiche.json') ? read('bot/webapp/squalifiche.json').squalifiche : [];
const tris = (L, id) => (L.find(t => t.id === id)?.trio || []).map(x => `${x.n} ${(x.p * 100).toFixed(0)}%`).join(', ') || '–';
const nm = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
for (const m of data.matches || []) {
  const s = sq.filter(x => x.abbinamento === 'certo' && (x.gare || []).some(g => g.id === m.id));
  const nomi = s.map(x => x.giocatore), dentro = nomi.filter(n => m.pl.some(r => nm(r[0]).endsWith(nm(n.split(' ').slice(1).join(' ') || n))));
  const rientri = sq.filter(x => x.rientro?.id === m.id).map(x => x.giocatore);
  console.log(`${m.h}-${m.a} (${m.uff ? 'ufficiali' : 'non ufficiali'}): squalificati ${nomi.join(', ') || 'nessuno'}` +
    (dentro.length ? ` · ANCORA FRA I GIOCATORI: ${dentro.join(', ')}` : '') + (rientri.length ? ` · rientra: ${rientri.join(', ')}` : '') +
    `\n   tris prima: ${tris(prima, m.id)}\n   tris dopo:  ${tris(dopo, m.id)}`);
}
// RAMO DI PROVA: stime private (CARTELLINO_STIMA_PRIVATA)
const priv = new Set(['401915493', '401915793'].map(Number));
for (const m of (data.cups?.ucl?.matches || []).filter(m => priv.has(m.id))) {
  const lato = s => m.pl.filter(r => r[1] === s);
  const tit = s => lato(s).filter(r => r[6] >= 50);
  console.log(`\nPRIVATA ${m.h} - ${m.a} · fonte ${m.src} uff ${m.uff} · arbitro ${m.ref || '–'} ${m.refnote || ''} · linea ${m.line ?? '–'} ${m.line_est ? '(stimata)' : ''} · 1X2 ${m.odds || '–'} · moduli ${m.moduli || ''}`);
  console.log(`   gialli attesi titolari: ${m.h} ${tit('h').reduce((a, r) => a + r[4], 0).toFixed(2)} · ${m.a} ${tit('a').reduce((a, r) => a + r[4], 0).toFixed(2)} · contesto: ${(m.ctx || []).join(' | ')}`);
  console.log(`   tris: ${tris(dopo, m.id)}`);
  for (const r of [...m.pl].sort((a, b) => b[4] - a[4])) console.log(`   ${r[1] === 'h' ? m.h : m.a} | ${r[0]} | ${r[2]} | ${(r[4] * 100).toFixed(1)}% | titolare ${r[6]}% | sostituto ${r[7] != null ? (r[7] * 100).toFixed(1) + '%' : '–'} | di fronte ${r[5] || '–'} | ${(m.tags?.[r[0]] || []).join('; ')}`);
}
