// Sonda (17/12/2026): partite di Conference di oggi su ESPN, tabellone a intervallo di date con le statistiche, squadre e campionati.
const S = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const j = async u => { const r = await fetch(u); return r.ok ? r.json() : { err: r.status }; };
const sb = await j(S + 'uefa.europa.conf/scoreboard?dates=20261217');
console.log('oggi:', sb.err || sb.events?.length);
for (const e of sb.events || []) { const c = e.competitions[0]; console.log(' ', e.id, e.date, c.competitors.map(t => t.homeAway + ':' + t.team.id + ':' + t.team.displayName).join(' | ')); }
const rg = await j(S + 'uefa.europa.conf/scoreboard?dates=20260701-20261216&limit=1000');
const ev = rg.events || [];
console.log('intervallo:', rg.err || ev.length, 'con angoli:', ev.filter(e => e.competitions[0].competitors.every(t => (t.statistics || []).some(s => s.name === 'wonCorners'))).length);
console.log('esempio stats:', JSON.stringify(ev[0]?.competitions[0].competitors[0].statistics?.map(s => s.name)));
const t0 = sb.events?.[0]?.competitions[0].competitors[0].team.id;
for (const u of [S + 'all/teams/' + t0, S + 'uefa.europa.conf/teams/' + t0, S + 'uefa.europa.conf/teams/' + t0 + '/schedule']) {
  const x = await j(u); console.log('\n' + u.replace(S, ''), x.err || JSON.stringify(x).slice(0, 700)); }
// campionati candidati: quante partite dal 1/7 e se hanno gli angoli
const LG = 'ned.1 por.1 tur.1 bel.1 gre.1 aut.1 cze.1 sco.1 sui.1 den.1 ukr.1 svk.1 pol.1 cyp.1 isr.1 nor.1 swe.1 cro.1 srb.1 rou.1 bul.1 hun.1 slo.1 svn.1 ire.1 fin.1 kaz.1 aze.1 arm.1 bih.1 mne.1 mkd.1 alb.1 isl.1 wal.1 nir.1 lux.1 mlt.1 ltu.1 lva.1 est.1 geo.1 mda.1 blr.1 fro.1 and.1 smr.1 gib.1 kos.1 ita.1 esp.1 eng.1 ger.1 fra.1 eng.2 ger.2 esp.2 ita.2 fra.2'.split(' ');
for (const l of LG) { const x = await j(S + l + '/scoreboard?dates=20260701-20261216&limit=1000'); const E = x.events || [];
  console.log('LEGA', l, x.err || E.length, 'angoli', E.filter(e => (e.competitions[0].competitors[0].statistics || []).some(s => s.name === 'wonCorners')).length); }
