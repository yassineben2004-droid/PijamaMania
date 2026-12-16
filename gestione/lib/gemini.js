// Chiamata a Gemini con riprova: se Google è sovraccarico (503/429/500) riprova e poi passa a un modello di riserva.
const MODELLI = [process.env.GEMINI_MODEL || 'gemini-flash-latest', 'gemini-flash-lite-latest'];
const attesa = ms => new Promise(r => setTimeout(r, ms));
async function genera(body, { timeout = 25000 } = {}) {
  let ultimo;
  for (const [i, modello] of MODELLI.entries()) {
    for (let tentativo = 0; tentativo < 2; tentativo++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modello}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeout)
      }).catch(e => ({ ok: false, status: 0, json: async () => ({ error: { message: e.message } }) }));
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j;
      ultimo = new Error('Gemini ' + r.status + ': ' + ((j.error && j.error.message) || ''));
      if (![0, 429, 500, 503].includes(r.status)) throw ultimo;
      if (tentativo === 0 && i === 0) await attesa(1200);
    }
  }
  throw new Error('Google è sovraccarico in questo momento, riprova tra un minuto');
}
const testo = j => (((j.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || '').join('') || '';
module.exports = { genera, testo };
