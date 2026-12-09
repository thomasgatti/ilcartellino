// Testo di un PDF, riga per riga (pdfjs-dist, installato nel workflow con npm install --no-save pdfjs-dist@4.10.38).
// Le voci di testo della stessa pagina con la stessa altezza (±2 punti) formano una riga, in ordine da sinistra a destra.
export async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false }).promise;
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const items = (await (await doc.getPage(n)).getTextContent()).items.filter(i => i.str != null);
    const rows = [];
    for (const i of items) {
      const y = i.transform[5], x = i.transform[4];
      let r = rows.find(r => Math.abs(r.y - y) <= 2);
      if (!r) rows.push(r = { y, parts: [] });
      r.parts.push({ x, s: i.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      const line = r.parts.sort((a, b) => a.x - b.x).map(p => p.s).join(' ').replace(/\s+/g, ' ').trim();
      if (line) out.push(line);
    }
  }
  return out.join('\n');
}
