// MOTORE NEGOZI — genera uno store completo (stesso motore di MicioDojo/Lanella/Ricciolina) da un negozio.json.
//   modello: cartella _motore del repo "negozi" (testi con segnaposto {{...}} e marcatori /*TESTI*/ /*PRODOTTI*/ /*ORDINE*/)
//   uscita: mappa { percorso: testo } con le pagine HTML già generate (node strumenti/genera-pagine.js)
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');

function chiaro(hex) {
  const n = parseInt(String(hex).slice(1), 16), m = x => Math.round(x + (255 - x) * 0.88);
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(m).map(x => x.toString(16).padStart(2, '0')).join('');
}
const SLUG = /^[a-z][a-z0-9]{2,29}$/;

function controlla(n) {
  const err = [];
  if (!SLUG.test(n.slug || '')) err.push('slug: solo lettere minuscole e numeri, 3-30 caratteri');
  for (const k of ['nome', 'dominio', 'prefisso', 'accento', 'nav', 'prodotto_breve', 'unita_plurale', 'emoji', 'confezione']) if (!n[k]) err.push('manca ' + k);
  if (!/^#[0-9a-f]{6}$/i.test(n.accento || '')) err.push('accento: colore #rrggbb');
  if (!/^[A-Z]{2,3}$/.test(n.prefisso || '')) err.push('prefisso: 2-3 lettere maiuscole');
  if (!n.home || !n.home.h1) err.push('manca home.h1');
  if (!Array.isArray(n.ordine) || !n.ordine.length) err.push('manca ordine dei prodotti');
  for (const id of n.ordine || []) { if (!n.prodotti || !n.prodotti[id]) err.push('manca il prodotto ' + id); if (!n.testi || !n.testi[id]) err.push('mancano i testi di ' + id); }
  if (err.length) throw Object.assign(new Error('negozio.json non valido: ' + err.join('; ')), { codice: 400 });
}

function sostituisci(testo, n) {
  const h = n.home || {}, foto1 = (n.prodotti[n.ordine[0]].foto || [])[0] || 'img/' + n.slug + '-1.jpg';
  const v = {
    NOME: n.nome, SLUG: n.slug, MARCHIO: (n.marchio || n.nome).toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 22), DOMINIO: n.dominio,
    PREFISSO: n.prefisso, ACCENTO: n.accento, ACCENTO_CHIARO: chiaro(n.accento), SCONTO2: (n.sconti || {})[2] ?? 15, SCONTO3: (n.sconti || {})[3] ?? 20,
    UNITA_PLURALE: n.unita_plurale, NAV: n.nav, PRODOTTO_BREVE: n.prodotto_breve, HOME_META: h.meta || '', HOME_H1: h.h1, HOME_SUB: h.sub || '',
    HOME_ALT: h.alt || n.nome, FOTO1: foto1, EMOJI: n.emoji, PERCHE_TITOLO: h.perche_titolo || '', PERCHE_TESTO: h.perche_testo || '', CONFEZIONE: n.confezione
  };
  let s = testo.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, k) => (k in v ? String(v[k]) : m));
  s = s.replace(/\/\*TESTI\*\/[\s\S]*?\/\*FINE\*\//, JSON.stringify(n.testi, null, 2))
    .replace(/\/\*PRODOTTI\*\/[\s\S]*?\/\*FINE\*\//, JSON.stringify(n.prodotti, null, 2))
    .replace(/\/\*ORDINE\*\/[\s\S]*?\/\*FINE\*\//, JSON.stringify(n.ordine));
  return s;
}

function leggimi(n) {
  const p = n.prodotti[n.ordine[0]];
  return `# ${n.nome} — store · ${n.dominio}

Creato dall'agente **Brand e sito** dell'Ufficio Dropshipping AI. Motore: sito statico + checkout Stripe sul dominio + email di conferma.
Pagamenti nella Centrale (pijamamania.it/centrale) con \`metadata.negozio = '${n.slug}'\`; visite con \`ct.js data-store="${n.slug}"\`.
Configurazione in \`negozio.json\`; per cambiare prezzi o testi modifica \`catalogo.js\` / \`strumenti/genera-pagine.js\` e poi \`node strumenti/genera-pagine.js\`.

| Prodotto | Prezzo | Bundle |
|---|---|---|
| ${p.nome} | ${(p.prezzo / 100).toFixed(2).replace('.', ',')} € | 2 pezzi -${(n.sconti || {})[2] ?? 15}%, 3 o più -${(n.sconti || {})[3] ?? 20}% |

Numeri d'ordine: ${n.prefisso}-xxxxxxxx. Niente prezzi barrati (Omnibus). Consegna indicata solo nelle FAQ, in modo vago.

## Prima di mandare traffico
- [ ] Il prodotto del fornitore corrisponde ai testi (caratteristiche promesse)
- [ ] Foto ${p.foto.map(f => f.replace('img/', '')).slice(0, 1)} … (1 = principale), img/logo.png, img/favicon.png
- [ ] Dominio ${n.dominio} collegato al progetto Vercel e email info@${n.dominio} (inoltro)
- [ ] Stripe → Payment method domains: ${n.dominio}
- [ ] ID pixel in meta.js + variabili META su Vercel (facoltativo, per le ads)
- [ ] Ordine di prova con \`checkout.html?codice=<CODICE_TEST>\`
`;
}

// modello = { percorso: testo }  (solo file di testo; i binari li copia chi fa il commit)
function genera(n, modello) {
  controlla(n);
  const out = {};
  for (const [p, t] of Object.entries(modello)) out[p] = sostituisci(t, n);
  out['negozio.json'] = JSON.stringify(n, null, 2) + '\n';
  out['LEGGIMI.md'] = leggimi(n);
  // genera le pagine HTML con lo script del motore, in una cartella temporanea
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neg-'));
  try {
    for (const [p, t] of Object.entries(out)) { fs.mkdirSync(path.join(dir, path.dirname(p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); }
    execFileSync(process.execPath, [path.join(dir, 'strumenti/genera-pagine.js')], { cwd: dir, timeout: 20000, stdio: 'pipe' });
    out['index.html'] = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    out['vercel.json'] = fs.readFileSync(path.join(dir, 'vercel.json'), 'utf8');
    for (const id of n.ordine) { const f = n.prodotti[id].pagina; out[f] = fs.readFileSync(path.join(dir, f), 'utf8'); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return out;
}

module.exports = { genera, controlla, chiaro, SLUG };
