// CENTRALE — pagina Ordini: ordini da evadere / già evasi, export CSV per il fornitore
// e marcatura "evaso" (pagato e mandato al fornitore), così non si fa confusione tra
// gli ordini ancora da pagare e quelli già spediti e pagati.
//
//   GET  /api/c-ordini?stato=da_evadere|evasi&store=&giorni=30
//        → { ordini:[...], store_nomi:{...}, stripe:true, totale, totale_cent }
//
//   POST /api/c-ordini   body { ids:[...], azione }
//        azione 'csv'      → segna gli ordini come evasi E restituisce il CSV  → { csv, segnati, ids }
//        azione 'csv_solo' → solo CSV, senza segnare                           → { csv, ids }
//        azione 'segna'    → segna evasi senza CSV                             → { segnati, ids }
//        azione 'annulla'  → toglie il contrassegno evaso (rimette da evadere) → { annullati, ids }
//
// Lo "stato evaso" vive nei metadata del pagamento Stripe: evaso='si', evaso_il='YYYY-MM-DD'.
// È indipendente dall'invio automatico al fornitore del webhook (fornitore_inviato):
// qui decidi tu, a mano, quali ordini mandare e pagare, e vale per TUTTI gli store.
//
// Accesso: solo chi è entrato nella Centrale (cookie). Contiene dati dei clienti.

const Stripe = require('stripe');
const C = require('../lib/centrale.js');
const O = require('../lib/ordini.js');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const eEvaso = pi => (pi.metadata || {}).evaso === 'si';
const nomeStore = s => (C.STORE[s] && C.STORE[s].nome) || s;

// intestazione CSV generica, buona per qualsiasi fornitore (in inglese)
const INTESTAZIONE = ['Order ID', 'Date', 'Store', 'Product', 'Variant', 'Qty',
  'Customer', 'Phone', 'Email', 'Address', 'City', 'Province', 'ZIP', 'Country'];

// CSV con BOM + CRLF (Excel-friendly), intestazione nostra + una riga per articolo
function toCsv(righe) {
  const cella = v => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [INTESTAZIONE, ...righe].map(r => r.map(cella).join(',')).join('\r\n') + '\r\n';
}

// la variante leggibile a partire dai dettagli dell'articolo (colore / taglia / ciabatte)
function variante(a) {
  return [a.colore, a.taglia ? 'size ' + a.taglia : '', a.ciabatte ? 'slippers ' + a.ciabatte : '']
    .filter(Boolean).join(' / ');
}

// un pagamento Stripe → righe CSV (una per articolo)
function righeCsv(pi, s) {
  const sp = O.spedizione(pi);
  const data = new Date(pi.created * 1000).toISOString().slice(0, 10);
  const num = '#' + pi.id.slice(-8).toUpperCase();
  return O.articoli(pi).map(a => [num, data, nomeStore(s), a.prodotto, variante(a), '1',
    sp.nome, sp.telefono, pi.receipt_email || '', sp.via, sp.citta, sp.provincia, sp.cap, sp.paese]);
}

// un pagamento Stripe → oggetto ordine leggero per l'elenco nella Centrale
function ordineDa(pi, s, rimborsato) {
  const sp = O.spedizione(pi);
  return {
    id: pi.id, store: s, creato: pi.created, giorno: C.giornoRoma(new Date(pi.created * 1000)),
    importo: pi.amount_received || pi.amount, rimborsato: rimborsato || 0,
    prodotti: O.articoli(pi).map(a => a.testo),
    cliente: sp.nome, citta: sp.citta, paese: sp.paese,
    evaso: eEvaso(pi), evaso_il: (pi.metadata || {}).evaso_il || '',
    fornitore: (pi.metadata || {}).fornitore_inviato === 'si'
  };
}

// scorre gli ultimi `giorni` di pagamenti e tiene quelli validi per lo stato richiesto
async function elenco(stato, st, giorni) {
  const gg = Math.min(Math.max(parseInt(giorni, 10) || 30, 1), 120);
  const gte = Math.floor(Date.now() / 1000) - gg * 86400;
  const out = [];
  let letti = 0;   // l'account Stripe è condiviso con altri store: tetto di sicurezza
  for await (const pi of stripe.paymentIntents.list({ created: { gte }, limit: 100, expand: ['data.latest_charge'] })) {
    if (++letti > 6000) break;
    if (pi.status !== 'succeeded' || (pi.metadata || {}).ordine_di_prova === 'si') continue;
    const s = C.storeDelPagamento(pi);
    if (!s || (st && s !== st)) continue;
    const ch = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : {};
    const rimborsato = ch.amount_refunded || 0;
    const evaso = eEvaso(pi);
    if (stato === 'evasi') { if (!evaso) continue; }
    else { if (evaso || rimborsato >= (pi.amount_received || pi.amount)) continue; }   // da evadere: no già evasi, no rimborsati del tutto
    out.push(ordineDa(pi, s, rimborsato));
  }
  return out.sort((x, y) => y.creato - x.creato);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ errore: 'Stripe non collegato' });

  await C.pronto().catch(() => {});   // carica anche gli store creati dall'agente
  const store_nomi = Object.fromEntries(Object.entries(C.STORE).map(([k, s]) => [k, s.nome]));

  // ---------- elenco ----------
  if (req.method === 'GET') {
    const q = req.query || {};
    const stato = q.stato === 'evasi' ? 'evasi' : 'da_evadere';
    const st = C.STORE[q.store] ? q.store : '';
    try {
      const ordini = await elenco(stato, st, q.giorni);
      const totale_cent = ordini.reduce((n, o) => n + o.importo - o.rimborsato, 0);
      return res.status(200).json({ stato, store: st || 'tutti', giorni: Math.min(Math.max(parseInt(q.giorni, 10) || 30, 1), 120),
        ordini, totale: ordini.length, totale_cent, store_nomi, stripe: true });
    } catch (err) {
      console.error('c-ordini elenco:', err.message);
      return res.status(200).json({ stato, store: st || 'tutti', ordini: [], totale: 0, totale_cent: 0, store_nomi, stripe: false, errore: 'Stripe non risponde' });
    }
  }

  // ---------- CSV + marcatura ----------
  if (req.method === 'POST') {
    let b = req.body;
    try { if (typeof b === 'string') b = JSON.parse(b); } catch (e) { b = {}; }
    b = b || {};
    const azione = ['csv', 'csv_solo', 'segna', 'annulla'].includes(b.azione) ? b.azione : 'csv';
    const ids = Array.isArray(b.ids) ? b.ids.filter(x => typeof x === 'string').slice(0, 500) : [];
    if (!ids.length) return res.status(400).json({ errore: 'Nessun ordine selezionato' });

    const oggi = C.giornoRoma();
    const righe = [];
    const okIds = [];
    let segnati = 0, annullati = 0;
    try {
      for (const id of ids) {
        let pi;
        try { pi = await stripe.paymentIntents.retrieve(id); } catch (e) { continue; }   // id non valido: salto
        if (pi.status !== 'succeeded' || (pi.metadata || {}).ordine_di_prova === 'si') continue;
        const s = C.storeDelPagamento(pi);
        if (!s) continue;
        okIds.push(id);

        if (azione === 'csv' || azione === 'csv_solo') righe.push(...righeCsv(pi, s));

        if (azione === 'csv' || azione === 'segna') {
          if (!eEvaso(pi)) { await stripe.paymentIntents.update(id, { metadata: { evaso: 'si', evaso_il: oggi } }); }
          segnati++;
        } else if (azione === 'annulla') {
          await stripe.paymentIntents.update(id, { metadata: { evaso: '', evaso_il: '' } });
          annullati++;
        }
      }
    } catch (err) {
      console.error('c-ordini azione:', err.message);
      return res.status(500).json({ errore: 'Errore con Stripe, riprova tra poco' });
    }

    if (azione === 'annulla') return res.status(200).json({ annullati, ids: okIds });
    if (azione === 'segna') return res.status(200).json({ segnati, ids: okIds });

    righe.sort((a, b) => (a[2] + a[1] + a[0]).localeCompare(b[2] + b[1] + b[0]));   // per store, data, ordine
    const risposta = { csv: toCsv(righe), ids: okIds };
    if (azione === 'csv') risposta.segnati = segnati;
    return res.status(200).json(risposta);
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
};
