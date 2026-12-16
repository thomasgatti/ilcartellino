
## 16/12 — EXTRA: Coppa Italia con il modello completo della Serie A

- Le partite di Coppa Italia fra due squadre di Serie A (classifica della lega 55) passano da `cloud/coppa_sa.mjs`, chiamato da `extra.mjs` in un processo a sé: è lo stesso calcolo di `giornata.mjs` (saExport/saFinal: avversario diretto, testa calda, contesto quote, etichette Storico/Poca esperienza/Diffidato). Le righe EXTRA hanno due campi in più: avversario diretto (r[5]) e titolare % (r[6]); la partita ha `modello: 'serie_a'`. Se il modello non riesce, resta quello per paese con un `::warning`.
- Il tris EXTRA salvato dal server ora si sceglie come in pagina (2+1, regola del sostituto con `data.subq`, prime 7 per squadra, jointK 1,16, parità 5%). Prima era «due migliori + uno» senza sostituto: il tris mostrato prima del via e quello registrato potevano differire.
- Prima partita: Napoli–Fiorentina (16/12, aggiunta a mano in `extra_scelte.json`), pubblicata alle 20:40 sulle ufficiali: Gnonto, Viery, Lucca.
