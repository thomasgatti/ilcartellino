// Sonda (17/12/2026): punteggi e righe del tabellino ESPN di una notte per i giocatori cercati. Solo log. Uso: node sonda_live.mjs AAAAMMGG "Nome1|Nome2"
const [giorno, filtro] = [process.argv[2], new RegExp(process.argv[3] || 'Tatum|Antetokounmpo', 'i')];
const sb = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${giorno}`)).json();
for (const e of sb.events || []) {
  const c = e.competitions[0], sc = c.competitors.map(t => `${t.team.abbreviation} ${t.score}`).join(' - ');
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${e.id}`)).json(); const righe = [];
  for (const T of j.boxscore?.players || []) { const S = T.statistics?.[0]; if (!S) continue; const nm = S.names || S.labels;
    for (const a of S.athletes || []) if (filtro.test(a.athlete.displayName)) { const v = k => a.stats?.[nm.indexOf(k)]; righe.push(`${a.athlete.displayName}: ${a.didNotPlay ? 'non gioca' : `${v('MIN')}' ${v('PTS')} pt ${v('REB')} rb ${v('AST')} as, 3PT ${v('3PT')}`}`); } }
  for (const x of j.injuries || []) for (const i of x.injuries || []) if (filtro.test(i.athlete?.displayName || '')) righe.push(`${i.athlete.displayName}: ${i.status} (${i.details?.type || ''})`);
  console.log(`LIVE ${sc} · ${c.status.type.shortDetail}${righe.length ? ' | ' + righe.join(' | ') : ''}`);
}
