// CENTRALE — lettura e modifica dei prodotti degli store direttamente sui loro repo GitHub.
// Ogni store ha catalogo.js (prezzi, nomi, visibilità) e strumenti/testi-modificati.json
// (testi cambiati dalla dashboard). Dopo il salvataggio il workflow "Rigenera pagine"
// del repo rifà le pagine HTML e Vercel ripubblica.
//
// Variabile su Vercel: GITHUB_TOKEN (token "fine-grained" con permesso Contents: Read and write
// sui repo degli store).

const vm = require('vm');

const REPO = {
  pijamamania:  { repo: 'yassineben2004-droid/PijamaMania', sito: 'https://pijamamania.it' },
  donidinatale: { repo: 'yassineben2004-droid/donidinatale', sito: 'https://www.donidinatale.it' },
  aftershift:   { repo: 'yassineben2004-droid/aftershift',   sito: 'https://aftershiftstore.shop' },
  soleo:        { repo: 'yassineben2004-droid/SoleoStore',   sito: 'https://soleostore.eu' },
  lanella:      { repo: 'yassineben2004-droid/LanellaStore', sito: 'https://lanella.art' },
  lucedifede:   { repo: 'yassineben2004-droid/lucedifede',   sito: 'https://lucedifede.it' },
  miciodojo:    { repo: 'yassineben2004-droid/miciodojostore', sito: 'https://miciodojo.it' },
  popdisegno:   { repo: 'yassineben2004-droid/popdisegnostore', sito: 'https://popdisegno.art' },
  ricciolina:   { repo: 'yassineben2004-droid/Negozi', cartella: 'ricciolina', sito: 'https://ricciolina.it' },
  giocabirba:   { repo: 'yassineben2004-droid/Negozi', cartella: 'giocabirba', sito: 'https://giocabirba-store.vercel.app' },
  cuoricotto:   { repo: 'yassineben2004-droid/Negozi', cartella: 'cuoricotto', sito: 'https://cuoricotto-store.vercel.app' },
  comodea:      { repo: 'yassineben2004-droid/Negozi', cartella: 'comodea', sito: 'https://comodea-store.vercel.app' },
  mestolina:    { repo: 'yassineben2004-droid/Negozi', cartella: 'mestolina', sito: 'https://mestolina-store.vercel.app' },
  trucchina:    { repo: 'yassineben2004-droid/Negozi', cartella: 'trucchina', sito: 'https://trucchina-store.vercel.app' }
};
const RAMO = 'main';
const TESTI = ['badge', 'sub', 'titolo', 'meta'];

/* ---------- GitHub ---------- */
async function gh(metodo, url, corpo) {
  const tok = process.env.GITHUB_TOKEN;
  if (!tok) throw Object.assign(new Error('Manca GITHUB_TOKEN su Vercel'), { codice: 'NO_TOKEN' });
  const r = await fetch('https://api.github.com' + url, {
    method: metodo,
    headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'centrale', 'X-GitHub-Api-Version': '2022-11-28',
      ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  if (r.status === 404 && metodo === 'GET') return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status + ': ' + (j.message || '')), { stato: r.status });
  return j;
}
async function leggiFile(store, file) {
  const j = await gh('GET', `/repos/${REPO[store].repo}/contents/${REPO[store].cartella ? REPO[store].cartella + "/" : ""}${file}?ref=${RAMO}`);
  if (!j) return null;
  return { testo: Buffer.from(j.content, 'base64').toString('utf8'), sha: j.sha };
}
async function scriviFile(store, file, testo, sha, messaggio) {
  return gh('PUT', `/repos/${REPO[store].repo}/contents/${REPO[store].cartella ? REPO[store].cartella + "/" : ""}${file}`, {
    message: messaggio, content: Buffer.from(testo, 'utf8').toString('base64'), branch: RAMO, ...(sha ? { sha } : {})
  });
}

/* ---------- catalogo.js: lettura ---------- */
function eseguiCatalogo(testo) {
  const ctx = { module: { exports: {} }, console: { log() {}, warn() {} } };
  ctx.exports = ctx.module.exports; ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(testo, ctx, { timeout: 500 });
  const C = (ctx.module.exports && ctx.module.exports.prodotti) ? ctx.module.exports : ctx.CATALOGO;
  if (!C || !C.prodotti) throw new Error('catalogo.js non leggibile');
  return C;
}

// testi di base delle pagine: il blocco "const T = { … };" del generatore
function testiBase(gen, C) {
  try {
    const i = gen.indexOf('const T = {');
    if (i < 0) return {};
    const j = fineBlocco(gen, gen.indexOf('{', i));
    const S2 = (C.sconti || {})[2], S3 = (C.sconti || {})[3];
    return vm.runInNewContext('(' + gen.slice(gen.indexOf('{', i), j + 1) + ')', { S2, S3, C, esc: s => s, fmt: v => (v / 100).toFixed(2).replace('.', ',') + ' €' }, { timeout: 500 }) || {};
  } catch (e) { return {}; }
}

/* ---------- catalogo.js: modifica chirurgica del testo ---------- */
// indice della graffa che chiude quella aperta in "da" (salta stringhe e commenti)
function fineBlocco(s, da) {
  let liv = 0;
  for (let i = da; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
      continue;
    }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 1; continue; }
    if (c === '{') liv++;
    else if (c === '}' && --liv === 0) return i;
  }
  throw new Error('blocco non chiuso');
}
function bloccoProdotto(src, id) {
  const m = new RegExp('^([ \\t]*)["\']?' + id + '["\']?: \\{[ \\t]*$', 'm').exec(src);
  if (!m) throw new Error('Prodotto ' + id + ' non trovato in catalogo.js');
  const apre = m.index + m[0].lastIndexOf('{');
  return { ini: apre + 1, fine: fineBlocco(src, apre), rientro: m[1] + '  ' };
}
// righe "chiave: valore," al primo livello del blocco prodotto
function righeTop(corpo) {
  const out = []; let liv = 0, pos = 0;
  for (const riga of corpo.split('\n')) {
    if (liv === 0) { const m = /^([ \t]*)["']?([a-zA-Z]+)["']?:\s/.exec(riga); if (m) out.push({ chiave: m[2], da: pos, a: pos + riga.length, riga }); }
    const pulita = riga.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '');
    for (const c of pulita) { if (c === '{' || c === '[' || c === '(') liv++; else if (c === '}' || c === ']' || c === ')') liv--; }
    pos += riga.length + 1;
  }
  return out;
}
const lettStr = v => "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, ' ') + "'";

function modificaCatalogo(src, id, campi) {
  const b = bloccoProdotto(src, id);
  let corpo = src.slice(b.ini, b.fine);
  const metti = (chiave, valore, dopo) => {
    const r = righeTop(corpo).find(x => x.chiave === chiave);
    if (valore == null) {                            // togli la riga
      if (r) corpo = corpo.slice(0, r.da) + corpo.slice(r.a + 1);
      return;
    }
    if (r) {
      const commento = (/,\s*(\/\/.*)$/.exec(r.riga) || [])[1];
      const nuova = b.rientro + chiave + ': ' + valore + ',' + (commento ? '   ' + commento : '');
      corpo = corpo.slice(0, r.da) + nuova + corpo.slice(r.a);
    } else {
      const ref = righeTop(corpo).find(x => x.chiave === dopo) || righeTop(corpo)[0];
      const nuova = b.rientro + chiave + ': ' + valore + ',';
      corpo = corpo.slice(0, ref.a + 1) + nuova + '\n' + corpo.slice(ref.a + 1);
    }
  };
  if ('nome' in campi) metti('nome', lettStr(campi.nome));
  if ('breve' in campi) metti('breve', lettStr(campi.breve));
  if ('prezzo' in campi) metti('prezzo', String(campi.prezzo));
  if ('prezzoPrima' in campi) metti('prezzoPrima', campi.prezzoPrima ? String(campi.prezzoPrima) : null, 'prezzo');
  if ('nascosto' in campi) metti('nascosto', campi.nascosto ? 'true' : null, 'breve');
  return src.slice(0, b.ini) + corpo + src.slice(b.fine);
}

module.exports = { REPO, TESTI, leggiFile, scriviFile, eseguiCatalogo, testiBase, modificaCatalogo };
