// UFFICIO — piano FINANZA: incassi veri da Stripe, costi prodotto, spese, profitto e report serale.
//
//   c_costi  → costo unitario per prodotto: prima STIMATO (dal link del fornitore / prezzi dei competitor, con Gemini
//              + ricerca Google), poi DEFINITIVO quando Yasso fa il sourcing dal suo fornitore privato dopo la prima vendita.
//   c_spese  → spese a mano (ads, abbonamenti, crediti, campioni…) per store e giorno.
//   Commissioni Stripe: lette esatte dalla transazione di ogni pagamento.
//
//   profitto = incassato − rimborsi − commissioni Stripe − costo merce (pezzi × costo unitario) − spese

const Stripe = require('stripe');
const C = require('./centrale.js');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS c_config (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS c_costi (
     chiave TEXT PRIMARY KEY,
     store TEXT,
     prodotto TEXT NOT NULL,
     stimato INTEGER,
     definitivo INTEGER,
     spedizione INTEGER,
     link TEXT,
     fonte TEXT,
     nota TEXT,
     dettagli JSONB NOT NULL DEFAULT '{}'::jsonb,
     aggiornato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS c_spese (
     id BIGSERIAL PRIMARY KEY,
     giorno DATE NOT NULL,
     store TEXT,
     voce TEXT NOT NULL,
     importo INTEGER NOT NULL,
     nota TEXT,
     creato TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS c_spese_giorno ON c_spese (giorno)`
];
let _pronto = null;
async function pronto() {
  await C.pronto();
  if (!_pronto) _pronto = (async () => { for (const q of SCHEMA) await C.db().query(q); })().catch(e => { _pronto = null; throw e; });
  return _pronto;
}

const VOCI = ['ads', 'crediti AI', 'abbonamenti', 'campioni', 'dominio', 'altro'];
const chiaveCosto = (store, prodotto) => (store || '*') + '|' + String(prodotto || '').trim().toLowerCase();
const cent = v => { const n = Math.round(parseFloat(String(v).replace(',', '.')) * 100); return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? n : null; };
const euro = c => (c / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

/* ---------- costi ---------- */
async function costi() {
  await pronto();
  const { rows } = await C.db().query(`SELECT * FROM c_costi ORDER BY aggiornato DESC`);
  return rows;
}
async function salvaCosto(b) {
  await pronto();
  const prodotto = String(b.prodotto || '').trim().slice(0, 160);
  if (!prodotto) throw Object.assign(new Error('Manca il prodotto'), { codice: 400 });
  const store = C.STORE[b.store] ? b.store : null;
  const campi = { stimato: b.stimato, definitivo: b.definitivo, spedizione: b.spedizione };
  const v = {}; for (const [k, x] of Object.entries(campi)) if (x !== undefined && x !== '') v[k] = x === null ? null : cent(x);
  const { rows } = await C.db().query(
    `INSERT INTO c_costi (chiave, store, prodotto, stimato, definitivo, spedizione, link, fonte, nota, dettagli)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
     ON CONFLICT (chiave) DO UPDATE SET
       stimato = CASE WHEN $11::boolean THEN EXCLUDED.stimato ELSE c_costi.stimato END,
       definitivo = CASE WHEN $12::boolean THEN EXCLUDED.definitivo ELSE c_costi.definitivo END,
       spedizione = CASE WHEN $13::boolean THEN EXCLUDED.spedizione ELSE c_costi.spedizione END,
       link = COALESCE(EXCLUDED.link, c_costi.link), fonte = COALESCE(EXCLUDED.fonte, c_costi.fonte),
       nota = COALESCE(EXCLUDED.nota, c_costi.nota), dettagli = c_costi.dettagli || EXCLUDED.dettagli, aggiornato = now()
     RETURNING *`,
    [chiaveCosto(store, prodotto), store, prodotto, v.stimato ?? null, v.definitivo ?? null, v.spedizione ?? null,
      b.link ? String(b.link).slice(0, 500) : null, b.fonte ? String(b.fonte).slice(0, 80) : null, b.nota ? String(b.nota).slice(0, 500) : null,
      JSON.stringify(b.dettagli || {}), 'stimato' in v, 'definitivo' in v, 'spedizione' in v]);
  return rows[0];
}
// costo unitario (merce + spedizione) di un prodotto venduto: definitivo > stimato; prima cerca per store, poi generico
function costoDi(mappa, store, prodotto) {
  const r = mappa[chiaveCosto(store, prodotto)] || mappa[chiaveCosto(null, prodotto)];
  if (!r) return null;
  const base = r.definitivo ?? r.stimato;
  if (base == null) return null;
  return { unit: base + (r.spedizione || 0), tipo: r.definitivo != null ? 'definitivo' : 'stimato' };
}

/* ---------- spese ---------- */
async function salvaSpesa(b) {
  await pronto();
  const importo = cent(b.importo);
  if (!importo) throw Object.assign(new Error('Importo non valido'), { codice: 400 });
  const giorno = C.giornoValido(b.giorno) ? b.giorno : C.giornoRoma();
  const { rows } = await C.db().query(`INSERT INTO c_spese (giorno, store, voce, importo, nota) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [giorno, C.STORE[b.store] ? b.store : null, VOCI.includes(b.voce) ? b.voce : 'altro', importo, b.nota ? String(b.nota).slice(0, 300) : null]);
  return rows[0];
}
async function eliminaSpesa(id) {
  await pronto();
  await C.db().query(`DELETE FROM c_spese WHERE id = $1`, [Number(id) || 0]);
  return { ok: true };
}

/* ---------- incassi Stripe ---------- */
async function pagamenti(da, a) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const gte = C.inizioGiorno(da), lt = C.inizioGiorno(new Date(Date.parse(a) + 86400e3).toISOString().slice(0, 10));
  const out = []; let letti = 0;
  for await (const pi of stripe.paymentIntents.list({ created: { gte, lt }, limit: 100, expand: ['data.latest_charge.balance_transaction'] })) {
    if (++letti > 4000) break;
    if (pi.status !== 'succeeded' || (pi.metadata || {}).ordine_di_prova === 'si') continue;
    const store = C.storeDelPagamento(pi); if (!store) continue;
    const ch = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : {};
    const bt = ch.balance_transaction && typeof ch.balance_transaction === 'object' ? ch.balance_transaction : null;
    const importo = pi.amount_received || pi.amount;
    // commissione esatta se c'è la transazione, altrimenti stima tariffa carte UE (1,5% + 0,25 €)
    const commissione = bt ? bt.fee : Math.round(importo * .015 + 25);
    out.push({ id: pi.id, store, giorno: C.giornoRoma(new Date(pi.created * 1000)), importo, rimborsato: ch.amount_refunded || 0,
      commissione, commissione_esatta: !!bt, prodotti: C.prodottiDelPagamento(pi) });
  }
  return out;
}

/* ---------- conto economico di un periodo ---------- */
async function conto(da, a, { pag } = {}) {
  await pronto();
  const [lista, rc, rs] = await Promise.all([
    pag || pagamenti(da, a),
    C.db().query(`SELECT * FROM c_costi`),
    C.db().query(`SELECT id, giorno::text AS giorno, store, voce, importo, nota FROM c_spese WHERE giorno BETWEEN $1::date AND $2::date ORDER BY giorno DESC, id DESC`, [da, a])
  ]);
  const mappa = Object.fromEntries(rc.rows.map(r => [r.chiave, r]));
  const vuoto = () => ({ ordini: 0, incassato: 0, rimborsi: 0, commissioni: 0, merce: 0, spese: 0, pezzi_senza_costo: 0, profitto: 0 });
  const tot = vuoto(), perStore = {}, perProd = {}, giorni = {};
  const S = s => (perStore[s] = perStore[s] || vuoto());
  const G = g => (giorni[g] = giorni[g] || vuoto());
  for (const p of lista) {
    for (const x of [tot, S(p.store), G(p.giorno)]) { x.ordini++; x.incassato += p.importo; x.rimborsi += p.rimborsato; x.commissioni += p.commissione; }
    // ricavo per pezzo: l'incasso diviso sui pezzi dell'ordine (i bundle non hanno il prezzo per articolo)
    const quota = Math.round((p.importo - p.rimborsato) / Math.max(1, p.prodotti.length));
    for (const nome of p.prodotti) {
      const k = p.store + '|' + nome, c = costoDi(mappa, p.store, nome);
      const pr = perProd[k] = perProd[k] || { store: p.store, nome, pezzi: 0, ricavi: 0, merce: 0, costo_unit: c ? c.unit : null, costo_tipo: c ? c.tipo : 'manca' };
      pr.pezzi++; pr.ricavi += quota;
      if (c) { pr.merce += c.unit; for (const x of [tot, S(p.store), G(p.giorno)]) x.merce += c.unit; }
      else for (const x of [tot, S(p.store), G(p.giorno)]) x.pezzi_senza_costo++;
    }
  }
  for (const s of rs.rows) { tot.spese += s.importo; if (s.store) S(s.store).spese += s.importo; G(s.giorno).spese += s.importo; }
  const chiudi = x => { x.profitto = x.incassato - x.rimborsi - x.commissioni - x.merce - x.spese; x.margine = x.incassato ? Math.round(x.profitto / x.incassato * 1000) / 10 : null; return x; };
  [tot, ...Object.values(perStore), ...Object.values(giorni)].forEach(chiudi);
  const prodotti = Object.values(perProd).map(p => ({ ...p, profitto: p.ricavi - p.merce, margine: p.ricavi ? Math.round((p.ricavi - p.merce) / p.ricavi * 1000) / 10 : null }))
    .sort((x, y) => y.ricavi - x.ricavi);
  return { da, a, totale: tot, store: perStore, giorni, prodotti, spese: rs.rows,
    commissioni_esatte: lista.every(p => p.commissione_esatta), store_nomi: Object.fromEntries(Object.entries(C.STORE).map(([k, s]) => [k, s.nome])) };
}

/* ---------- stima costo con Gemini + ricerca Google ---------- */
async function stimaCosto({ prodotto, store, link, prezzo }) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error('Manca GEMINI_API_KEY su Vercel'), { codice: 400 });
  prodotto = String(prodotto || '').trim().slice(0, 160);
  if (!prodotto) throw Object.assign(new Error('Manca il prodotto'), { codice: 400 });
  const prompt = `Sei l'analista costi di un'azienda di dropshipping italiana. Stima il COSTO DAL FORNITORE (AliExpress/CJ/1688 o simili) del prodotto qui sotto, spedizione verso l'Italia compresa a parte.
Prodotto: ${prodotto}
${link ? 'Link fornitore o competitor: ' + String(link).slice(0, 400) : ''}
${prezzo ? 'Prezzo a cui lo vendiamo: ' + prezzo + ' €' : ''}
Cerca su Google il prodotto da fornitori e i prezzi dei competitor che lo vendono. Se il prezzo di vendita dei competitor è P, nel dropshipping il costo fornitore tipico è il 15-30% di P: usalo per controllare la stima.
Rispondi SOLO con un JSON valido, senza testo prima o dopo:
{"costo_eur": numero (prezzo unitario fornitore), "spedizione_eur": numero (spedizione standard in Italia per 1 pezzo), "affidabilita": "alta"|"media"|"bassa", "competitor": [{"nome": "...", "prezzo_eur": numero}], "fornitori": [{"nome": "...", "prezzo_eur": numero}], "spiegazione": "2 frasi in italiano"}`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || 'gemini-flash-latest'}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: .2 } }),
    signal: AbortSignal.timeout(25000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Gemini ' + r.status + ': ' + ((j.error && j.error.message) || ''));
  const testo = (((j.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || '').join('') || '';
  const m = testo.match(/\{[\s\S]*\}/);
  let out; try { out = JSON.parse(m ? m[0] : testo); } catch (e) { throw new Error('Stima non leggibile, riprova'); }
  const fonti = ((((j.candidates || [])[0] || {}).groundingMetadata || {}).groundingChunks || []).map(g => g.web && { titolo: g.web.title, url: g.web.uri }).filter(Boolean).slice(0, 6);
  const riga = await salvaCosto({ prodotto, store, stimato: out.costo_eur, spedizione: out.spedizione_eur, link, fonte: 'stima AI (' + (out.affidabilita || 'media') + ')',
    dettagli: { stima: { ...out, fonti, quando: new Date().toISOString() } } });
  return { costo: riga, stima: out, fonti };
}

/* ---------- report serale ---------- */
async function report({ forza } = {}) {
  await pronto();
  const oggi = C.giornoRoma(), ieri = C.giornoRoma(new Date(Date.now() - 86400e3)), da7 = C.giornoRoma(new Date(Date.now() - 6 * 86400e3));
  if (!forza) {
    const { rows } = await C.db().query(`SELECT v FROM c_config WHERE k = 'finanza_report_giorno'`);
    if (rows[0] && rows[0].v === oggi) return { gia: true };
  }
  const pag = await pagamenti(ieri, oggi);
  const settimana = await conto(da7, oggi);
  const [cO, cI] = await Promise.all([conto(oggi, oggi, { pag: pag.filter(p => p.giorno === oggi) }), conto(ieri, ieri, { pag: pag.filter(p => p.giorno === ieri) })]);
  const o = cO.totale, i = cI.totale, w = settimana.totale;
  const delta = i.incassato ? Math.round((o.incassato - i.incassato) / i.incassato * 100) : null;
  const migliori = Object.entries(cO.store).sort((x, y) => y[1].profitto - x[1].profitto).slice(0, 3)
    .map(([k, s]) => `${C.STORE[k].nome} ${s.ordini} ord · ${euro(s.profitto)}`);
  const top = cO.prodotti[0];
  const avvisi = [];
  if (o.pezzi_senza_costo) avvisi.push(`${o.pezzi_senza_costo} pezzi senza costo: stima o inserisci il costo nel piano Finanza`);
  const senzaDef = cO.prodotti.filter(p => p.costo_tipo === 'stimato').map(p => p.nome);
  if (senzaDef.length) avvisi.push(`Prima vendita fatta per ${senzaDef.slice(0, 3).join(', ')}: fai il sourcing e metti il costo definitivo`);
  const titolo = o.ordini ? `💶 Oggi ${o.ordini} ordini · profitto ${euro(o.profitto)}` : '💶 Oggi nessun ordine';
  const corpo = [
    `Incassato ${euro(o.incassato)}${delta != null ? ` (${delta >= 0 ? '+' : ''}${delta}% su ieri)` : ''}, margine ${o.margine ?? 0}%.`,
    migliori.length ? migliori.join(' · ') : '',
    top ? `Top: ${top.nome} (${top.pezzi} pz)` : '',
    `7 giorni: ${w.ordini} ordini, profitto ${euro(w.profitto)}.`,
    ...avvisi
  ].filter(Boolean).join('\n');
  const dati = { giorno: oggi, oggi: o, ieri: i, settimana: w, store: cO.store, prodotti: cO.prodotti.slice(0, 8), avvisi, titolo, corpo, creato: new Date().toISOString() };
  await C.db().query(`INSERT INTO c_config (k, v) VALUES ('finanza_report_giorno', $1), ('finanza_report', $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [oggi, JSON.stringify(dati)]);
  return { inviato: true, titolo, corpo, dati };
}
async function ultimoReport() {
  await pronto();
  const { rows } = await C.db().query(`SELECT v FROM c_config WHERE k = 'finanza_report'`).catch(() => ({ rows: [] }));
  try { return rows[0] ? JSON.parse(rows[0].v) : null; } catch (e) { return null; }
}

module.exports = { VOCI, costi, salvaCosto, salvaSpesa, eliminaSpesa, conto, stimaCosto, report, ultimoReport, euro, cent };
