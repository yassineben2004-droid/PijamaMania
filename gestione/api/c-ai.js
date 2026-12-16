// CENTRALE — assistente AI (Google Gemini, chiave gratuita da aistudio.google.com).
//   POST { messaggio, storia: [{ruolo:'io'|'ai', testo}] }
//   → { risposta, modifiche: [{ store, id, campi, riassunto }] }
// L'AI NON salva niente da sola: propone le modifiche, Yasso tocca "Applica" e la
// Centrale le manda a /api/c-prodotti (stessi controlli della modifica a mano).
// Variabili su Vercel: GEMINI_API_KEY (obbligatoria), GEMINI_MODEL (facoltativa).

const C = require('../lib/centrale.js');
const G = require('../lib/prodotti-centrale.js');
const prodotti = require('./c-prodotti.js');

const MODELLO = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const eur = v => (v / 100).toFixed(2).replace('.', ',') + ' €';

async function contesto() {
  const out = [];
  await Promise.all(Object.keys(G.REPO).map(async store => {
    try {
      const { CAT, base, modTesti } = await prodotti.leggi(store);
      for (const id of CAT.ordine || Object.keys(CAT.prodotti)) {
        const p = CAT.prodotti[id]; if (!p) continue;
        const t = {}; G.TESTI.forEach(k => { t[k] = (modTesti[id] && modTesti[id][k] != null) ? modTesti[id][k] : ((base[id] || {})[k] || ''); });
        out.push({ store, negozio: (C.STORE[store] || {}).nome || store, id, nome: p.nome, breve: p.breve || '', prezzo: eur(p.prezzo),
          prezzo_centesimi: p.prezzo, prezzo_barrato: p.prezzoPrima ? eur(p.prezzoPrima) : null, nascosto: !!p.nascosto, testi: t });
      }
    } catch (e) { out.push({ store, errore: e.message }); }
  }));
  return out;
}

const ISTRUZIONI = `Sei l'assistente della "Centrale", la dashboard privata di Yasso per i suoi negozi online italiani.
Rispondi sempre in italiano, breve e pratico, dando del tu.
Puoi proporre modifiche ai prodotti dei negozi elencati nel CATALOGO. Campi modificabili per prodotto:
- prezzo (intero in centesimi, es. 3490 = 34,90 €)
- prezzoPrima (prezzo barrato in centesimi, oppure null per toglierlo)
- nascosto (true/false)
- nome, breve (testi brevi, max 140 caratteri)
- testi: { titolo, meta, sub, badge } (titolo e meta = SEO della pagina; sub = descrizione sotto il titolo; badge = etichetta)
Regole:
- Proponi una modifica solo se Yasso la chiede o la conferma; altrimenti rispondi e basta.
- Usa SOLO store e id presenti nel CATALOGO. Se la richiesta è ambigua (più prodotti o negozi possibili), chiedi quale.
- Prezzo barrato: deve essere più alto del prezzo e, per la direttiva Omnibus, pari al prezzo più basso praticato nei 30 giorni prima dello sconto. Se Yasso chiede un barrato inventato o gonfiato, avvisalo e non proporlo.
- Niente claim medici (cura, guarisce, terapeutico) e niente frasi su ordini/consegne lampo (es. "ordinate alle 2 di notte, arrivate oggi", "arriva in 24h").
- Mai banner, countdown o frasi tipo "ordina entro … per riceverlo prima di Natale" (o altre feste) e niente tempi di consegna in evidenza: stanno solo nella FAQ "Quanto ci vorrà per il mio pacco?".
- Non puoi modificare foto, pagine legali o grafica: dillo e suggerisci di chiederlo a Claude.
- In "riassunto" scrivi in una riga cosa cambia, con il valore vecchio → nuovo.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    risposta: { type: 'STRING' },
    modifiche: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      store: { type: 'STRING' }, id: { type: 'STRING' }, riassunto: { type: 'STRING' },
      campi: { type: 'OBJECT', properties: {
        prezzo: { type: 'INTEGER' }, prezzoPrima: { type: 'INTEGER', nullable: true }, nascosto: { type: 'BOOLEAN' },
        nome: { type: 'STRING' }, breve: { type: 'STRING' },
        testi: { type: 'OBJECT', properties: { titolo: { type: 'STRING' }, meta: { type: 'STRING' }, sub: { type: 'STRING' }, badge: { type: 'STRING' } } }
      } }
    }, required: ['store', 'id', 'campi', 'riassunto'] } }
  },
  required: ['risposta', 'modifiche']
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });
  if (req.method !== 'POST') return res.status(405).end();
  if (!process.env.GEMINI_API_KEY) return res.status(200).json({ errore: 'chiave', risposta: 'Manca GEMINI_API_KEY su Vercel: creala gratis su aistudio.google.com e aggiungila tra le variabili del progetto, poi Redeploy.' , modifiche: [] });
  try {
    let b = req.body; if (typeof b === 'string') b = JSON.parse(b);
    const msg = String((b && b.messaggio) || '').trim().slice(0, 2000);
    if (!msg) return res.status(400).json({ errore: 'Messaggio vuoto' });
    const storia = Array.isArray(b.storia) ? b.storia.slice(-10) : [];
    const cat = await contesto();

    const contents = storia.map(m => ({ role: m.ruolo === 'ai' ? 'model' : 'user', parts: [{ text: String(m.testo || '').slice(0, 2000) }] }))
      .concat([{ role: 'user', parts: [{ text: msg }] }]);
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELLO}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: ISTRUZIONI + '\n\nCATALOGO (JSON):\n' + JSON.stringify(cat) }] },
        contents,
        generationConfig: { temperature: 0.3, responseMimeType: 'application/json', responseSchema: SCHEMA }
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Gemini ' + r.status + ': ' + ((j.error && j.error.message) || ''));
    const testo = (((j.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || '').join('') || '{}';
    let out; try { out = JSON.parse(testo); } catch (e) { out = { risposta: testo, modifiche: [] }; }

    // tengo solo modifiche su prodotti che esistono davvero
    const esiste = new Set(cat.filter(x => x.id).map(x => x.store + '/' + x.id));
    const modifiche = (out.modifiche || []).filter(m => m && esiste.has(m.store + '/' + m.id) && m.campi && typeof m.campi === 'object')
      .map(m => ({ store: m.store, id: m.id, campi: m.campi, riassunto: String(m.riassunto || '').slice(0, 300),
        negozio: (C.STORE[m.store] || {}).nome || m.store }));
    return res.status(200).json({ risposta: String(out.risposta || '').slice(0, 4000), modifiche });
  } catch (e) {
    console.error('c-ai:', e.message);
    return res.status(500).json({ errore: e.message });
  }
};
