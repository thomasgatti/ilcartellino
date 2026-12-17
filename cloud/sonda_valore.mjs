// Sonda (17/12/2026): Pinnacle e bookmaker italiani su OddsPapi, mercati 1X2 e over/under gol. 3 richieste.
const K = process.env.ODDSPAPI_KEY_ANGOLI; const sleep = ms => new Promise(r => setTimeout(r, ms));
const op = async (p, q) => { await sleep(3500); const u = new URL('https://api.oddspapi.io/v4' + p); for (const [k, v] of Object.entries({ ...q, apiKey: K })) u.searchParams.set(k, v); const r = await fetch(u); const t = await r.text(); if (!r.ok) { console.log(p, r.status, t.slice(0, 200)); return null; } return JSON.parse(t); };
const mk = await op('/markets', { sportId: 10 }), A = Array.isArray(mk) ? mk : mk?.data || [];
console.log('mercati:', A.length);
for (const m of A.filter(m => m.period === 'fulltime' && (/^1x2$/i.test(m.marketType) || (/^totals$/i.test(m.marketType) && [1.5, 2.5, 3.5].includes(+m.handicap)) || /^(btts|both)/i.test(m.marketType))))
  console.log(' ', m.marketId, m.marketName, m.marketType, m.handicap, JSON.stringify(m.outcomes?.map(o => o.outcomeName + ':' + o.outcomeId)));
const fx = await op('/fixtures', { tournamentId: 23, from: '2026-12-19', to: '2026-12-22' }), F = Array.isArray(fx) ? fx : fx?.data || [];
console.log('Serie A:', F.length, F.slice(0, 3).map(f => f.fixtureId + ' ' + f.participant1Name + '-' + f.participant2Name + ' ' + f.startTime).join(' | '));
if (F[0]) { const o = await op('/odds', { fixtureId: F[0].fixtureId });
  const B = o?.bookmakerOdds || {}; console.log('bookmaker (senza filtro):', Object.keys(B).length, Object.keys(B).join(','));
  for (const b of ['pinnacle', 'sisal.it', 'bet365.it', 'snai.it', 'eurobet.it', 'goldbet.it', 'lottomatica.it', 'betfair.it', 'planetwin365.it', 'betflag.it', 'better.it']) {
    const M = B[b]?.markets; if (!M) { console.log(' ', b, 'assente'); continue; }
    const pr = (mid, oid) => Object.values(M[mid]?.outcomes?.[oid]?.players || {})[0]?.price;
    console.log(' ', b, 'mercati', Object.keys(M).length, '| 101:', [101, 102, 103].map(x => pr(101, x)).join('/'), '| ids esempio', Object.keys(M).slice(0, 12).join(','));
  } }
