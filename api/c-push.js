// CENTRALE — iscrizione del telefono alle notifiche ordini.
//   GET                          → chiave pubblica + quanti telefoni iscritti
//   POST {azione:'iscrivi', sub} → salva il telefono
//   POST {azione:'esci', endpoint}
//   POST {azione:'prova'}        → manda una notifica di prova a tutti
const C = require('../lib/centrale.js');
const P = require('../lib/push.js');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!C.autorizzato(req)) return res.status(401).json({ errore: 'Accesso richiesto' });
  try {
    if (req.method === 'GET') {
      const k = await P.chiavi();
      const n = await C.db().query(`SELECT count(*)::int AS n FROM c_push`);
      return res.status(200).json({ chiave: k.pub, iscritti: n[0].n });
    }
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};
    if (b.azione === 'iscrivi') { await P.iscrivi(b.sub); return res.status(200).json({ ok: true }); }
    if (b.azione === 'esci') { await P.disiscrivi(b.endpoint); return res.status(200).json({ ok: true }); }
    if (b.azione === 'prova') {
      const r = await P.inviaATutti({ title: '🛒 Soleo · 39,90 €', body: 'Notifica di prova: così ti arriveranno i nuovi ordini', url: '/centrale', tag: 'prova' });
      return res.status(200).json(r);
    }
    return res.status(400).json({ errore: 'Azione sconosciuta' });
  } catch (e) {
    console.error('c-push:', e);
    return res.status(e.codice === 'NO_DB' ? 503 : 500).json({ errore: e.message });
  }
};
