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
