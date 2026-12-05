// CENTRALE — Ufficio Dropshipping AI: approvazioni + fascicolo prodotti.
//   Yasso (cookie della Centrale):
//     GET                                   → { approvazioni, prodotti, stati }
//     GET ?chiave=1                         → chiave per gli agenti (da mettere nel secret UFFICIO_CHIAVE su GitHub)
//     POST {azione:'decidi', id, esito:'si'|'no', nota}
//     POST {azione:'stato', id, stato}      → sposta un prodotto (idea, in_test, validato, store, scala, kill)
//     GET ?ordini=1                         → catalogo ordini per piano + ultimi ordini dati
//     POST {azione:'chat', piano, agente, nome, messaggio, storia}  → risposta dell'agente (Gemini) + ordine proposto
//     POST {azione:'ordina', piano, agente, ordine, parametri}       → fa partire il bot su GitHub (serve GITHUB_AZIONI)
//   Agenti (header x-ufficio-chiave):
//     POST {azione:'proponi', tipo, titolo, testo, dati, prodotto, chiave, agente}  → notifica sul telefono
//     POST {azione:'prodotto', id|nome, brand, stato, punteggio, scheda, evento}
//     GET ?decise_dopo=ISO                  → decisioni prese da Yasso dopo quel momento
const C = require('../lib/centrale.js');
const U = require('../lib/ufficio.js');
const P = require('../lib/push.js');
const O = require('../lib/ordini-ufficio.js');
const CH = require('../lib/chat-ufficio.js');

const ICONE = { prodotto: '🔎', crediti: '💳', kill: '🪦', store: '🛒', scala: '🚀', contenuti: '🎬', esperimento: '🧪', altro: '🧠' };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const io = C.autorizzato(req), agente = !io && U.agenteAutorizzato(req);
  if (!io && !agente) return res.status(401).json({ errore: 'Accesso richiesto' });
  try {
    const q = req.query || {};
    if (req.method === 'GET') {
      if (agente) return res.status(200).json({ decisioni: await U.decisioniDopo(q.decise_dopo), prodotti: await U.prodotti() });
      if (q.chiave) return res.status(200).json({ chiave: U.chiaveAgenti() });
      if (q.ordini) return res.status(200).json({ catalogo: O.ORDINI && Object.fromEntries(Object.entries(O.ORDINI).map(([k, o]) => [k, { titolo: o.titolo, per: o.per, tipo: o.tipo, spiega: o.spiega, campi: o.campi || [] }])),
        fatti: await U.ordini(), github: !!process.env.GITHUB_AZIONI, gemini: !!process.env.GEMINI_API_KEY });
      const [approvazioni, prodotti] = await Promise.all([U.approvazioni(), U.prodotti()]);
      return res.status(200).json({ approvazioni, prodotti, stati: U.STATI });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};
    if (io && b.azione === 'decidi') return res.status(200).json(await U.decidi(b.id, b.esito, b.nota));
    if (io && b.azione === 'stato') {
      if (!U.STATI.includes(b.stato)) return res.status(400).json({ errore: 'Stato non valido' });
      return res.status(200).json(await U.cambiaStato(b.id, b.stato, 'spostato a mano: ' + b.stato));
    }
    if (io && b.azione === 'chat') return res.status(200).json(await CH.chat(b));
    if (io && b.azione === 'ordina') {
      const d = await CH.datiUfficio(), piano = d.piani.find(p => p.id === b.piano);
      if (!piano) return res.status(400).json({ errore: 'Piano sconosciuto' });
      try {
        const r = await O.esegui(String(b.ordine || ''), b.parametri || {}, piano);
        await U.registraOrdine({ piano: piano.id, agente: b.agente, ordine: b.ordine, descrizione: r.descrizione, esito: r.gia ? 'già fatto' : 'inviato' });
        return res.status(200).json(r);
      } catch (e) {
        await U.registraOrdine({ piano: piano.id, agente: b.agente, ordine: b.ordine, esito: 'errore', errore: e.message }).catch(() => {});
        throw e;
      }
    }
    if (b.azione === 'prodotto') return res.status(200).json(await U.salvaProdotto(b, agente ? (b.agente || 'agente') : 'Yasso'));
    if (b.azione === 'proponi') {
      const r = await U.proponi(b, agente ? b.agente : 'Yasso');
      if (r.nuova && b.notifica !== false) {
        await P.inviaATutti({ title: `${ICONE[b.tipo] || '🧠'} Da approvare`, body: String(b.titolo).slice(0, 200),
          url: '/centrale#ufficio', tag: 'ufficio-' + r.id }).catch(e => console.error('push ufficio:', e.message));
      }
      return res.status(200).json(r);
    }
    return res.status(400).json({ errore: 'Azione sconosciuta' });
  } catch (e) {
    console.error('c-ufficio:', e);
    const s = e.codice === 'NO_DB' ? 503 : (typeof e.codice === 'number' ? e.codice : 500);
    return res.status(s).json({ errore: e.message });
  }
};
