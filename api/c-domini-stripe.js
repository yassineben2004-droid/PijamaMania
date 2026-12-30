// CENTRALE — registra su Stripe i domini di tutti gli store ("Payment method domains").
// Senza questa registrazione il Payment Element NON mostra Apple Pay (e può non mostrare
// Google Pay / Link) sui nostri checkout. Si apre una volta da loggati:
//   https://pijamamania.it/api/c-domini-stripe
// Registra i domini mancanti, poi mostra lo stato di Apple Pay / Google Pay / Link per ognuno.
// Ripetibile senza problemi: i domini già registrati non vengono duplicati.

const Stripe = require('stripe');
const C = require('../lib/centrale.js');

// Tutti i domini dove c'è un checkout (con e senza www: Stripe li vuole entrambi).
const DOMINI = [
  'pijamamania.it', 'www.pijamamania.it',
  'donidinatale.it', 'www.donidinatale.it',
  'aftershiftstore.shop', 'www.aftershiftstore.shop',
  'soleostore.eu', 'www.soleostore.eu',
  'lucedifede.it', 'www.lucedifede.it',
  'lanella.art', 'www.lanella.art',
  'miciodojo.it', 'www.miciodojo.it',
  'popdisegno.art', 'www.popdisegno.art',
  'ricciolina.it', 'www.ricciolina.it',
  'giocabirba-store.vercel.app',
  'cuoricotto-store.vercel.app',
  'comodea-store.vercel.app',
  'mestolina-store.vercel.app',
  'trucchina-store.vercel.app'
];

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!C.autorizzato(req)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(401).send('<p style="font-family:sans-serif">Prima accedi alla <a href="/centrale">Centrale</a>, poi riapri questa pagina.</p>');
  }
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const righe = [];
  try {
    const esistenti = {};
    for await (const d of stripe.paymentMethodDomains.list({ limit: 100 })) esistenti[d.domain_name] = d;

    try { await C.pronto(); } catch (e) { }   // + i domini degli store creati dall'agente
    const tutti = [...new Set([...DOMINI, ...Object.values(C.STORE).filter(x => x.dominio).flatMap(x => [x.dominio, 'www.' + x.dominio])])];
    for (const nome of tutti) {
      let d = esistenti[nome], azione = 'già registrato';
      try {
        if (!d) { d = await stripe.paymentMethodDomains.create({ domain_name: nome }); azione = 'registrato ora'; }
        else if (!d.enabled) { d = await stripe.paymentMethodDomains.update(d.id, { enabled: true }); azione = 'riattivato'; }
        else if ((d.apple_pay || {}).status !== 'active') { d = await stripe.paymentMethodDomains.validate(d.id); azione = 'riverificato'; }
      } catch (e) {
        righe.push({ nome, azione: 'errore: ' + e.message });
        continue;
      }
      const st = k => (d[k] && d[k].status) || '-';
      const err = k => (d[k] && d[k].status_details && d[k].status_details.error_message) || '';
      righe.push({ nome, azione, apple: st('apple_pay'), google: st('google_pay'), link: st('link'),
        nota: [err('apple_pay'), err('google_pay')].filter(Boolean).join(' · ') });
    }
  } catch (e) {
    righe.push({ nome: '—', azione: 'errore Stripe: ' + e.message });
  }

  const ok = v => v === 'active' ? '✅' : (v === '-' || !v ? '' : '⚠️ ' + esc(v));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Domini Stripe</title>
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;padding:16px;max-width:900px;margin:auto">
<h2>Apple Pay / Google Pay sui domini degli store</h2>
<p>Domini registrati su Stripe (Payment method domains). ✅ = il metodo appare nel checkout di quel dominio.
Un ⚠️ su un dominio che non usi (es. senza www) si può ignorare.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px">
<tr style="text-align:left;border-bottom:2px solid #ddd"><th>Dominio</th><th>Esito</th><th>Apple Pay</th><th>Google Pay</th><th>Link</th><th>Nota</th></tr>
${righe.map(r => `<tr style="border-bottom:1px solid #eee"><td>${esc(r.nome)}</td><td>${esc(r.azione)}</td><td>${ok(r.apple)}</td><td>${ok(r.google)}</td><td>${ok(r.link)}</td><td style="color:#a33">${esc(r.nota || '')}</td></tr>`).join('')}
</table>
<p><a href="/centrale">← Torna alla Centrale</a></p>
</body>`);
};
