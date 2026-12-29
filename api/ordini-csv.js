// Ordini per il fornitore — un solo endpoint (per restare entro le 12 funzioni del piano Hobby).
//
// 1) EXPORT CSV classico PijamaMania (link col ?chiave=, retrocompatibile):
//    https://pijamamania.it/api/ordini-csv?chiave=LA_TUA_CHIAVE            ultimi 7 giorni
//    ...&giorni=30   ...&da=2026-11-21   ...&barbie=no|solo   ...&solo_nuovi=1
//
// 2) PAGINA ORDINI della Centrale (tutti gli store), usata da centrale.html:
//    GET  /api/ordini-csv?vista=centrale&stato=da_evadere|evasi&store=&giorni=30
//         → { ordini:[...], store_nomi, totale, totale_cent, stripe }
//    POST /api/ordini-csv   body { ids:[...], azione }
//         'csv'      → segna gli ordini come evasi E restituisce il CSV  → { csv, segnati, ids }
//         'csv_solo' → solo CSV, senza segnare                           → { csv, ids }
//         'segna'    → segna evasi senza CSV                             → { segnati, ids }
//         'annulla'  → toglie il contrassegno evaso                      → { annullati, ids }
//
// Lo "stato evaso" vive nei metadata Stripe: evaso='si', evaso_il='YYYY-MM-DD'.
// È indipendente dall'invio automatico al fornitore del webhook (fornitore_inviato):
// qui decidi tu a mano quali ordini mandare e pagare, e vale per TUTTI gli store.
//
// Variabile su Vercel: ORDINI_CHIAVE (≥12 caratteri) per il link col ?chiave=.
// Contiene dati dei clienti: i link non vanno condivisi.

const Stripe = require('stripe');
const O = require('../lib/ordini.js');
const C = require('../lib/centrale.js');   // chi è entrato nella Centrale può usare l'endpoint senza chiave

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const eEvaso = pi => (pi.metadata || {}).evaso === 'si';
const nomeStore = s => (C.STORE[s] && C.STORE[s].nome) || s;

/* ---------- pagina Ordini della Centrale (multi-store) ---------- */

// intestazione CSV generica, buona per qualsiasi fornitore (in inglese)
const INTESTAZIONE = ['Order ID', 'Date', 'Store', 'Product', 'Variant', 'Qty',
  'Customer', 'Phone', 'Email', 'Address', 'City', 'Province', 'ZIP', 'Country'];

// CSV con BOM + CRLF (Excel-friendly), intestazione nostra + una riga per articolo
function toCsv(righe) {
  const cella = v => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [INTESTAZIONE, ...righe].map(r => r.map(cella).join(',')).join('\r\n') + '\r\n';
}

function variante(a) {
  return [a.colore, a.taglia ? 'size ' + a.taglia : '', a.ciabatte ? 'slippers ' + a.ciabatte : '']
    .filter(Boolean).join(' / ');
}

function righeCentrale(pi, s) {
  const sp = O.spedizione(pi);
  const data = new Date(pi.created * 1000).toISOString().slice(0, 10);
  const num = '#' + pi.id.slice(-8).toUpperCase();
  return O.articoli(pi).map(a => [num, data, nomeStore(s), a.prodotto, variante(a), '1',
    sp.nome, sp.telefono, pi.receipt_email || '', sp.via, sp.citta, sp.provincia, sp.cap, sp.paese]);
}

function ordineDa(pi, s, rimborsato) {
  const sp = O.spedizione(pi);
  return {
    id: pi.id, store: s, creato: pi.created, giorno: C.giornoRoma(new Date(pi.created * 1000)),
    importo: pi.amount_received || pi.amount, rimborsato: rimborsato || 0,
    prodotti: O.articoli(pi).map(a => a.testo),
    cliente: sp.nome, email: pi.receipt_email || '', tel: sp.telefono,
    via: sp.via, cap: sp.cap, citta: sp.citta, prov: sp.provincia, paese: sp.paese,
    evaso: eEvaso(pi), evaso_il: (pi.metadata || {}).evaso_il || '',
    fornitore: (pi.metadata || {}).fornitore_inviato === 'si'
  };
}

async function elenco(stato, st, giorni) {
  const gg = Math.min(Math.max(parseInt(giorni, 10) || 30, 1), 120);
  const gte = Math.floor(Date.now() / 1000) - gg * 86400;
  const out = [];
  let letti = 0;
  for await (const pi of stripe.paymentIntents.list({ created: { gte }, limit: 100, expand: ['data.latest_charge'] })) {
    if (++letti > 6000) break;
    if (pi.status !== 'succeeded' || (pi.metadata || {}).ordine_di_prova === 'si') continue;
    const s = C.storeDelPagamento(pi);
    if (!s || (st && s !== st)) continue;
    const ch = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : {};
    const rimborsato = ch.amount_refunded || 0;
    const evaso = eEvaso(pi);
    if (stato === 'evasi') { if (!evaso) continue; }
    else { if (evaso || rimborsato >= (pi.amount_received || pi.amount)) continue; }
    out.push(ordineDa(pi, s, rimborsato));
  }
  return out.sort((x, y) => y.creato - x.creato);
}

/* ---------- handler ---------- */

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  // ===== POST: azioni della pagina Ordini (solo Centrale) =====
  if (req.method === 'POST') {
    if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });
    if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ errore: 'Stripe non collegato' });
    await C.pronto().catch(() => {});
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
        try { pi = await stripe.paymentIntents.retrieve(id); } catch (e) { continue; }
        if (pi.status !== 'succeeded' || (pi.metadata || {}).ordine_di_prova === 'si') continue;
        const s = C.storeDelPagamento(pi);
        if (!s) continue;
        okIds.push(id);
        if (azione === 'csv' || azione === 'csv_solo') righe.push(...righeCentrale(pi, s));
        if (azione === 'csv' || azione === 'segna') {
          if (!eEvaso(pi)) await stripe.paymentIntents.update(id, { metadata: { evaso: 'si', evaso_il: oggi } });
          segnati++;
        } else if (azione === 'annulla') {
          await stripe.paymentIntents.update(id, { metadata: { evaso: '', evaso_il: '' } });
          annullati++;
        }
      }
    } catch (err) {
      console.error('ordini-csv azione:', err.message);
      return res.status(500).json({ errore: 'Errore con Stripe, riprova tra poco' });
    }
    if (azione === 'annulla') return res.status(200).json({ annullati, ids: okIds });
    if (azione === 'segna') return res.status(200).json({ segnati, ids: okIds });
    righe.sort((a, b) => (a[2] + a[1] + a[0]).localeCompare(b[2] + b[1] + b[0]));
    const risposta = { csv: toCsv(righe), ids: okIds };
    if (azione === 'csv') risposta.segnati = segnati;
    return res.status(200).json(risposta);
  }

  const q = req.query || {};

  // ===== GET lista JSON per la pagina Ordini della Centrale =====
  if (q.vista === 'centrale') {
    if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });
    if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ errore: 'Stripe non collegato' });
    await C.pronto().catch(() => {});
    const store_nomi = Object.fromEntries(Object.entries(C.STORE).map(([k, s]) => [k, s.nome]));
    const stato = q.stato === 'evasi' ? 'evasi' : 'da_evadere';
    const st = C.STORE[q.store] ? q.store : '';
    try {
      const ordini = await elenco(stato, st, q.giorni);
      const totale_cent = ordini.reduce((n, o) => n + o.importo - o.rimborsato, 0);
      return res.status(200).json({ stato, store: st || 'tutti', giorni: Math.min(Math.max(parseInt(q.giorni, 10) || 30, 1), 120),
        ordini, totale: ordini.length, totale_cent, store_nomi, store_info: C.infoStore(), stripe: true });
    } catch (err) {
      console.error('ordini-csv elenco:', err.message);
      return res.status(200).json({ stato, store: st || 'tutti', ordini: [], totale: 0, totale_cent: 0, store_nomi, store_info: C.infoStore(), stripe: false, errore: 'Stripe non risponde' });
    }
  }

  // ===== GET CSV classico PijamaMania (link col ?chiave=, retrocompatibile) =====
  const chiave = process.env.ORDINI_CHIAVE || '';
  const conChiave = chiave.length >= 12 && q.chiave === chiave;
  if (!conChiave && !C.autorizzato(req)) return res.status(403).send('Accesso negato');

  const giorni = Math.min(Math.max(parseInt(q.giorni, 10) || 7, 1), 90);
  const daData = /^\d{4}-\d{2}-\d{2}$/.test(q.da || '') ? Date.parse(q.da + 'T00:00:00+01:00') / 1000 : NaN;
  const da = Math.max(isNaN(daData) ? Math.floor(Date.now() / 1000) - giorni * 86400 : daData,
    Math.floor(Date.now() / 1000) - 90 * 86400);
  const barbie = q.barbie === 'no' || q.barbie === 'solo' ? q.barbie : '';

  try {
    const righe = [];
    let letti = 0;
    for await (const pi of stripe.paymentIntents.list({ created: { gte: da }, limit: 100 })) {
      if (++letti > 3000) break;
      if (pi.status !== 'succeeded' || !O.eDiPijamaMania(pi) || O.eDiProva(pi)) continue;
      const flag = barbie === 'solo' ? 'fornitore_barbie_inviato' : 'fornitore_inviato';
      if (q.solo_nuovi && (pi.metadata || {})[flag] === 'si') continue;
      righe.push(...O.righeCsv(pi, barbie));
    }
    righe.sort((a, b) => a[1].localeCompare(b[1]));
    const oggi = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ordini-pijamamania${barbie === 'solo' ? '-barbie' : barbie === 'no' ? '-senza-barbie' : ''}-${oggi}.csv"`);
    return res.status(200).send(O.csv(righe));
  } catch (err) {
    console.error('Errore export ordini:', err);
    return res.status(500).send('Errore nel leggere gli ordini');
  }
};
