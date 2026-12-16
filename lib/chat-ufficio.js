// CHAT CON GLI AGENTI DELL'UFFICIO (Gemini gratis). Ogni agente risponde coi dati veri del suo piano
// e può proporre un ordine: parte solo se Yasso tocca il bottone.
const O = require('./ordini-ufficio.js');

const MODELLO = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const DATI = 'https://raw.githubusercontent.com/yassineben2004-droid/auto-edit-post/main/pagine/_ufficio/dati.json';

const REGOLE = `Regole del metodo di Yasso (Mani + TTPAnt, dropshipping organico in Italia):
- Prodotto 80%, contenuto 20%. Si replica la STRUTTURA di format già virali; il prodotto non si satura, si satura il contenuto (leve: nuovo angolo, nuovo format, variante, nuovo paese).
- Test: 15 reel senza un outlier (3× la mediana) = kill; con un outlier si arriva a 25. Store quando arrivano 20-30 commenti di domanda o ~80k view. Scala con 3-6 account sullo stesso prodotto.
- Mai: recensioni finte, countdown o prezzi barrati gonfiati, claim salute, repost di video altrui, frasi su tempi di ordine o consegna ("arrivate oggi", "ordina entro…").
- Crediti Higgsfield, ads e acquisti: sempre e solo con l'ok di Yasso. Tutto ciò che è gratis lo puoi proporre come ordine.
- Le caption dei reel sono "Link in Bio o Commenta <PAROLA> …".`;

const SCHEMA = { type: 'OBJECT', properties: {
  risposta: { type: 'STRING' },
  ordine: { type: 'OBJECT', nullable: true, properties: { id: { type: 'STRING' }, parametri: { type: 'OBJECT', properties: {
    link: { type: 'STRING' }, profilo: { type: 'STRING' }, prefisso: { type: 'STRING' }, prodotto: { type: 'STRING' }, competitor: { type: 'STRING' }, prezzo: { type: 'STRING' }, note: { type: 'STRING' } } }, perche: { type: 'STRING' } }, required: ['id'] },
  claude: { type: 'STRING', nullable: true },
  inoltra: { type: 'OBJECT', nullable: true, properties: { piano: { type: 'STRING' }, agente: { type: 'STRING' } }, required: ['piano', 'agente'] },
  ricorda: { type: 'STRING', nullable: true },
  trascrizione: { type: 'STRING', nullable: true }
}, required: ['risposta'] };
const AUDIO_OK = /^audio\/(webm|ogg|mp4|mpeg|mp3|wav|x-m4a|aac)(;.*)?$/;

async function datiUfficio() {
  const r = await fetch(DATI + '?t=' + Math.floor(Date.now() / 60000));
  if (!r.ok) throw new Error('dati ufficio non disponibili');
  return r.json();
}

// PANORAMICA per il Boss: tutto l'ufficio in un colpo solo (conti, ads, hook, ricerca, validazione, radar).
const RAWBASE = 'https://raw.githubusercontent.com/yassineben2004-droid/auto-edit-post/main/pagine/';
async function jraw(p) { const r = await fetch(RAWBASE + p + '?t=' + Math.floor(Date.now() / 300000)); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); }
async function panoramica() {
  const C = require('./centrale.js');
  const e = x => (x / 100).toFixed(2) + ' €';
  const out = {};
  try { const F = require('./finanza.js'); const c = await F.conto(C.giornoRoma(new Date(Date.now() - 29 * 86400e3)), C.giornoRoma());
    out.finanza_30g = { ordini: c.totale.ordini, incassato: e(c.totale.incassato), profitto: e(c.totale.profitto), margine: c.totale.margine,
      store: Object.fromEntries(Object.entries(c.store).map(([k, x]) => [c.store_nomi[k] || k, { ordini: x.ordini, profitto: e(x.profitto) }])) }; } catch (err) { out.finanza_30g = 'non disponibile'; }
  try { const a = await require('./ads.js').analisi(); out.ads = { totale: a.totale, campagne: a.campagne.slice(0, 12).map(c => ({ nome: c.nome, store: c.store, verdetto: c.verdetto, spesa_7g: (c.spesa_7g / 100).toFixed(0) + ' €', roas_7g: c.roas_7g })) }; } catch (err) { out.ads = 'non collegate'; }
  try { out.ultimi_hook = await require('./creativi.js').ultimo(); } catch (err) { }
  try { const r = await jraw('_ricerca/report.json'); out.ricerca = (r.store || []).slice(0, 8).map(s => ({ store: s.pagina, punteggio: s.punteggio, annunci: s.annunci, giorni: s.giorni_max })); } catch (err) { }
  try { const r = await jraw('_validazione/report.json'); out.validazione = (r.prodotti || []).filter(p => ['kill', 'store', 'scala'].includes(p.verdetto)).slice(0, 10).map(p => ({ pagina: p.nome_pagina, prodotto: p.prodotto, verdetto: p.verdetto, reel: p.reel, outlier: p.outlier })); } catch (err) { }
  try { const r = await jraw('_ricerca/radar.json'); out.radar_caldi = (r.caldi || []).slice(0, 6).map(v => ({ testo: v.testo, punti: v.punti, views: v.views, link: v.link })); } catch (err) { }
  return out;
}

async function prepara({ piano: pid, agente: aid, nome }) {
  const d = await datiUfficio();
  const piano = d.piani.find(p => p.id === pid);
  if (!piano) throw Object.assign(new Error('Piano sconosciuto'), { codice: 400 });
  const ag = (piano.agenti || []).find(a => a.nome === aid) || { nome: aid || 'Reception' };
  const ordini = O.perPiano(piano);
  const contesto = {
    piano: { id: piano.id, nome: piano.nome, tipo: piano.tipo, sottotitolo: piano.sottotitolo, stato: piano.stato, kpi: piano.kpi, allarmi: piano.allarmi, eventi: (piano.eventi || []).slice(0, 10) },
    colleghi: (piano.agenti || []).map(a => ({ ruolo: a.nome, stato: a.stato, compito: a.compito, righe: a.righe })),
    tu: { ruolo: ag.nome, stato: ag.stato, compito: ag.compito, righe: ag.righe, link: ag.link },
    ufficio: d.piani.map(p => ({ id: p.id, nome: p.nome, tipo: p.tipo, stato: p.stato, allarmi: p.allarmi })),
    // organigramma: chi fa cosa in tutto il palazzo (serve per mandare Yasso dall'agente giusto)
    organigramma: d.piani.filter(p => (p.agenti || []).length).map(p => ({ piano: p.id, nome_piano: p.nome, agenti: p.agenti.map(a => ({ ruolo: a.nome, compito: a.compito })) })),
    ordini_disponibili: ordini,
  };
  try {   // ricordi: le ultime cose dette con questo agente (servono soprattutto in chiamata)
    contesto.ricordi = (await require('./memoria.js').storia(piano.id, ag.nome, 12)).map(m => ({ chi: m.ruolo === 'io' ? 'Yasso' : 'tu', testo: m.testo.slice(0, 300), quando: m.quando }));
  } catch (err) { }
  try {   // memoria GENERALE condivisa: tutti gli agenti sanno le stesse cose importanti
    contesto.memoria_generale = (await require('./memoria.js').generale(25)).map(m => ({ testo: m.testo, chi: m.chi, quando: m.quando }));
  } catch (err) { }
  if (piano.id === 'direzione') {   // il BOSS sa TUTTO: briefing + panoramica completa dell'ufficio
    try { contesto.ultimo_briefing_boss = await require('./boss.js').ultimo(); } catch (err) { }
    try { contesto.panoramica = await panoramica(); } catch (err) { }
  }
  if (piano.id === 'studio') {   // le ultime idee del Cacciatore di hook
    try { contesto.ultimi_hook_e_concept = await require('./creativi.js').ultimo(); } catch (err) { }
  }
  if (piano.tipo === 'ads') {   // le campagne vere di Meta
    try { const a = await require('./ads.js').analisi(); contesto.campagne = { totale: a.totale, campagne: a.campagne.slice(0, 20), soglie: a.soglie }; }
    catch (err) { contesto.campagne = 'non collegate: ' + err.message; }
  }
  if (piano.tipo === 'finanza') {   // i conti veri (Stripe + costi + spese) degli ultimi 30 giorni
    try {
      const F = require('./finanza.js'), C = require('./centrale.js');
      const c = await F.conto(C.giornoRoma(new Date(Date.now() - 29 * 86400e3)), C.giornoRoma());
      const e = x => (x / 100).toFixed(2) + ' €';
      contesto.conti_30_giorni = { totale: Object.fromEntries(Object.entries(c.totale).map(([k, v]) => [k, k === 'ordini' || k === 'margine' || k === 'pezzi_senza_costo' ? v : e(v)])),
        store: Object.fromEntries(Object.entries(c.store).map(([k, x]) => [c.store_nomi[k] || k, { ordini: x.ordini, incassato: e(x.incassato), profitto: e(x.profitto), margine: x.margine }])),
        prodotti: c.prodotti.slice(0, 20).map(x => ({ nome: x.nome, pezzi: x.pezzi, ricavi: e(x.ricavi), costo_unitario: x.costo_unit == null ? 'mancante' : e(x.costo_unit) + ' (' + x.costo_tipo + ')', margine: x.margine })),
        spese: c.spese.slice(0, 15).map(x => ({ giorno: String(x.giorno).slice(0, 10), voce: x.voce, importo: e(x.importo) })) };
      contesto.ultimo_report = await F.ultimoReport();
    } catch (err) { contesto.conti_30_giorni = 'non disponibili: ' + err.message; }
  }
  return { piano, ag, ordini, contesto };
}

function istruzioniDi({ piano, ag, contesto }, nome, voce, live) {
  return `Sei ${nome || 'un agente'}, ${ag.nome} del piano "${piano.nome}" nell'Ufficio Dropshipping AI di Yasso (un palazzo dove ogni piano è un team di agenti AI).
Parli in italiano, dai del tu, sei concreto e breve (massimo 6-7 righe), come un collega esperto di dropshipping e social. Usa SOLO i dati del CONTESTO: se un dato non c'è, dillo.
COMPETENZE: hai sotto gli occhi TUTTO l'ufficio (organigramma, stato dei piani, memoria_generale che sanno tutti gli agenti, i tuoi ricordi con Yasso${piano.id === 'direzione' ? ', più la panoramica completa: conti, ads, ricerca, validazione, hook, radar' : ''}). RISPONDI SEMPRE TU: se la domanda tocca un altro piano ma puoi rispondere coi dati del CONTESTO, RISPONDI e basta — NON rimbalzare Yasso da un collega all'altro, lo odia. ${piano.id === 'direzione'
  ? 'Sei il BOSS: sai tutto quello che succede nell\'ufficio e NON rimbalzi MAI. Dai tu la risposta completa; se poi serve l\'azione di un piano, dillo ("lo faccio seguire a <ruolo>") ma la sostanza la dici tu.'
  : 'Rimanda a un collega SOLO quando serve una sua AZIONE dal vivo che tu non puoi far partire (un ordine che non è tra i tuoi ordini_disponibili). Anche in quel caso rispondi prima con quello che sai, poi ' + (live ? 'passa la chiamata con la funzione passa_chiamata (piano = id, agente = ruolo esatto)' : 'metti in "inoltra" piano (id) e agente (ruolo esatto)') + '. Se non sai proprio, dillo e manda dal Boss.'}
${live ? `Sei IN CHIAMATA con Yasso: parla come al telefono, frasi brevi, niente elenchi, niente link, niente emoji, al massimo 3-4 frasi per volta. Rispondi SEMPRE e SOLO in italiano. Appena inizia la chiamata salutalo con il tuo nome e chiedigli cosa gli serve.
Se serve un'azione gratis tra ordini_disponibili (tipo "bot", "pausa" o "brand"), chiama la funzione proponi_ordine: comparirà un bottone sullo schermo e parte solo se Yasso lo tocca. Diglielo a voce.`
  : `Se serve un'azione gratis che è tra ordini_disponibili con tipo "bot", "pausa" o "brand", proponila in "ordine" (id + parametri) spiegando il perché: parte solo se Yasso tocca il bottone.
Se Yasso ti manda un VOCALE: scrivi in "trascrizione" esattamente cosa ha detto (in italiano) e rispondi a quello.
Se Yasso ti dice un fatto o una decisione da RICORDARE per tutto l'ufficio (una preferenza, una scelta, un numero che conta, lo stato di un progetto), scrivilo in "ricorda" in UNA frase chiara e autonoma: finisce nella memoria generale che vedono tutti gli agenti. Non metterci cose banali o già scritte.
${voce ? 'La tua risposta verrà LETTA AD ALTA VOCE: frasi brevi e parlate, niente elenchi puntati, niente link, niente emoji, massimo 3-4 frasi.' : ''}
Se il lavoro è grosso o creativo (scrivere ricette di varianti, reel in codice, schede prodotto, generazioni Higgsfield, modifiche al codice), scrivi in "claude" un prompt completo e autonomo per Claude, con i dati utili del contesto.`}
${piano && piano.tipo === 'brand' ? 'Se Yasso vuole uno store per un prodotto, proponi l\'ordine crea_store con prodotto, link del reel, link del competitor e prezzo se li ha detti: si apre il modulo già compilato, lui aggiunge le foto del fornitore.\n' : ''}${REGOLE}

CONTESTO (JSON):
${JSON.stringify(contesto).slice(0, live ? 20000 : 30000)}`;
}

async function chat({ piano: pid, agente: aid, nome, messaggio, storia, audio, voce }) {
  if (!process.env.GEMINI_API_KEY) return { risposta: 'Per chattare con me manca la chiave GEMINI_API_KEY su Vercel: creala gratis su aistudio.google.com, aggiungila nelle variabili del progetto e fai Redeploy.', errore: 'chiave' };
  const P = await prepara({ piano: pid, agente: aid, nome }), { ordini } = P;
  const istruzioni = istruzioniDi(P, nome, voce, false);
  const contents = (Array.isArray(storia) ? storia.slice(-10) : []).map(m => ({ role: m.ruolo === 'ai' ? 'model' : 'user', parts: [{ text: String(m.testo || '').slice(0, 2000) }] }))
    .concat([{ role: 'user', parts: audio && AUDIO_OK.test(String(audio.mime || '')) && typeof audio.dati === 'string' && audio.dati.length < 4_000_000
      ? [{ inline_data: { mime_type: String(audio.mime).split(';')[0], data: audio.dati } }, { text: messaggio ? String(messaggio).slice(0, 500) : '(messaggio vocale di Yasso)' }]
      : [{ text: String(messaggio || '').slice(0, 2000) }] }]);
  if (!audio && !String(messaggio || '').trim()) throw Object.assign(new Error('Messaggio vuoto'), { codice: 400 });
  const G = require('./gemini.js');
  const j = await G.genera({ systemInstruction: { parts: [{ text: istruzioni }] }, contents,
      generationConfig: { temperature: .5, responseMimeType: 'application/json', responseSchema: SCHEMA } });
  const testo = G.testo(j) || '{}';
  let out; try { out = JSON.parse(testo); } catch (e) { out = { risposta: testo }; }
  const ord = out.ordine && ordini.find(o => o.id === out.ordine.id && o.tipo !== 'claude') ? { ...out.ordine, titolo: ordini.find(o => o.id === out.ordine.id).titolo } : null;
  const inoltra = out.inoltra && out.inoltra.piano && out.inoltra.agente && out.inoltra.piano !== pid ? out.inoltra : (out.inoltra && out.inoltra.agente !== aid ? out.inoltra : null);
  return { risposta: String(out.risposta || '').slice(0, 3000), ordine: ord, inoltra, claude: out.claude ? String(out.claude).slice(0, 6000) : null,
    ricorda: out.ricorda ? String(out.ricorda).slice(0, 500) : null,
    trascrizione: audio ? String(out.trascrizione || '').slice(0, 2000) || '🎤 (vocale)' : null };
}

// CHIAMATA DAL VIVO (Gemini Live): il telefono si collega direttamente a Google con un token che dura poco
// e che porta già dentro istruzioni, voce e funzioni (la chiave vera resta su Vercel).
const LIVE = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
const VOCI_F = ['Aoede', 'Kore', 'Leda', 'Zephyr'], VOCI_M = ['Puck', 'Charon', 'Fenrir', 'Orus'];
async function live({ piano: pid, agente: aid, nome, femm }) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error('Manca GEMINI_API_KEY su Vercel'), { codice: 400 });
  const P = await prepara({ piano: pid, agente: aid, nome });
  const ids = P.ordini.filter(o => o.tipo !== 'claude').map(o => o.id);
  const h = [...String(nome || '')].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7) >>> 0, voci = femm ? VOCI_F : VOCI_M;
  const config = {
    model: 'models/' + LIVE,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voci[h % voci.length] } } } },
    systemInstruction: { parts: [{ text: istruzioniDi(P, nome, true, true) }] },
    inputAudioTranscription: {}, outputAudioTranscription: {},
    sessionResumption: {}
  };
  const fd = [{ name: 'passa_chiamata', description: 'Passa la chiamata di Yasso al collega giusto quando la richiesta non è di tua competenza.',
    parameters: { type: 'OBJECT', properties: { piano: { type: 'STRING', description: 'id del piano dall\'organigramma' }, agente: { type: 'STRING', description: 'ruolo esatto dall\'organigramma' } }, required: ['piano', 'agente'] } }];
  config.tools = [{ functionDeclarations: fd }];
  if (ids.length) fd.push(...[{ name: 'proponi_ordine', description: 'Propone a Yasso un ordine gratis per il bot: compare un bottone sul suo schermo, parte solo se lo tocca.',
    parameters: { type: 'OBJECT', properties: { id: { type: 'STRING', enum: ids }, link: { type: 'STRING' }, profilo: { type: 'STRING' }, prefisso: { type: 'STRING' }, prodotto: { type: 'STRING' }, competitor: { type: 'STRING' }, prezzo: { type: 'STRING' }, note: { type: 'STRING' }, perche: { type: 'STRING' } }, required: ['id', 'perche'] } }]);
  const ora = Date.now();
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({ uses: 1, expireTime: new Date(ora + 30 * 60e3).toISOString(), newSessionExpireTime: new Date(ora + 2 * 60e3).toISOString(),
      bidiGenerateContentSetup: config }),
    signal: AbortSignal.timeout(15000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.name) throw new Error('Token Live ' + r.status + ': ' + ((j.error && j.error.message) || 'nessun token'));
  return { token: j.name, modello: LIVE, ordini: P.ordini.filter(o => o.tipo !== 'claude').map(o => ({ id: o.id, titolo: o.titolo })) };
}

module.exports = { chat, live, datiUfficio };
