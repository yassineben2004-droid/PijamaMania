// UFFICIO — piano ADS MANAGER: legge le campagne Meta del Business Manager e propone kill / scala.
// Non spende MAI da solo: ogni azione (pausa, budget più alto) diventa un'approvazione e parte solo col tuo ok.
//
// Su Vercel: TOKEN_ADS = token dell'utente di sistema con ads_read + ads_management (sugli account pubblicitari)
//            ADS_ACCOUNT (facoltativo) = act_123,act_456 ; se manca usa tutti gli account del token.
const C = require('./centrale.js');
const V = process.env.META_API_VERSION || 'v23.0';
const G = 'https://graph.facebook.com/' + V;

// soglie del metodo (prudenti per test da 10-30 €/giorno)
const SOGLIE = { kill_spesa_senza_vendite: 3000, kill_giorni_min: 3, kill_roas_rel: .7, kill_spesa_min: 5000,
  scala_roas_rel: 1.5, scala_acquisti_min: 3, scala_aumento: .2, roas_pareggio_base: 1.7 };

async function api(percorso, opz = {}) {
  const t = process.env.TOKEN_ADS;
  if (!t) throw Object.assign(new Error('Manca TOKEN_ADS su Vercel (token con ads_read + ads_management)'), { codice: 503, manca: 'TOKEN_ADS' });
  const url = new URL(G + percorso);
  if (!opz.method || opz.method === 'GET') url.searchParams.set('access_token', t);
  const r = await fetch(url, opz.method === 'POST' ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...opz.campi, access_token: t }), signal: AbortSignal.timeout(20000) } : { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw Object.assign(new Error('Meta: ' + ((j.error && j.error.message) || r.status)), { codice: 502 });
  return j;
}
async function tutte(percorso) {   // segue la paginazione
  const out = []; let j = await api(percorso), giri = 0;
  for (;;) { out.push(...(j.data || [])); if (!j.paging || !j.paging.next || ++giri > 10) break; const r = await fetch(j.paging.next); j = await r.json(); }
  return out;
}

async function account() {
  if (process.env.ADS_ACCOUNT) return process.env.ADS_ACCOUNT.split(',').map(s => s.trim()).filter(Boolean).map(id => ({ id: id.startsWith('act_') ? id : 'act_' + id }));
  return tutte('/me/adaccounts?fields=id,name,account_status,currency&limit=50');
}

const azione = (lista, tipi) => { for (const t of tipi) { const a = (lista || []).find(x => x.action_type === t); if (a) return Number(a.value) || 0; } return 0; };
const ACQ = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
const storeDi = nome => { const n = String(nome || '').toLowerCase().replace(/\s+/g, ''); return Object.keys(C.STORE).find(k => n.includes(k) || n.includes(C.STORE[k].nome.toLowerCase().replace(/\s+/g, ''))) || null; };

// margine lordo per store (dalla Finanza) → ROAS di pareggio = 1 / margine
async function pareggio() {
  try {
    const F = require('./finanza.js');
    const c = await F.conto(C.giornoRoma(new Date(Date.now() - 29 * 86400e3)), C.giornoRoma());
    return Object.fromEntries(Object.entries(c.store).map(([k, x]) => { const ric = x.incassato - x.rimborsi, m = ric > 0 && x.merce ? (ric - x.merce - x.commissioni) / ric : null;
      return [k, m && m > .1 ? Math.round(100 / m) / 100 : SOGLIE.roas_pareggio_base]; }));
  } catch (e) { return {}; }
}

async function analisi() {
  const conti = await account(), be = await pareggio(), campagne = [];
  for (const acc of conti.slice(0, 5)) {
    const [lista, ins7, insOggi] = await Promise.all([
      tutte(`/${acc.id}/campaigns?fields=id,name,status,effective_status,daily_budget,lifetime_budget,created_time,objective&limit=100`),
      tutte(`/${acc.id}/insights?level=campaign&date_preset=last_7d&fields=campaign_id,spend,impressions,clicks,ctr,cpc,actions,action_values&limit=200`),
      tutte(`/${acc.id}/insights?level=campaign&date_preset=today&fields=campaign_id,spend,actions,action_values&limit=200`)
    ]);
    const I7 = Object.fromEntries(ins7.map(x => [x.campaign_id, x])), IO = Object.fromEntries(insOggi.map(x => [x.campaign_id, x]));
    for (const c of lista) {
      if (!['ACTIVE', 'PAUSED'].includes(c.effective_status) && !I7[c.id]) continue;
      const i = I7[c.id] || {}, o = IO[c.id] || {};
      const spesa = Math.round(Number(i.spend || 0) * 100), acquisti = azione(i.actions, ACQ), valore = Math.round(azione(i.action_values, ACQ) * 100);
      const store = storeDi(c.name), roasPar = be[store] || SOGLIE.roas_pareggio_base, roas = spesa ? Math.round(valore / spesa * 100) / 100 : null;
      const giorni = Math.floor((Date.now() - Date.parse(c.created_time)) / 86400e3);
      let verdetto = 'tieni', perche = '';
      if (c.effective_status !== 'ACTIVE') { verdetto = 'ferma'; perche = 'campagna non attiva'; }
      else if (acquisti === 0 && spesa >= SOGLIE.kill_spesa_senza_vendite && giorni >= SOGLIE.kill_giorni_min) { verdetto = 'kill'; perche = `${(spesa / 100).toFixed(0)} € spesi in 7 giorni senza vendite`; }
      else if (roas != null && spesa >= SOGLIE.kill_spesa_min && roas < roasPar * SOGLIE.kill_roas_rel) { verdetto = 'kill'; perche = `ROAS ${roas} sotto il pareggio (${roasPar})`; }
      else if (roas != null && acquisti >= SOGLIE.scala_acquisti_min && roas >= roasPar * SOGLIE.scala_roas_rel) { verdetto = 'scala'; perche = `ROAS ${roas} (pareggio ${roasPar}) con ${acquisti} vendite`; }
      else if (giorni < SOGLIE.kill_giorni_min || spesa < SOGLIE.kill_spesa_senza_vendite) { verdetto = 'aspetta'; perche = 'troppo presto per giudicare'; }
      campagne.push({ id: c.id, account: acc.id, nome: c.name, store, stato: c.effective_status, obiettivo: c.objective, giorni,
        budget_giorno: c.daily_budget ? Number(c.daily_budget) : null, spesa_7g: spesa, acquisti_7g: acquisti, valore_7g: valore, roas_7g: roas,
        roas_pareggio: roasPar, cpa_7g: acquisti ? Math.round(spesa / acquisti) : null, ctr: i.ctr ? Number(Number(i.ctr).toFixed(2)) : null,
        cpc: i.cpc ? Math.round(Number(i.cpc) * 100) : null, spesa_oggi: Math.round(Number(o.spend || 0) * 100), acquisti_oggi: azione(o.actions, ACQ), verdetto, perche });
    }
  }
  const t = campagne.reduce((s, c) => ({ spesa_7g: s.spesa_7g + c.spesa_7g, valore_7g: s.valore_7g + c.valore_7g, acquisti_7g: s.acquisti_7g + c.acquisti_7g, spesa_oggi: s.spesa_oggi + c.spesa_oggi }),
    { spesa_7g: 0, valore_7g: 0, acquisti_7g: 0, spesa_oggi: 0 });
  t.roas_7g = t.spesa_7g ? Math.round(t.valore_7g / t.spesa_7g * 100) / 100 : null;
  return { account: conti.map(a => ({ id: a.id, nome: a.name })), totale: t, campagne: campagne.sort((a, b) => b.spesa_7g - a.spesa_7g), soglie: SOGLIE, aggiornato: new Date().toISOString() };
}

// kill/scala → approvazioni (una per campagna e settimana), con notifica
async function proponi(a) {
  const U = require('./ufficio.js'), P = require('./push.js');
  const sett = C.giornoRoma().slice(0, 8) + Math.ceil(new Date().getDate() / 7);
  const fatte = [];
  for (const c of a.campagne.filter(x => x.verdetto === 'kill' || x.verdetto === 'scala')) {
    const nuovo = c.verdetto === 'scala' && c.budget_giorno ? Math.round(c.budget_giorno * (1 + SOGLIE.scala_aumento)) : null;
    const titolo = c.verdetto === 'kill' ? `Ads: metti in pausa «${c.nome}»?` : `Ads: scala «${c.nome}» +${SOGLIE.scala_aumento * 100}%${nuovo ? ` (${(c.budget_giorno / 100).toFixed(0)} → ${(nuovo / 100).toFixed(0)} €/giorno)` : ''}?`;
    const r = await U.proponi({ tipo: c.verdetto === 'kill' ? 'kill' : 'scala', titolo, testo: c.perche + ` · spesa 7g ${(c.spesa_7g / 100).toFixed(2)} €, vendite ${c.acquisti_7g}, ROAS ${c.roas_7g ?? '—'}`,
      chiave: `ads:${c.id}:${c.verdetto}:${sett}`, dati: { ads: { azione: c.verdetto === 'kill' ? 'pausa' : 'scala', campagna: c.id, aumento: SOGLIE.scala_aumento } } }, 'Ads manager');
    if (r.nuova) { fatte.push(titolo); await P.inviaATutti({ title: c.verdetto === 'kill' ? '🪦 Da approvare' : '🚀 Da approvare', body: titolo, url: '/centrale#ufficio', tag: 'ufficio-' + r.id }).catch(() => {}); }
  }
  return fatte;
}

// eseguita SOLO dopo il tuo "sì" nelle approvazioni
async function esegui(ads) {
  if (ads.azione === 'pausa') { await api('/' + ads.campagna, { method: 'POST', campi: { status: 'PAUSED' } }); return 'campagna in pausa'; }
  if (ads.azione === 'scala') {
    const k = 1 + Math.min(.5, Number(ads.aumento) || .2);
    const c = await api(`/${ads.campagna}?fields=daily_budget`);
    if (c.daily_budget) { const n = Math.round(Number(c.daily_budget) * k); await api('/' + ads.campagna, { method: 'POST', campi: { daily_budget: String(n) } }); return `budget campagna → ${(n / 100).toFixed(2)} €/giorno`; }
    const set = await tutte(`/${ads.campagna}/adsets?fields=id,daily_budget,effective_status&limit=50`);
    const fatti = [];
    for (const s of set.filter(x => x.daily_budget && x.effective_status === 'ACTIVE')) { const n = Math.round(Number(s.daily_budget) * k); await api('/' + s.id, { method: 'POST', campi: { daily_budget: String(n) } }); fatti.push((n / 100).toFixed(2)); }
    return fatti.length ? `budget di ${fatti.length} gruppi alzati (+${Math.round((k - 1) * 100)}%)` : 'nessun budget giornaliero da alzare';
  }
  throw new Error('Azione ads sconosciuta');
}

// spesa ads per giorno (per la Finanza)
async function spesaGiorni(da, a) {
  if (!process.env.TOKEN_ADS) return null;
  const out = {};
  for (const acc of (await account()).slice(0, 5)) {
    const righe = await tutte(`/${acc.id}/insights?level=campaign&time_range=${encodeURIComponent(JSON.stringify({ since: da, until: a }))}&time_increment=1&fields=campaign_name,spend&limit=500`);
    for (const r of righe) { const k = r.date_start, s = storeDi(r.campaign_name) || ''; out[k] = out[k] || {}; out[k][s] = (out[k][s] || 0) + Math.round(Number(r.spend || 0) * 100); }
  }
  return out;
}

module.exports = { analisi, proponi, esegui, spesaGiorni, SOGLIE };
