// UFFICIO — memoria degli agenti (le chat restano salvate) + allarmi sul telefono.
const crypto = require('crypto');
const C = require('./centrale.js');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS c_config (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS c_chat (
     id BIGSERIAL PRIMARY KEY,
     piano TEXT NOT NULL,
     agente TEXT NOT NULL,
     ruolo TEXT NOT NULL,
     testo TEXT NOT NULL,
     extra JSONB NOT NULL DEFAULT '{}'::jsonb,
     creato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS c_chat_agente ON c_chat (piano, agente, id DESC)`,
  `CREATE TABLE IF NOT EXISTS c_allarmi (
     chiave TEXT PRIMARY KEY,
     piano TEXT,
     testo TEXT,
     inviato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS c_memoria (
     id BIGSERIAL PRIMARY KEY,
     testo TEXT NOT NULL,
     chi TEXT,
     tag TEXT,
     creato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`
];
let _pronto = null;
async function pronto() {
  await C.pronto();
  if (!_pronto) _pronto = (async () => { for (const q of SCHEMA) await C.db().query(q); })().catch(e => { _pronto = null; throw e; });
  return _pronto;
}

/* ---------- chat salvate ---------- */
const pulisci = (v, n) => String(v || '').slice(0, n);
async function salva(piano, agente, righe) {
  await pronto();
  for (const r of (righe || []).slice(0, 6)) {
    const testo = pulisci(r.testo, 4000).trim(); if (!testo) continue;
    const extra = {}; for (const k of ['ordine', 'inoltra', 'claude']) if (r[k]) extra[k] = r[k];
    await C.db().query(`INSERT INTO c_chat (piano, agente, ruolo, testo, extra) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [pulisci(piano, 60), pulisci(agente, 80), r.ruolo === 'io' ? 'io' : 'ai', testo, JSON.stringify(extra)]);
  }
}
async function storia(piano, agente, n = 30) {
  await pronto();
  const rows = await C.db().query(`SELECT ruolo, testo, extra, creato FROM c_chat WHERE piano = $1 AND agente = $2 ORDER BY id DESC LIMIT $3`,
    [pulisci(piano, 60), pulisci(agente, 80), Math.min(100, n)]);
  return rows.reverse().map(r => ({ ruolo: r.ruolo, testo: r.testo, ...(typeof r.extra === 'string' ? JSON.parse(r.extra) : r.extra || {}), quando: r.creato }));
}
// quello che Yasso ha detto di recente a tutti gli agenti (lo legge il Boss)
async function recenti(n = 20) {
  await pronto();
  return C.db().query(`SELECT piano, agente, testo, creato FROM c_chat WHERE ruolo = 'io' ORDER BY id DESC LIMIT $1`, [n]);
}

/* ---------- memoria GENERALE condivisa: la sanno TUTTI gli agenti ---------- */
// fatti, decisioni, preferenze e stato dei progetti che valgono per tutto l'ufficio.
// Ogni agente la legge nel suo contesto; la scrive quando Yasso dice qualcosa da ricordare.
async function ricorda(testo, chi, tag) {
  await pronto();
  const t = pulisci(testo, 1000).trim();
  if (t.length < 4) return null;
  const gia = await C.db().query(`SELECT 1 FROM c_memoria WHERE testo = $1 AND creato > now() - interval '30 days'`, [t]);
  if (gia.length) return { gia: true };
  const rows = await C.db().query(`INSERT INTO c_memoria (testo, chi, tag) VALUES ($1,$2,$3) RETURNING id, creato`,
    [t, pulisci(chi, 80) || null, pulisci(tag, 40) || null]);
  return { id: rows[0].id, creato: rows[0].creato };
}
async function generale(n = 25) {
  await pronto();
  const rows = await C.db().query(`SELECT testo, chi, tag, creato FROM c_memoria ORDER BY id DESC LIMIT $1`, [Math.min(100, n)]);
  return rows.map(r => ({ testo: r.testo, chi: r.chi, tag: r.tag, quando: r.creato }));
}

/* ---------- allarmi: una notifica per allarme, ripetuta al massimo ogni 12 ore ---------- */
async function allarmi(lista) {
  await pronto();
  const nuovi = [];
  for (const a of (lista || []).slice(0, 30)) {
    const testo = pulisci(a.testo, 200), piano = pulisci(a.piano, 60); if (!testo) continue;
    const chiave = crypto.createHash('sha1').update(piano + '|' + testo.replace(/\d+/g, '#')).digest('hex');
    const gia = await C.db().query(`SELECT 1 FROM c_allarmi WHERE chiave = $1 AND inviato > now() - interval '12 hours'`, [chiave]);
    if (gia.length) continue;
    await C.db().query(`INSERT INTO c_allarmi (chiave, piano, testo) VALUES ($1,$2,$3) ON CONFLICT (chiave) DO UPDATE SET inviato = now(), testo = EXCLUDED.testo`, [chiave, piano, testo]);
    const r = [1];
    if (r.length) nuovi.push({ piano, nome: pulisci(a.nome, 60), testo });
  }
  return nuovi;
}

module.exports = { salva, storia, recenti, allarmi, ricorda, generale };
