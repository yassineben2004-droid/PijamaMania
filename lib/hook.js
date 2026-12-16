// UFFICIO — HOOK PIPELINE: scompone un reel in una struttura replicabile.
// La trascrizione + dati grezzi (scene, OCR, parlato, drop) li produce già il bot (analizza_reel.py,
// faster-whisper, gratis) e li salva in analisi/<id>/report.md. Qui l'LLM li trasforma in una
// scomposizione dell'hook: tipo di hook, struttura beat-per-beat, perché funziona, e uno script
// replicabile col metodo Mani + TTPAnt per rifarlo su un prodotto di Yasso.
//
// LLM: Groq se c'è GROQ_API_KEY (veloce), altrimenti Gemini (già configurato) — così gira da subito.
const RAW = 'https://raw.githubusercontent.com/yassineben2004-droid/auto-edit-post/main/analisi/';

const TASSONOMIA = `FORMAT/HOOK PROVEN (metodo Mani + TTPAnt): problema drammatico / "oh no", situazione assurda, reazione shock,
reveal sul beat drop, "cosa pensano che vendiamo vs cosa vendiamo", regalo con storia, prototipo vs prodotto,
risposta a un commento, voiceover "me l'hanno regalato", POV, "non sapevi di averne bisogno", Top X regali per…, confronto "chi è meglio".
Il prodotto non si satura, si satura il contenuto: leve = nuovo angolo, nuovo format, variante, nuovo pubblico.
VIETATO: frasi su tempi di ordine/consegna, recensioni o scorte/countdown finti, prezzi barrati gonfiati, claim di salute, prima/dopo falsi, persone reali o marchi altrui.`;

function idDaLink(link) {
  const m = String(link || '').match(/\/(?:reel|reels|p|video|shorts)\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  return String(link || '').replace(/\W+/g, '_').slice(-20);
}

async function fetchReport(id) {
  const r = await fetch(RAW + encodeURIComponent(id) + '/report.md?t=' + Math.floor(Date.now() / 300000), { signal: AbortSignal.timeout(10000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('report ' + r.status);
  return r.text();
}

async function llm(system, user) {
  if (process.env.GROQ_API_KEY) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + process.env.GROQ_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          temperature: 0.5, response_format: { type: 'json_object' } }),
        signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.choices && j.choices[0]) return j.choices[0].message.content;
      console.error('Groq ko, ripiego su Gemini:', (j.error && j.error.message) || r.status);
    } catch (e) { console.error('Groq errore, ripiego su Gemini:', e.message); }
  }
  const G = require('./gemini.js');
  const j = await G.genera({ contents: [{ role: 'user', parts: [{ text: system + '\n\n' + user }] }],
    generationConfig: { temperature: 0.5, responseMimeType: 'application/json' } });
  return G.testo(j);
}

async function sintesi(reportMd) {
  const system = `Sei l'analista hook dell'Ufficio Dropshipping AI di Yasso (reel organici su Instagram/TikTok, store italiani).
Ti do l'analisi grezza di un reel virale (dati veri estratti dal video: scene coi secondi, testo a schermo via OCR, parlato trascritto, drop audio, metriche).
Scomponilo per capire PERCHÉ funziona e come REPLICARLO su un prodotto di Yasso.
${TASSONOMIA}
Rispondi SOLO con JSON valido:
{"hook":{"tipo":"<dalla tassonomia>","primi_3s":"cosa si vede/sente nei primi 3s","testo_sovrimpressione":"..."},
 "struttura":[{"beat":"hook|tensione|escalation|reveal|cta","da_s":0,"a_s":3,"cosa":"..."}],
 "ritmo":"durata media scena e dove cade il reveal/drop",
 "perche_funziona":"2-3 frasi",
 "tassonomia":["format usati"],
 "script_replicabile":{"idea":"come rifarlo su un prodotto di Yasso","hook_testo":"max 10 parole","scene":["scena 1","scena 2","..."],"cta":"Link in Bio o Commenta <PAROLA> …"}}`;
  const out = await llm(system, 'ANALISI GREZZA DEL REEL:\n' + String(reportMd || '').slice(0, 12000));
  const m = out.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : out); } catch (e) { throw new Error('Sintesi non leggibile, riprova'); }
}

// link → scomposizione. Se il reel non è ancora stato analizzato dal bot, lo dice (va lanciato "Analizza un reel").
async function analizza({ link, id } = {}) {
  id = id || idDaLink(link);
  if (!id) throw Object.assign(new Error('Manca il link del reel'), { codice: 400 });
  const report = await fetchReport(id);
  if (!report) return { ok: false, id, serve_analisi: true,
    messaggio: 'Reel non ancora analizzato dal bot: lancia prima "Analizza un reel" su questo link, poi riprova.' };
  return { ok: true, id, sintesi: await sintesi(report) };
}

module.exports = { analizza, sintesi, idDaLink };
