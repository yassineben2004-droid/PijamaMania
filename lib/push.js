// CENTRALE — notifiche push sul telefono (Web Push, gratis, senza app store).
// Le chiavi VAPID si creano da sole la prima volta e restano nel database Neon:
// non serve nessuna variabile in più su Vercel.
const webpush = require('web-push');
const C = require('./centrale.js');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS c_config (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS c_push (endpoint TEXT PRIMARY KEY, sub TEXT NOT NULL, creato TIMESTAMPTZ NOT NULL DEFAULT now())`
];
let _pronto = null, _chiavi = null;
async function pronto() {
  if (!_pronto) _pronto = (async () => { for (const q of SCHEMA) await C.db().query(q); })().catch(e => { _pronto = null; throw e; });
  return _pronto;
}

async function chiavi() {
  if (_chiavi) return _chiavi;
  await pronto();
  const r = await C.db().query(`SELECT k, v FROM c_config WHERE k IN ('vapid_pub', 'vapid_priv')`);
  const m = Object.fromEntries(r.map(x => [x.k, x.v]));
  if (!m.vapid_pub || !m.vapid_priv) {
    const n = webpush.generateVAPIDKeys();
    await C.db().query(`INSERT INTO c_config (k, v) VALUES ('vapid_pub', $1), ('vapid_priv', $2) ON CONFLICT (k) DO NOTHING`, [n.publicKey, n.privateKey]);
    return chiavi();   // rilegge: se due richieste arrivano insieme, vale la prima chiave salvata
  }
  _chiavi = { pub: m.vapid_pub, priv: m.vapid_priv };
  webpush.setVapidDetails('mailto:' + (process.env.GMAIL_USER || 'centrale@pijamamania.it'), _chiavi.pub, _chiavi.priv);
  return _chiavi;
}

async function iscrivi(sub) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys) throw new Error('Iscrizione non valida');
  await pronto();
  await C.db().query(`INSERT INTO c_push (endpoint, sub) VALUES ($1, $2) ON CONFLICT (endpoint) DO UPDATE SET sub = $2`, [sub.endpoint, JSON.stringify(sub)]);
}
async function disiscrivi(endpoint) {
  await pronto();
  await C.db().query(`DELETE FROM c_push WHERE endpoint = $1`, [String(endpoint || '')]);
}

// manda a tutti i telefoni iscritti; toglie da solo quelli scaduti
async function inviaATutti(dati) {
  await chiavi();
  const subs = await C.db().query(`SELECT endpoint, sub FROM c_push`);
  let ok = 0;
  await Promise.all(subs.map(async r => {
    try { await webpush.sendNotification(JSON.parse(r.sub), JSON.stringify(dati), { TTL: 86400, urgency: 'high' }); ok++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await disiscrivi(r.endpoint).catch(() => {}); else console.error('push:', e.statusCode, e.body || e.message); }
  }));
  return { inviati: ok, iscritti: subs.length };
}

// testo della notifica per un pagamento Stripe riuscito
function notificaOrdine(pi) {
  const k = C.storeDelPagamento(pi);
  const nome = k ? C.STORE[k].nome : 'Nuovo store';
  const euro = (pi.amount / 100).toLocaleString('it-IT', { style: 'currency', currency: (pi.currency || 'eur').toUpperCase() });
  const prodotti = C.prodottiDelPagamento(pi);
  const m = pi.metadata || {};
  const det = Object.keys(m).filter(x => /^articolo_\d+$/.test(x)).map(x => m[x].split(' — ').slice(0, 2).join(' · '));
  return {
    title: `🛒 ${nome} · ${euro}`,
    body: (det.length ? det : prodotti).join('\n').slice(0, 220),
    url: '/centrale',
    tag: 'ordine-' + pi.id
  };
}

module.exports = { chiavi, iscrivi, disiscrivi, inviaATutti, notificaOrdine };
