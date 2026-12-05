// UFFICIO DROPSHIPPING AI — fascicolo prodotti + coda approvazioni (dentro la Centrale).
//
// Gli agenti (bot su GitHub Actions, attività programmate di Claude) propongono; Yasso approva dal telefono.
//   c_fascicolo     → un prodotto lungo tutto il percorso: idea → in_test → validato → store → scala / kill
//   c_approvazioni  → le decisioni che spettano a Yasso (GO prodotto, costi crediti, kill/store/scala, esperimenti)
//
// Accesso agenti: header  x-ufficio-chiave: <chiave>  (la chiave si vede nella Centrale → Ufficio → 🔑).
// È ricavata dalla password della Centrale, quindi non serve nessuna variabile nuova su Vercel.

const crypto = require('crypto');
const C = require('./centrale.js');

const STATI = ['idea', 'in_test', 'validato', 'store', 'scala', 'kill'];
const TIPI = ['prodotto', 'crediti', 'kill', 'store', 'scala', 'contenuti', 'esperimento', 'altro'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS c_fascicolo (
     id TEXT PRIMARY KEY,
     nome TEXT NOT NULL,
     brand TEXT,
     stato TEXT NOT NULL DEFAULT 'idea',
     punteggio INTEGER,
     scheda JSONB NOT NULL DEFAULT '{}'::jsonb,
     storia JSONB NOT NULL DEFAULT '[]'::jsonb,
     creato TIMESTAMPTZ NOT NULL DEFAULT now(),
     aggiornato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS c_approvazioni (
     id BIGSERIAL PRIMARY KEY,
     chiave TEXT UNIQUE,
     tipo TEXT NOT NULL,
     titolo TEXT NOT NULL,
     testo TEXT,
     dati JSONB NOT NULL DEFAULT '{}'::jsonb,
     prodotto TEXT,
     agente TEXT,
     stato TEXT NOT NULL DEFAULT 'attesa',
     nota TEXT,
     creato TIMESTAMPTZ NOT NULL DEFAULT now(),
     deciso TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS c_approvazioni_stato ON c_approvazioni (stato, creato DESC)`,
  `CREATE TABLE IF NOT EXISTS c_ordini (
     id BIGSERIAL PRIMARY KEY,
     piano TEXT NOT NULL,
     agente TEXT,
     ordine TEXT NOT NULL,
     descrizione TEXT,
     esito TEXT NOT NULL DEFAULT 'inviato',
     errore TEXT,
     creato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`
];
let _pronto = null;
async function pronto() {
  if (!_pronto) _pronto = (async () => { for (const q of SCHEMA) await C.db().query(q); })().catch(e => { _pronto = null; throw e; });
  return _pronto;
}

/* ---------- chiave degli agenti ---------- */
function chiaveAgenti() {
  const p = process.env.CENTRALE_PASSWORD || process.env.ORDINI_CHIAVE || '';
  if (p.length < 8) return '';
  return 'uf_' + crypto.createHmac('sha256', 'ufficio-agenti:' + p).update('v1').digest('base64url').slice(0, 32);
}
function agenteAutorizzato(req) {
  const k = chiaveAgenti(), h = String(req.headers['x-ufficio-chiave'] || '');
  if (!k || !h) return false;
  const a = crypto.createHash('sha256').update(h).digest(), b = crypto.createHash('sha256').update(k).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- utilità ---------- */
const testo = (v, n) => String(v == null ? '' : v).slice(0, n);
const slug = s => testo(s, 80).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const oggetto = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};

/* ---------- approvazioni ---------- */
async function proponi(b, agente) {
  await pronto();
  const tipo = TIPI.includes(b.tipo) ? b.tipo : 'altro';
  const titolo = testo(b.titolo, 160).trim();
  if (!titolo) throw Object.assign(new Error('Titolo mancante'), { codice: 400 });
  const dati = JSON.stringify(oggetto(b.dati)).slice(0, 60000);
  // chiave = stessa proposta già fatta: non la ripete (gli agenti girano ogni giorno)
  const r = await C.db().query(
    `INSERT INTO c_approvazioni (chiave, tipo, titolo, testo, dati, prodotto, agente)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (chiave) DO NOTHING RETURNING id`,
    [b.chiave ? testo(b.chiave, 200) : null, tipo, titolo, testo(b.testo, 4000), dati,
     b.prodotto ? slug(b.prodotto) : null, testo(agente || b.agente || 'agente', 60)]);
  return r[0] ? { id: Number(r[0].id), nuova: true } : { nuova: false };
}

async function decidi(id, esito, nota) {
  await pronto();
  if (!['si', 'no'].includes(esito)) throw Object.assign(new Error('Esito non valido'), { codice: 400 });
  const r = await C.db().query(
    `UPDATE c_approvazioni SET stato = $2, nota = $3, deciso = now() WHERE id = $1 AND stato = 'attesa'
     RETURNING id, tipo, prodotto, dati`, [Number(id), esito, testo(nota, 1000) || null]);
  if (!r[0]) throw Object.assign(new Error('Già decisa o inesistente'), { codice: 409 });
  // effetti automatici sul fascicolo: GO prodotto → in_test, kill → kill, store → store, scala → scala
  const a = r[0], nuovo = { prodotto: 'in_test', kill: 'kill', store: 'store', scala: 'scala' }[a.tipo];
  if (esito === 'si' && a.prodotto && nuovo) await cambiaStato(a.prodotto, nuovo, `approvato: ${a.tipo}`);
  return { ok: true, tipo: a.tipo, dati: typeof a.dati === 'string' ? JSON.parse(a.dati) : a.dati };
}

async function approvazioni() {
  await pronto();
  return C.db().query(
    `(SELECT * FROM c_approvazioni WHERE stato = 'attesa' ORDER BY creato DESC LIMIT 100)
     UNION ALL
     (SELECT * FROM c_approvazioni WHERE stato <> 'attesa' ORDER BY deciso DESC LIMIT 40)`);
}

// per gli agenti: decisioni prese dopo un certo momento (così sanno cosa fare)
async function decisioniDopo(ts) {
  await pronto();
  return C.db().query(`SELECT * FROM c_approvazioni WHERE stato <> 'attesa' AND deciso > $1::timestamptz ORDER BY deciso`,
    [isNaN(Date.parse(ts)) ? '1970-01-01' : ts]);
}

/* ---------- fascicolo prodotti ---------- */
async function salvaProdotto(b, chi) {
  await pronto();
  const id = slug(b.id || b.nome);
  if (!id || !b.nome && !b.id) throw Object.assign(new Error('Prodotto senza nome'), { codice: 400 });
  const stato = STATI.includes(b.stato) ? b.stato : null;
  const p = Number.isFinite(+b.punteggio) && b.punteggio !== null && b.punteggio !== '' ? Math.round(+b.punteggio) : null;
  const ev = JSON.stringify([{ t: new Date().toISOString(), chi: testo(chi, 40), cosa: testo(b.evento || (stato ? 'stato: ' + stato : 'aggiornato'), 300) }]);
  await C.db().query(
    `INSERT INTO c_fascicolo (id, nome, brand, stato, punteggio, scheda, storia)
     VALUES ($1, COALESCE(NULLIF($2, ''), $1), $3, COALESCE($4, 'idea'), $5, $6::jsonb, $7::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       nome = COALESCE(NULLIF($2, ''), c_fascicolo.nome),
       brand = COALESCE(NULLIF($3, ''), c_fascicolo.brand),
       stato = COALESCE($4, c_fascicolo.stato),
       punteggio = COALESCE($5, c_fascicolo.punteggio),
       scheda = c_fascicolo.scheda || $6::jsonb,
       storia = (c_fascicolo.storia || $7::jsonb),
       aggiornato = now()`,
    [id, testo(b.nome, 120), testo(b.brand, 80) || null, stato, p, JSON.stringify(oggetto(b.scheda)).slice(0, 60000), ev]);
  return { id };
}
const cambiaStato = (id, stato, evento, chi) => salvaProdotto({ id, stato, evento }, chi || 'Yasso');

async function prodotti() {
  await pronto();
  return C.db().query(`SELECT id, nome, brand, stato, punteggio, scheda, storia, creato, aggiornato FROM c_fascicolo ORDER BY aggiornato DESC LIMIT 300`);
}

/* ---------- ordini dati dagli agenti dell'app Ufficio ---------- */
async function registraOrdine(o) {
  await pronto();
  await C.db().query(`INSERT INTO c_ordini (piano, agente, ordine, descrizione, esito, errore) VALUES ($1, $2, $3, $4, $5, $6)`,
    [testo(o.piano, 60), testo(o.agente, 60) || null, testo(o.ordine, 40), testo(o.descrizione, 400) || null, o.esito || 'inviato', o.errore ? testo(o.errore, 400) : null]);
}
async function ordini() {
  await pronto();
  return C.db().query(`SELECT * FROM c_ordini ORDER BY creato DESC LIMIT 30`);
}

module.exports = { registraOrdine, ordini, STATI, TIPI, pronto, chiaveAgenti, agenteAutorizzato, proponi, decidi, approvazioni, decisioniDopo,
  salvaProdotto, cambiaStato, prodotti, slug };
