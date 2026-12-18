// Sonda (18/12/2026): mercati in più per la sezione VALORE. 3 richieste OddsPapi (chiave degli angoli).
// Cerca: doppia chance, under/over 0,5 e 4,5, primo tempo (1X2, under/over 0,5-1,5), angoli totali, cartellini totali;
// poi su una partita di Serie A guarda quali di questi hanno Pinnacle e i bookmaker italiani.
const K = process.env.ODDSPAPI_KEY_ANGOLI; const sleep = ms => new Promise(r => setTimeout(r, ms));
const op = async (p, q) => { await sleep(3500); const u = new URL('https://api.oddspapi.io/v4' + p); for (const [k, v] of Object.entries({ ...q, apiKey: K })) u.searchParams.set(k, v);
  const r = await fetch(u); const t = await r.text(); if (!r.ok) { console.log(p, r.status, t.slice(0, 200)); return null; } return JSON.parse(t); };
const mk = await op('/markets', { sportId: 10 }), A = Array.isArray(mk) ? mk : mk?.data || [];
console.log('mercati:', A.length);
const tipi = {}; for (const m of A) { const k = `${m.marketType} | ${m.period}`; tipi[k] = (tipi[k] || 0) + 1; }
console.log('tipi | periodo:', JSON.stringify(tipi));
const vuoi = m => /double|chance/i.test(m.marketType + m.marketName)
  || (/^totals$/i.test(m.marketType) && m.period === 'fulltime' && [0.5, 4.5].includes(+m.handicap))
  || (m.period !== 'fulltime' && (/^1x2$/i.test(m.marketType) || (/^totals$/i.test(m.marketType) && [0.5, 1.5].includes(+m.handicap))))
  || /corner|booking|card/i.test(m.marketType + ' ' + m.marketName);
const C = A.filter(vuoi);
for (const m of C.slice(0, 120)) console.log(' ', m.marketId, '|', m.marketName, '|', m.marketType, '|', m.period, '|', m.handicap, '|', JSON.stringify(m.outcomes?.map(o => o.outcomeName + ':' + o.outcomeId)));
const fx = await op('/fixtures', { tournamentId: 23, from: '2026-12-19', to: '2026-12-21' }), F = Array.isArray(fx) ? fx : fx?.data || [];
const f = F.find(f => /roma/i.test(f.participant1Name)) || F[0];
console.log('Serie A:', F.length, f && `${f.fixtureId} ${f.participant1Name}-${f.participant2Name} ${f.startTime}`);
if (f) {
  const o = await op('/odds', { fixtureId: f.fixtureId }), B = o?.bookmakerOdds || {};
  const ita = Object.keys(B).filter(b => /\.it$/.test(b)), ids = new Set(C.map(m => String(m.marketId)));
  const nomi = Object.fromEntries(C.map(m => [String(m.marketId), `${m.marketName} (${m.period}${m.handicap != null ? ' ' + m.handicap : ''})`]));
  const pr = (b, mid) => Object.entries(B[b]?.markets?.[mid]?.outcomes || {}).map(([oid, x]) => oid + '=' + Object.values(x.players || {})[0]?.price).join(' ');
  for (const mid of [...ids]) {
    const chi = ['pinnacle', ...ita].filter(b => B[b]?.markets?.[mid]);
    if (!chi.length) continue;
    console.log(`${mid} ${nomi[mid]}: pinnacle ${B.pinnacle?.markets?.[mid] ? pr('pinnacle', mid) : 'NO'} · italiani ${chi.filter(b => b !== 'pinnacle').length}/${ita.length} · es. ${chi.filter(b => b !== 'pinnacle').slice(0, 3).map(b => b + ' ' + pr(b, mid)).join(' ; ')}`);
  }
}
