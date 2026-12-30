// CENTRALE — la dashboard unica di tutti gli store (stile Shopify).
// Funzioni comuni a api/c-evento.js (raccoglie le visite), api/c-login.js e api/c-dati.js.
//
// Variabili su Vercel (progetto pijamamania):
//   DATABASE_URL       → si crea da sola collegando Neon (Vercel → Storage → Neon)
//   CENTRALE_PASSWORD  → facoltativa; se manca la password è ORDINI_CHIAVE
//   STRIPE_SECRET_KEY  → c'è già (lo Stripe è unico per tutti gli store)

const crypto = require('crypto');

/* Gli store: chiave usata dallo script ct.js  →  nome come compare nella
   descrizione del pagamento Stripe ("PijamaMania — …", "AfterShift — …"). */
const STORE = {   // colore ed emoji: come lo store appare nella dashboard
  pijamamania:   { nome: 'PijamaMania', stripe: 'PijamaMania', colore: '#4f8cff', emoji: '🦈', sito: 'https://pijamamania.it' },
  donidinatale:  { nome: 'Doni di Natale', stripe: 'Doni di Natale', colore: '#e5484d', emoji: '🎄', sito: 'https://www.donidinatale.it' },
  aftershift:    { nome: 'AfterShift', stripe: 'AfterShift', colore: '#14b8a6', emoji: '🦶', sito: 'https://aftershiftstore.shop' },
  soleo:         { nome: 'Soleo', stripe: 'Soleo', colore: '#ff9f43', emoji: '🩴', sito: 'https://soleostore.eu' },
  lucedifede:    { nome: 'Luce di Fede', stripe: 'Luce di Fede', colore: '#e8c468', emoji: '✝️', sito: 'https://lucedifede.it' },
  lanella:       { nome: 'Lanella', stripe: 'Lanella', colore: '#c9a27e', emoji: '🐑', sito: 'https://lanella.art' },
  miciodojo:     { nome: 'MicioDojo', stripe: 'MicioDojo', colore: '#a78bfa', emoji: '🐱', sito: 'https://miciodojo.it' },
  popdisegno:    { nome: 'PopDisegno', stripe: 'PopDisegno', colore: '#ff5ca8', emoji: '🖍️', sito: 'https://popdisegno.art' },
  ricciolina:    { nome: 'Ricciolina', stripe: 'Ricciolina', colore: '#d977f0', emoji: '💇', sito: 'https://ricciolina.it' },
  giocabirba:    { nome: 'GiocaBirba', stripe: 'GiocaBirba', colore: '#3fcf8e', emoji: '🏎️', sito: 'https://giocabirba-store.vercel.app' },
  cuoricotto:    { nome: 'CuoriCotto', stripe: 'CuoriCotto', colore: '#ff6b6b', emoji: '💘', sito: 'https://cuoricotto-store.vercel.app' },
  comodea:       { nome: 'Comodea', stripe: 'Comodea', colore: '#38bdf8', emoji: '🪑', sito: 'https://comodea-store.vercel.app' },
  mestolina:     { nome: 'Mestolina', stripe: 'Mestolina', colore: '#f7b32b', emoji: '🥄', sito: 'https://mestolina-store.vercel.app' },
  trucchina:     { nome: 'Trucchina', stripe: 'Trucchina', colore: '#e4123b', emoji: '🖤', sito: 'https://trucchina-store.vercel.app' }
};
const EVENTI = ['page_view', 'view_item', 'add_to_cart', 'view_cart', 'begin_checkout', 'add_payment_info', 'purchase'];

/* ---------- database (Neon Postgres, piano gratuito) ---------- */
let _db = null, _pronto = null;
function db() {
  if (_db) return _db;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw Object.assign(new Error('Database non collegato'), { codice: 'NO_DB' });
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(url);
  _db = { query: (t, p) => sql.query(t, p || []) };
  return _db;
}
function usaDb(d) { _db = d; _pronto = null; }   // per i test

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS c_eventi (
     id BIGSERIAL PRIMARY KEY,
     ts TIMESTAMPTZ NOT NULL DEFAULT now(),
     giorno DATE NOT NULL,
     store TEXT NOT NULL,
     ev TEXT NOT NULL,
     vid TEXT NOT NULL,
     sid TEXT NOT NULL,
     pagina TEXT,
     prodotti TEXT,
     valore INTEGER,
     pezzi INTEGER,
     fonte TEXT,
     disp TEXT,
     paese TEXT,
     pi TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS c_eventi_giorno ON c_eventi (giorno, store)`,
  `CREATE INDEX IF NOT EXISTS c_eventi_pi ON c_eventi (pi) WHERE pi IS NOT NULL`,
  // store creati dall'agente Brand e sito (si aggiungono a quelli scritti qui sopra)
  `CREATE TABLE IF NOT EXISTS c_negozi (
     slug TEXT PRIMARY KEY,
     nome TEXT NOT NULL,
     dominio TEXT,
     stato TEXT NOT NULL DEFAULT 'bozza',
     dati JSONB NOT NULL DEFAULT '{}'::jsonb,
     creato TIMESTAMPTZ NOT NULL DEFAULT now(),
     aggiornato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`
];
async function caricaNegozi() {   // gli store dell'agente entrano in STORE (ordini, conti, Ufficio…)
  const righe = await db().query(`SELECT slug, nome, dominio FROM c_negozi WHERE stato IN ('online', 'in_costruzione')`).catch(() => []);
  for (const r of righe) if (!STORE[r.slug]) STORE[r.slug] = { nome: r.nome, stripe: r.nome, dominio: r.dominio, agente: true,
    sito: r.dominio ? 'https://' + r.dominio : 'https://' + r.slug + '-store.vercel.app' };
}
async function pronto() {
  if (!_pronto) _pronto = (async () => { for (const q of SCHEMA) await db().query(q); await caricaNegozi(); })()
    .catch(e => { _pronto = null; throw e; });
  return _pronto;
}

/* ---------- giorni nel fuso di Roma ---------- */
const FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });
const giornoRoma = d => FMT.format(d || new Date());      // 'YYYY-MM-DD'
// mezzanotte di Roma di un giorno 'YYYY-MM-DD' → secondi unix
function inizioGiorno(g) {
  const [y, m, d] = g.split('-').map(Number);
  const t0 = Date.UTC(y, m - 1, d);
  const ore = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t0));
  return Math.floor((t0 - ore * 3600e3) / 1000);         // Roma è avanti di 1h (inverno) o 2h (estate)
}
const giornoValido = g => /^\d{4}-\d{2}-\d{2}$/.test(g || '') && !isNaN(Date.parse(g));

/* ---------- da dove arriva il visitatore ---------- */
function fonte(ref, utm, ua) {
  ua = String(ua || '');
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook';
  if (/musical_ly|TikTok|BytedanceWebview|ByteLocale|trill_/i.test(ua)) return 'TikTok';
  const u = String(utm || '').toLowerCase();
  if (u) {
    if (/^(ig|insta)/.test(u)) return 'Instagram';
    if (/^(fb|face|meta)/.test(u)) return 'Facebook';
    if (/tiktok|^tt/.test(u)) return 'TikTok';
    if (/google/.test(u)) return 'Google';
    if (/youtube|^yt/.test(u)) return 'YouTube';
  }
  let h = '';
  try { h = new URL(ref).hostname.replace(/^www\./, ''); } catch (e) {}
  if (!h) return u ? u.slice(0, 30) : 'Diretto';
  if (/instagram\.com$/.test(h)) return 'Instagram';
  if (/facebook\.com$|fb\.com$|fb\.me$/.test(h)) return 'Facebook';
  if (/tiktok\.com$/.test(h)) return 'TikTok';
  if (/(^|\.)google\./.test(h)) return 'Google';
  if (/youtube\.com$|youtu\.be$/.test(h)) return 'YouTube';
  if (/pijamamania\.it$|donidinatale\.it$|aftershiftstore\.shop$|ciabattepazze\.it$|soleostore\.eu$|lucedifede\.it$|lanella\.art$|vercel\.app$/.test(h)) return 'Diretto';
  if (/stripe\.com$/.test(h)) return null;               // ritorno dal pagamento: non è una fonte
  return h.slice(0, 40);
}
const dispositivo = ua => /iPad|Tablet/i.test(ua) ? 'Tablet' : (/Mobi|Android|iPhone/i.test(ua) ? 'Mobile' : 'Desktop');
const eBot = ua => !ua || /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|monitor/i.test(ua);

/* ---------- accesso con password (cookie firmato, 30 giorni) ---------- */
const password = () => process.env.CENTRALE_PASSWORD || process.env.ORDINI_CHIAVE || '';
function firma(scad) {
  return crypto.createHmac('sha256', 'centrale:' + password()).update(String(scad)).digest('base64url');
}
function cookieAccesso() {
  const scad = Date.now() + 30 * 86400e3;
  return `cz=${scad}.${firma(scad)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
}
function autorizzato(req) {
  if (password().length < 8) return false;
  const m = /(?:^|;\s*)cz=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
  if (!m || +m[1] < Date.now()) return false;
  const a = Buffer.from(m[2]), b = Buffer.from(firma(m[1]));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordGiusta(p) {
  const v = password();
  if (v.length < 8 || typeof p !== 'string') return false;
  const a = crypto.createHash('sha256').update(p).digest(), b = crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(a, b);
}

// quello che serve alla pagina per disegnare gli store
const infoStore = () => Object.fromEntries(Object.entries(STORE).map(([k, s]) => [k, { nome: s.nome, colore: s.colore || '', emoji: s.emoji || '', sito: s.sito || '' }]));

/* ---------- da che store arriva un pagamento Stripe ---------- */
function storeDelPagamento(pi) {
  // 1) etichetta esplicita messa dal sito al momento del pagamento (metadata.negozio)
  const n = String(((pi && pi.metadata) || {}).negozio || '');
  if (STORE[n]) return n;
  // 2) altrimenti dal nome del negozio all'inizio della descrizione ("PijamaMania — …")
  const d = String((pi && pi.description) || '');
  if (d.startsWith('Ciabatte Pazze')) return 'soleo';   // vecchio nome di Soleo
  for (const [k, s] of Object.entries(STORE)) if (d.startsWith(s.stripe)) return k;
  return null;
}
// "Nome — dettagli — 44,90 €" → nome del prodotto
function prodottiDelPagamento(pi) {
  const m = pi.metadata || {};
  const k = Object.keys(m).filter(x => /^articolo_\d+$/.test(x));
  if (!k.length) return [m.prodotto || String(pi.description || '').split(' — ')[1] || 'Prodotto'];
  return k.map(x => m[x].split(' — ')[0]);
}

module.exports = { caricaNegozi, infoStore, STORE, EVENTI, db, usaDb, pronto, giornoRoma, inizioGiorno, giornoValido, fonte, dispositivo, eBot,
  cookieAccesso, autorizzato, passwordGiusta, storeDelPagamento, prodottiDelPagamento };
