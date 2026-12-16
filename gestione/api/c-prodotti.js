// CENTRALE — prodotti degli store: lettura (GET) e modifica (POST).
//   GET  /api/c-prodotti?store=donidinatale
//   POST /api/c-prodotti  { store, id, campi: { prezzo, prezzoPrima, nascosto, nome, breve, testi: {badge, sub, titolo, meta} } }
// Prezzi in centesimi. Ogni cambio di prezzo finisce nello storico (serve per la regola dei 30 giorni sul prezzo barrato).

const C = require('../lib/centrale.js');
const G = require('../lib/prodotti-centrale.js');

const GIORNI_30 = 30 * 86400e3;

async function storico(store) {
  try {
    await C.pronto();
    await C.db().query(`CREATE TABLE IF NOT EXISTS c_prezzi (
      id BIGSERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(),
      store TEXT NOT NULL, prodotto TEXT NOT NULL, prezzo INTEGER NOT NULL, prezzo_prima INTEGER)`);
    const righe = await C.db().query(`SELECT prodotto, prezzo, prezzo_prima, extract(epoch FROM ts) * 1000 AS t FROM c_prezzi WHERE store = $1 ORDER BY ts`, [store]);
    return righe.map(r => ({ prodotto: r.prodotto, prezzo: +r.prezzo, prima: r.prezzo_prima == null ? null : +r.prezzo_prima, t: +r.t }));
  } catch (e) { return null; }   // senza database si lavora lo stesso, senza storico
}
async function registra(store, prodotto, prezzo, prima) {
  try { await C.db().query(`INSERT INTO c_prezzi (store, prodotto, prezzo, prezzo_prima) VALUES ($1, $2, $3, $4)`, [store, prodotto, prezzo, prima || null]); } catch (e) {}
}
// prezzo più basso applicato negli ultimi 30 giorni (compreso quello in vigore 30 giorni fa)
function minimo30(voci, attuale) {
  const da = Date.now() - GIORNI_30;
  const dentro = voci.filter(v => v.t >= da).map(v => v.prezzo);
  const prima = voci.filter(v => v.t < da).pop();
  const tutti = dentro.concat(prima ? [prima.prezzo] : [], [attuale]);
  return { minimo: Math.min(...tutti), daQuando: voci.length ? voci[0].t : Date.now(), completo: !!prima };
}

async function leggi(store) {
  const [cat, gen, mod] = await Promise.all([
    G.leggiFile(store, 'catalogo.js'), G.leggiFile(store, 'strumenti/genera-pagine.js'), G.leggiFile(store, 'strumenti/testi-modificati.json')]);
  if (!cat) throw new Error('catalogo.js non trovato');
  const CAT = G.eseguiCatalogo(cat.testo);
  const base = gen ? G.testiBase(gen.testo, CAT) : {};
  let modTesti = {}; try { modTesti = mod ? JSON.parse(mod.testo) : {}; } catch (e) {}
  return { cat, CAT, base, modTesti, mod };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });

  try {
    if (req.method === 'GET') {
      const store = (req.query || {}).store;
      if (!G.REPO[store]) return res.status(200).json({ store, gestibile: false, prodotti: [] });
      const { CAT, base, modTesti } = await leggi(store);
      const st = await storico(store);
      const prodotti = [];
      for (const id of CAT.ordine || Object.keys(CAT.prodotti)) {
        const p = CAT.prodotti[id]; if (!p) continue;
        let voci = st ? st.filter(v => v.prodotto === id) : [];
        if (st && (!voci.length || voci[voci.length - 1].prezzo !== p.prezzo)) {   // primo avvio o prezzo cambiato a mano
          await registra(store, id, p.prezzo, p.prezzoPrima); voci = voci.concat([{ prodotto: id, prezzo: p.prezzo, prima: p.prezzoPrima || null, t: Date.now() }]);
        }
        const testi = {};
        G.TESTI.forEach(k => { testi[k] = (modTesti[id] && modTesti[id][k] != null) ? modTesti[id][k] : ((base[id] || {})[k] || ''); });
        prodotti.push({
          id, nome: p.nome, breve: p.breve || '', prezzo: p.prezzo, prezzoPrima: p.prezzoPrima || null, nascosto: !!p.nascosto,
          foto: p.foto && p.foto[0] ? G.REPO[store].sito + '/' + p.foto[0] : null,
          url: G.REPO[store].sito + '/' + String(p.pagina || '').replace('.html', ''),
          testi, storico: voci.slice(-8).reverse(), omnibus: st ? minimo30(voci, p.prezzo) : null
        });
      }
      return res.status(200).json({ store, gestibile: true, token: !!process.env.GITHUB_TOKEN, prodotti });
    }

    if (req.method === 'POST') {
      let b = req.body; if (typeof b === 'string') b = JSON.parse(b);
      const { store, id, campi } = b || {};
      if (!G.REPO[store] || !/^[a-zA-Z0-9_]+$/.test(id || '') || !campi || typeof campi !== 'object') return res.status(400).json({ errore: 'Richiesta non valida' });

      // controlli sui valori
      const c = {};
      const cent = v => Number.isInteger(v) && v >= 50 && v <= 1000000;
      if ('prezzo' in campi) { if (!cent(campi.prezzo)) return res.status(400).json({ errore: 'Prezzo non valido' }); c.prezzo = campi.prezzo; }
      if ('prezzoPrima' in campi) {
        if (campi.prezzoPrima != null && !cent(campi.prezzoPrima)) return res.status(400).json({ errore: 'Prezzo di confronto non valido' });
        c.prezzoPrima = campi.prezzoPrima || null;
      }
      if ('nascosto' in campi) c.nascosto = !!campi.nascosto;
      for (const k of ['nome', 'breve']) if (k in campi) {
        const v = String(campi[k] || '').trim(); if (!v || v.length > 140) return res.status(400).json({ errore: 'Testo "' + k + '" non valido' }); c[k] = v;
      }

      const { cat, CAT, mod, modTesti } = await leggi(store);
      const P = CAT.prodotti[id]; if (!P) return res.status(404).json({ errore: 'Prodotto non trovato' });
      const prezzoFinale = c.prezzo != null ? c.prezzo : P.prezzo;
      const primaFinale = 'prezzoPrima' in c ? c.prezzoPrima : (P.prezzoPrima || null);
      if (primaFinale && primaFinale <= prezzoFinale) return res.status(400).json({ errore: 'Il prezzo di confronto deve essere più alto del prezzo' });
      if (c.nascosto && (CAT.ordine || []).filter(x => x !== id && !CAT.prodotti[x].nascosto).length === 0)
        return res.status(400).json({ errore: 'È l\'unico prodotto visibile: se lo nascondi il negozio resta vuoto' });

      const cambi = [];
      const fmt = v => (v / 100).toFixed(2).replace('.', ',') + ' €';
      if (c.prezzo != null && c.prezzo !== P.prezzo) cambi.push(`prezzo ${fmt(P.prezzo)} → ${fmt(c.prezzo)}`);
      if ('prezzoPrima' in c && (c.prezzoPrima || null) !== (P.prezzoPrima || null)) cambi.push(c.prezzoPrima ? `barrato ${fmt(c.prezzoPrima)}` : 'tolto barrato');
      if ('nascosto' in c && c.nascosto !== !!P.nascosto) cambi.push(c.nascosto ? 'nascosto' : 'visibile');
      if (c.nome && c.nome !== P.nome) cambi.push('nome');
      if (c.breve && c.breve !== (P.breve || '')) cambi.push('nome breve');

      const salvati = [];
      if (cambi.length) {
        const nuovo = G.modificaCatalogo(cat.testo, id, c);
        // verifica: il catalogo modificato deve funzionare e avere esattamente i valori chiesti
        const N = G.eseguiCatalogo(nuovo), np = N.prodotti[id];
        const ok = np && (c.prezzo == null || np.prezzo === c.prezzo) && (!('prezzoPrima' in c) || (np.prezzoPrima || null) === c.prezzoPrima)
          && (!('nascosto' in c) || !!np.nascosto === c.nascosto) && (!c.nome || np.nome === c.nome) && (!c.breve || np.breve === c.breve)
          && Object.keys(N.prodotti).length === Object.keys(CAT.prodotti).length;
        if (!ok) return res.status(500).json({ errore: 'Modifica non sicura, non salvata. Scrivimi e la sistemo.' });
        await G.scriviFile(store, 'catalogo.js', nuovo, cat.sha, `Centrale: ${P.breve || P.nome} — ${cambi.join(', ')}`);
        salvati.push('catalogo');
        if (c.prezzo != null || 'prezzoPrima' in c) await registra(store, id, prezzoFinale, primaFinale);
      }

      if (campi.testi && typeof campi.testi === 'object') {
        const t = Object.assign({}, modTesti[id] || {}); let cambiati = false;
        for (const k of G.TESTI) if (k in campi.testi) {
          const v = String(campi.testi[k] == null ? '' : campi.testi[k]).trim().slice(0, 600);
          if (t[k] !== v) { t[k] = v; cambiati = true; }
          if (!v) delete t[k];
        }
        if (cambiati) {
          const tutto = Object.assign({}, modTesti, { [id]: t }); if (!Object.keys(t).length) delete tutto[id];
          await G.scriviFile(store, 'strumenti/testi-modificati.json', JSON.stringify(tutto, null, 2) + '\n', mod && mod.sha, `Centrale: testi di ${P.breve || P.nome}`);
          salvati.push('testi');
        }
      }
      return res.status(200).json({ ok: true, salvati, cambi });
    }
    return res.status(405).end();
  } catch (err) {
    if (err.codice === 'NO_TOKEN') return res.status(200).json({ errore: 'token', messaggio: err.message });
    console.error('c-prodotti:', err.message);
    return res.status(err.stato === 409 ? 409 : 500).json({ errore: err.stato === 409 ? 'Il file è cambiato nel frattempo, riprova' : err.message });
  }
};

// usato anche dall'assistente AI (api/c-ai.js)
module.exports.leggi = leggi;
