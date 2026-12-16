// CENTRALE — Ufficio Dropshipping AI: approvazioni + fascicolo prodotti.
//   Yasso (cookie della Centrale):
//     GET                                   → { approvazioni, prodotti, stati }
//     GET ?chiave=1                         → chiave per gli agenti (da mettere nel secret UFFICIO_CHIAVE su GitHub)
//     POST {azione:'decidi', id, esito:'si'|'no', nota}
//     POST {azione:'stato', id, stato}      → sposta un prodotto (idea, in_test, validato, store, scala, kill)
//     GET ?ordini=1                         → catalogo ordini per piano + ultimi ordini dati
//     POST {azione:'chat', piano, agente, nome, messaggio, storia}  → risposta dell'agente (Gemini) + ordine proposto
//     POST {azione:'live', piano, agente, nome, femm}  → token Gemini Live per la chiamata dal vivo (30 min)
//     POST {azione:'ordina', piano, agente, ordine, parametri}       → fa partire il bot su GitHub (serve GITHUB_AZIONI)
//   Agenti (header x-ufficio-chiave):
//     POST {azione:'proponi', tipo, titolo, testo, dati, prodotto, chiave, agente}  → notifica sul telefono
//     POST {azione:'prodotto', id|nome, brand, stato, punteggio, scheda, evento}
//     GET ?decise_dopo=ISO                  → decisioni prese da Yasso dopo quel momento
//     POST {azione:'report'}                → report serale della Finanza (una volta al giorno) + notifica
//   Finanza (Yasso):
//     GET ?finanza=1&da=&a=                 → conto economico (Stripe + costi + spese), costi, ultimo report
//     POST {azione:'costo', prodotto, store, stimato|definitivo|spedizione, link, nota}
//     POST {azione:'stima_costo', prodotto, store, link, prezzo}   → stima con Gemini + ricerca Google
//     POST {azione:'spesa', giorno, store, voce, importo, nota} · {azione:'elimina_spesa', id}
//   Memoria: GET ?chat=1&piano=&agente= → chat salvata · POST {azione:'chat_salva', piano, agente, righe} (turni della chiamata dal vivo)
//   Memoria generale condivisa (la sanno tutti gli agenti): GET ?memoria=1 → ultimi fatti/decisioni · gli agenti la scrivono col campo "ricorda" nella chat
//   Agenti: POST {azione:'allarmi', lista:[{piano, nome, testo}]} → notifica (stesso allarme al massimo ogni 12 ore)
//   Ads manager: GET ?ads=1 → campagne + verdetti · POST {azione:'ads_proponi'} → kill/scala nelle approvazioni (eseguiti solo dopo il sì)
//   Cacciatore di hook: GET ?creativi=1 → ultime idee · POST {azione:'creativi', store?} → nuove idee adesso (ogni mattina in automatico dopo il Boss)
//   Brand e sito: GET ?negozi=1 · POST brand_pacchetto {prodotto, link, note, prezzo} · brand_costruisci {bozza, slug, nome, dominio}
//                 brand_compra_dominio {slug, dominio, prezzo, conferma:true} (spende!) · brand_collega_dominio · brand_dominio {dominio}
//   Boss: GET ?boss=1 → ultimo briefing · POST {azione:'boss', momento:'mattina'|'sera'} → briefing adesso + notifica
//   Cron Vercel: GET ?cron=mattina (08:20) e ?cron=report (21:30) → briefing del Boss (la sera con i conti) + notifica
const C = require('../lib/centrale.js');
const U = require('../lib/ufficio.js');
const P = require('../lib/push.js');
const O = require('../lib/ordini-ufficio.js');
const CH = require('../lib/chat-ufficio.js');
const F = require('../lib/finanza.js');
const B = require('../lib/boss.js');
const MEM = require('../lib/memoria.js');
const ADS = require('../lib/ads.js');
const CR = require('../lib/creativi.js');
const NEG = require('../lib/negozi.js');
const HOOK = require('../lib/hook.js');

const ICONE = { prodotto: '🔎', crediti: '💳', kill: '🪦', store: '🛒', scala: '🚀', contenuti: '🎬', esperimento: '🧪', altro: '🧠' };

async function inviaReport(forza) {
  const r = await F.report({ forza });
  if (r.inviato) await P.inviaATutti({ title: r.titolo, body: r.corpo.slice(0, 400), url: '/ufficio#finanza', tag: 'report-' + r.dati.giorno })
    .catch(e => console.error('push report:', e.message));
  return r;
}
async function inviaBoss(momento, forza) {
  const r = await B.briefing(momento, { forza });
  if (!r.gia) await P.inviaATutti({ title: r.titolo, body: r.corpo.slice(0, 450), url: '/ufficio#direzione', tag: 'boss-' + r.momento + '-' + r.giorno })
    .catch(e => console.error('push boss:', e.message));
  return r;
}
const cronOk = req => {
  const s = process.env.CRON_SECRET;
  if (s) return String(req.headers.authorization || '') === 'Bearer ' + s;
  return /vercel-cron/i.test(String(req.headers['user-agent'] || ''));
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const cron = (req.query || {}).cron;
  if (req.method === 'GET' && cron === 'creativi') {   // lanciato dal cron del mattino, dopo il Boss
    if (!cronOk(req)) return res.status(401).json({ errore: 'Solo cron' });
    try { const r = await CR.genera(); await P.inviaATutti({ title: '💡 Hook e concept del giorno', body: CR.riassunto(r).slice(0, 400), url: '/ufficio#studio', tag: 'creativi-' + r.giorno }).catch(() => {}); return res.status(200).json({ ok: true }); }
    catch (e) { console.error('cron creativi:', e); return res.status(500).json({ errore: e.message }); }
  }
  if (req.method === 'GET' && (cron === 'report' || cron === 'mattina')) {
    if (!cronOk(req)) return res.status(401).json({ errore: 'Solo cron' });
    if (cron === 'mattina' && process.env.CRON_SECRET) {   // il Cacciatore di hook parte in una chiamata a parte (ha bisogno di tempo per cercare sul web)
      fetch(`https://${req.headers.host}/api/c-ufficio?cron=creativi`, { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET }, signal: AbortSignal.timeout(1500) }).catch(() => {});
      await new Promise(r => setTimeout(r, 300));
    }
    try { return res.status(200).json(await inviaBoss(cron === 'mattina' ? 'mattina' : 'sera', false)); }
    catch (e) { console.error('cron boss:', e); return res.status(500).json({ errore: e.message }); }
  }
  const io = C.autorizzato(req), agente = !io && U.agenteAutorizzato(req);
  if (!io && !agente) return res.status(401).json({ errore: 'Accesso richiesto' });
  try {
    const q = req.query || {};
    if (req.method === 'GET') {
      if (agente) return res.status(200).json({ decisioni: await U.decisioniDopo(q.decise_dopo), prodotti: await U.prodotti() });
      if (q.chiave) return res.status(200).json({ chiave: U.chiaveAgenti() });
      if (q.ordini) return res.status(200).json({ catalogo: O.ORDINI && Object.fromEntries(Object.entries(O.ORDINI).map(([k, o]) => [k, { titolo: o.titolo, per: o.per, tipo: o.tipo, spiega: o.spiega, campi: o.campi || [] }])),
        fatti: await U.ordini(), github: !!(process.env.GITHUB_AZIONI || process.env.UFFICIO_ORDINI), gemini: !!process.env.GEMINI_API_KEY });
      if (q.chat) return res.status(200).json({ storia: await MEM.storia(q.piano, q.agente, 40) });
      if (q.memoria) return res.status(200).json({ memoria: await MEM.generale(40) });
      if (q.ads) { try { return res.status(200).json({ disponibile: true, ...(await ADS.analisi()) }); } catch (e) { return res.status(200).json({ disponibile: false, errore: e.message, manca: e.manca || null }); } }
      if (q.negozi) return res.status(200).json({ negozi: await NEG.elenco(), vercel: !!process.env.VERCEL_TOKEN, github: !!(process.env.GITHUB_AZIONI || process.env.UFFICIO_ORDINI) });
      if (q.creativi) return res.status(200).json({ creativi: await CR.ultimo() });
      if (q.boss) return res.status(200).json({ briefing: await B.ultimo(), manager: B.MANAGER });
      if (q.finanza) {
        const oggi = C.giornoRoma(), da = C.giornoValido(q.da) ? q.da : C.giornoRoma(new Date(Date.now() - 29 * 86400e3)), a = C.giornoValido(q.a) ? q.a : oggi;
        if ((Date.parse(a) - Date.parse(da)) / 86400e3 > 120) return res.status(400).json({ errore: 'Periodo troppo lungo' });
        const [conto, costi, report] = await Promise.all([F.conto(da, a), F.costi(), F.ultimoReport()]);
        return res.status(200).json({ conto, costi, report, voci: F.VOCI, stripe: !!process.env.STRIPE_SECRET_KEY, gemini: !!process.env.GEMINI_API_KEY });
      }
      const [approvazioni, prodotti] = await Promise.all([U.approvazioni(), U.prodotti()]);
      return res.status(200).json({ approvazioni, prodotti, stati: U.STATI });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};
    if (io && b.azione === 'decidi') {
      const r = await U.decidi(b.id, b.esito, b.nota);
      if (b.esito === 'si' && r.dati && r.dati.ads) {   // approvazione dell'Ads manager: ora (e solo ora) si tocca la campagna
        try { r.ads = await ADS.esegui(r.dati.ads); await U.registraOrdine({ piano: 'ads', agente: 'Ads manager', ordine: 'ads_' + r.dati.ads.azione, descrizione: r.ads, esito: 'inviato' }); }
        catch (e) { r.errore_ads = e.message; await U.registraOrdine({ piano: 'ads', agente: 'Ads manager', ordine: 'ads_' + r.dati.ads.azione, esito: 'errore', errore: e.message }).catch(() => {}); }
      }
      return res.status(200).json(r);
    }
    if (io && b.azione === 'ads_proponi') { const a = await ADS.analisi(); return res.status(200).json({ proposte: await ADS.proponi(a) }); }
    if (io && b.azione === 'stato') {
      if (!U.STATI.includes(b.stato)) return res.status(400).json({ errore: 'Stato non valido' });
      return res.status(200).json(await U.cambiaStato(b.id, b.stato, 'spostato a mano: ' + b.stato));
    }
    if (io && b.azione === 'chat') {
      // la memoria vera è nel database: l'agente si ricorda le chat anche dopo aver chiuso l'app
      const prima = await MEM.storia(b.piano, b.agente, 12).catch(() => null);
      if (prima) b.storia = prima.map(m => ({ ruolo: m.ruolo, testo: m.testo }));
      const r = await CH.chat(b);
      await MEM.salva(b.piano, b.agente, [{ ruolo: 'io', testo: b.audio ? '🎤 ' + (r.trascrizione || '(vocale)') : b.messaggio },
        { ruolo: 'ai', testo: r.risposta, ordine: r.ordine, inoltra: r.inoltra }]).catch(e => console.error('memoria:', e.message));
      if (r.ricorda) await MEM.ricorda(r.ricorda, b.nome || b.agente, b.piano).catch(e => console.error('ricorda:', e.message));
      return res.status(200).json(r);
    }
    if (io && b.azione === 'chat_salva') { await MEM.salva(b.piano, b.agente, b.righe); return res.status(200).json({ ok: true }); }
    if (agente && b.azione === 'allarmi') {
      const nuovi = await MEM.allarmi(b.lista);
      if (nuovi.length) await P.inviaATutti(nuovi.length === 1
        ? { title: '🚨 ' + (nuovi[0].nome || 'Allarme'), body: nuovi[0].testo, url: '/ufficio#' + nuovi[0].piano, tag: 'allarme-' + nuovi[0].piano }
        : { title: `🚨 ${nuovi.length} allarmi nell'Ufficio`, body: nuovi.slice(0, 5).map(a => `${a.nome}: ${a.testo}`).join('\n'), url: '/ufficio', tag: 'allarmi' })
        .catch(e => console.error('push allarmi:', e.message));
      return res.status(200).json({ inviati: nuovi.length });
    }
    if (io && b.azione === 'live') return res.status(200).json(await CH.live(b));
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
    if (io && b.azione === 'costo') return res.status(200).json(await F.salvaCosto(b));
    if (io && b.azione === 'stima_costo') return res.status(200).json(await F.stimaCosto(b));
    if (io && b.azione === 'spesa') return res.status(200).json(await F.salvaSpesa(b));
    if (io && b.azione === 'elimina_spesa') return res.status(200).json(await F.eliminaSpesa(b.id));
    if (io && b.azione === 'brand_pacchetto') return res.status(200).json(await NEG.pacchetto(b));
    if (io && b.azione === 'brand_costruisci') return res.status(200).json(await NEG.costruisci(b.bozza, { slug: b.slug, nome: b.nome, dominio: b.dominio }));
    if (io && b.azione === 'brand_compra_dominio') {   // spende soldi: parte solo dal bottone con il prezzo mostrato e confermato
      if (b.conferma !== true) return res.status(400).json({ errore: 'Serve la conferma esplicita' });
      return res.status(200).json(await NEG.compraDominio(b.slug, b.dominio, b.prezzo));
    }
    if (io && b.azione === 'brand_metti_online') return res.status(200).json(await NEG.metti_online(b.slug, b.nome, b.dominio));
    if (io && b.azione === 'brand_collega_dominio') return res.status(200).json(await NEG.collegaDominio(b.slug, b.dominio));
    if (io && b.azione === 'brand_dominio') return res.status(200).json(await NEG.dominio(String(b.dominio || '').toLowerCase().trim()));
    if (io && b.azione === 'creativi') return res.status(200).json(await CR.genera({ store: b.store }));
    if (io && b.azione === 'hook') return res.status(200).json(await HOOK.analizza({ link: b.link, id: b.id }));
    if (io && b.azione === 'boss') return res.status(200).json(await inviaBoss(b.momento, true));
    if (b.azione === 'report') return res.status(200).json(await inviaReport(!!(io && b.forza)));
    if (b.azione === 'prodotto') return res.status(200).json(await U.salvaProdotto(b, agente ? (b.agente || 'agente') : 'Yasso'));
    if (b.azione === 'proponi') {
      if (agente && b.agente === 'radar' && b.dati) {   // filtro: solo video con un prodotto vero da dropshipping
        const f = await require('../lib/filtro-prodotti.js').controlla(b.dati);
        if (f.prodotto === false) return res.status(200).json({ scartata: true, motivo: f.motivo });
        if (f.cosa) { b.titolo = `🔥 Prodotto caldo: ${f.cosa}${b.dati.punti ? ` (${b.dati.punti} pt)` : ''}`; b.testo = `${f.nicchia ? 'Per: ' + f.nicchia + '\n' : ''}${b.testo || ''}`; }
      }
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
