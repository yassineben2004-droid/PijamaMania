// UFFICIO — il BOSS (ultimo piano). Due briefing al giorno sul telefono:
//   mattina (cron 08:30): priorità del giorno + assegna da solo i lavori GRATIS ai piani (giri radar/scout/ricerca,
//                         rivalutazione, ricarica code) + segnala chi è bloccato e come correggerlo;
//   sera    (cron 21:30): chiude la giornata con i conti della Finanza, cosa è andato e cosa no.
// Soldi (crediti, ads, acquisti) e kill/pausa: MAI da solo, solo proposte nelle approvazioni.
const C = require('./centrale.js');
const U = require('./ufficio.js');
const F = require('./finanza.js');
const O = require('./ordini-ufficio.js');
const CH = require('./chat-ufficio.js');

const LAVORI_GRATIS = ['giro_radar', 'giro_scout', 'giro_ricerca', 'rivaluta', 'ricarica'];
const MANAGER = {
  'Manager Prodotti': ['ricerca', 'validazione'],
  'Manager Marketing': ['studio', 'ads'],
  'Manager Store': ['store', 'cantiere'],
  'Manager Finanza': ['finanza']
};
const managerDi = p => Object.keys(MANAGER).find(m => MANAGER[m].includes(p.tipo === 'store' || p.tipo === 'cantiere' ? p.tipo : p.id)) || 'Boss';

const SCHEMA = { type: 'OBJECT', properties: {
  titolo: { type: 'STRING' },
  testo: { type: 'STRING' },
  priorita: { type: 'ARRAY', items: { type: 'STRING' } },
  richiami: { type: 'ARRAY', items: { type: 'OBJECT', properties: { manager: { type: 'STRING' }, piano: { type: 'STRING' }, problema: { type: 'STRING' }, correzione: { type: 'STRING' } }, required: ['piano', 'problema', 'correzione'] } },
  lavori: { type: 'ARRAY', items: { type: 'OBJECT', properties: { piano: { type: 'STRING' }, id: { type: 'STRING' }, perche: { type: 'STRING' } }, required: ['piano', 'id', 'perche'] } }
}, required: ['titolo', 'testo', 'priorita'] };

async function situazione(momento) {
  const d = await CH.datiUfficio();
  const oggi = C.giornoRoma(), ieri = C.giornoRoma(new Date(Date.now() - 86400e3));
  const [appr, conto, report] = await Promise.all([
    U.approvazioni().catch(() => []),
    F.conto(momento === 'sera' ? oggi : ieri, momento === 'sera' ? oggi : ieri).catch(e => ({ errore: e.message })),
    momento === 'sera' ? F.report({ forza: true }).catch(e => ({ errore: e.message })) : null
  ]);
  const e = x => (x / 100).toFixed(2) + ' €';
  const piani = d.piani.filter(p => p.tipo !== 'lobby').map(p => ({
    id: p.id, nome: p.nome, tipo: p.tipo, manager: managerDi(p), stato: p.stato, kpi: p.kpi, allarmi: p.allarmi,
    agenti_in_difficolta: (p.agenti || []).filter(a => a.stato === 'rosso' || a.stato === 'giallo').map(a => ({ nome: a.nome, stato: a.stato, righe: (a.righe || []).slice(0, 3) })),
    lavori_gratis: O.perPiano(p).filter(o => LAVORI_GRATIS.includes(o.id)).map(o => o.id)
  }));
  return {
    d, piani,
    approvazioni_in_attesa: appr.filter(a => a.stato === 'attesa').map(a => a.titolo).slice(0, 8),
    conti: conto.errore ? 'non disponibili' : { giorno: momento === 'sera' ? 'oggi' : 'ieri', ordini: conto.totale.ordini, incassato: e(conto.totale.incassato), profitto: e(conto.totale.profitto), margine: conto.totale.margine,
      store: Object.fromEntries(Object.entries(conto.store).map(([k, x]) => [conto.store_nomi[k] || k, { ordini: x.ordini, profitto: e(x.profitto) }])) },
    report_finanza: report && !report.errore ? report.dati : null,
    ads: await require('./ads.js').analisi().then(a => ({ totale: a.totale, campagne: a.campagne.slice(0, 10).map(c => ({ nome: c.nome, store: c.store, verdetto: c.verdetto, perche: c.perche, spesa_7g: c.spesa_7g / 100, roas_7g: c.roas_7g })) })).catch(e => 'non collegate: ' + e.message),
    cosa_ha_chiesto_yasso_agli_agenti: await require('./memoria.js').recenti(15).catch(() => []),
    eventi_recenti: (d.eventi || []).slice(0, 15).map(x => ({ t: x.t, tipo: x.tipo, agente: x.agente, piano: x.nome_piano || x.piano, testo: x.testo }))
  };
}

function briefingSemplice(momento, s) {   // senza Gemini: riassunto fatto a regole
  const rossi = s.piani.filter(p => p.stato === 'rosso'), gialli = s.piani.filter(p => p.stato === 'giallo');
  const priorita = [...rossi.map(p => `${p.nome}: ${(p.allarmi || [])[0] || 'bloccato'}`), ...gialli.map(p => `${p.nome}: ${(p.allarmi || [])[0] || 'da controllare'}`)].slice(0, 3);
  if (s.approvazioni_in_attesa.length) priorita.push(`${s.approvazioni_in_attesa.length} decisioni ti aspettano nella Lobby`);
  const c = typeof s.conti === 'object' ? `${s.conti.giorno === 'oggi' ? 'Oggi' : 'Ieri'} ${s.conti.ordini} ordini, profitto ${s.conti.profitto}.` : '';
  const lavori = momento === 'mattina' ? s.piani.filter(p => p.id === 'ricerca').map(p => ({ piano: p.id, id: 'giro_radar', perche: 'giro del mattino per i trend' })) : [];
  return { titolo: momento === 'mattina' ? '👑 Buongiorno, ecco la giornata' : '👑 Chiusura della giornata', testo: c || 'Ufficio al lavoro.', priorita: priorita.slice(0, 3),
    richiami: rossi.map(p => ({ manager: p.manager, piano: p.id, problema: (p.allarmi || [])[0] || 'piano bloccato', correzione: 'controlla il piano e sblocca' })), lavori };
}

async function chiediAGemini(momento, s) {
  const istruzioni = `Sei il BOSS dell'Ufficio Dropshipping AI di Yasso: stai all'ultimo piano, sotto di te 4 manager (Prodotti = ricerca+validazione, Marketing = studio creativo e contenuti, Store = piani degli store e cantieri, Finanza = conti).
Scrivi il briefing della ${momento === 'mattina' ? 'MATTINA: cosa conta oggi' : 'SERA: com\'è andata oggi, conti compresi'} in italiano, dai del tu a Yasso, diretto e concreto come un capo che fa rendere l'azienda.
- titolo: max 60 caratteri, inizia con 👑.
- testo: 2-3 frasi con i numeri veri.
- priorita: le 3 cose più importanti per Yasso, in ordine (ognuna max 90 caratteri), azioni concrete.
- richiami: per ogni piano bloccato o agente in difficoltà, il manager responsabile, il problema e la correzione (anche "serve che Yasso metta il token X").
- lavori: ${momento === 'mattina' ? 'fino a 3 lavori GRATIS da far partire adesso, SOLO tra lavori_gratis del piano giusto (piano = id del piano). Ricarica solo se la coda dello store è bassa. Niente lavori inutili.' : 'lascia vuoto.'}
Usa SOLO i dati: se mancano, dillo. Regole del metodo: kill a 15 reel senza outlier, store a 20-30 commenti di domanda, soldi solo con l'ok di Yasso, mai frasi su tempi di consegna.

DATI (JSON):
${JSON.stringify({ ...s, d: undefined }).slice(0, 28000)}`;
  const G = require('./gemini.js');
  const j = await G.genera({ contents: [{ role: 'user', parts: [{ text: istruzioni }] }],
    generationConfig: { temperature: .4, responseMimeType: 'application/json', responseSchema: SCHEMA } });
  return JSON.parse(G.testo(j) || '{}');
}

async function briefing(momento, { forza } = {}) {
  momento = momento === 'sera' ? 'sera' : 'mattina';
  await F.costi();   // crea le tabelle se servono (c_config compresa)
  const oggi = C.giornoRoma(), k = 'boss_' + momento + '_giorno';
  if (!forza) {
    const rows = await C.db().query(`SELECT v FROM c_config WHERE k = $1`, [k]);
    if (rows[0] && rows[0].v === oggi) return { gia: true };
  }
  const s = await situazione(momento);
  let b;
  try { b = process.env.GEMINI_API_KEY ? await chiediAGemini(momento, s) : briefingSemplice(momento, s); }
  catch (e) { console.error('boss gemini:', e.message); b = briefingSemplice(momento, s); }

  // il Boss assegna i lavori gratis (solo la mattina, max 3, solo quelli permessi per quel piano)
  const fatti = [];
  if (momento === 'mattina') {
    for (const l of (b.lavori || []).slice(0, 3)) {
      const piano = s.d.piani.find(p => p.id === l.piano), info = s.piani.find(p => p.id === l.piano);
      if (!piano || !info || !info.lavori_gratis.includes(l.id) || fatti.some(f => f.id === l.id && f.piano === l.piano)) continue;
      try {
        const r = await O.esegui(l.id, {}, piano);
        await U.registraOrdine({ piano: piano.id, agente: 'Boss', ordine: l.id, descrizione: (r.descrizione || l.id) + ' — ' + l.perche, esito: 'inviato' });
        fatti.push({ ...l, esito: 'partito' });
      } catch (e) {
        await U.registraOrdine({ piano: piano.id, agente: 'Boss', ordine: l.id, esito: 'errore', errore: e.message }).catch(() => {});
        fatti.push({ ...l, esito: 'non partito: ' + e.message });
      }
    }
  }
  if (momento === 'mattina' && typeof s.ads === 'object') {   // proposte kill/scala delle campagne (partono solo col tuo sì)
    try { const A = require('./ads.js'); const p = await A.proponi(await A.analisi()); if (p.length) fatti.push({ piano: 'ads', id: 'proposte_ads', perche: p.length + ' proposte', esito: 'nelle approvazioni' }); } catch (e) { }
  }
  const out = { momento, giorno: oggi, titolo: String(b.titolo || '👑 Briefing').slice(0, 80), testo: String(b.testo || ''), priorita: (b.priorita || []).slice(0, 3),
    richiami: (b.richiami || []).slice(0, 6), lavori: fatti, conti: s.conti, creato: new Date().toISOString() };
  await C.db().query(`INSERT INTO c_config (k, v) VALUES ($1, $2), ('boss_briefing', $3) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [k, oggi, JSON.stringify(out)]);
  out.corpo = [out.testo, ...out.priorita.map((p, i) => `${i + 1}. ${p}`), fatti.length ? 'Ho fatto partire: ' + fatti.map(f => f.id.replace('_', ' ')).join(', ') : ''].filter(Boolean).join('\n');
  return out;
}
async function ultimo() {
  await F.costi();
  const rows = await C.db().query(`SELECT v FROM c_config WHERE k = 'boss_briefing'`);
  try { return rows[0] ? JSON.parse(rows[0].v) : null; } catch (e) { return null; }
}

module.exports = { briefing, ultimo, MANAGER, managerDi };
