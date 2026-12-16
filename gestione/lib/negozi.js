// UFFICIO — agente BRAND E SITO: da un prodotto approvato a uno store online.
//   1. pacchetto(): scheda prodotto (metodo Mani + TTPAnt) + 3 nomi con dominio verificato libero + testi completi (Gemini + Google)
//   2. tu scegli il nome  →  costruisci(): genera lo store dal motore (repo "negozi", cartella _motore), commit nella cartella <slug>,
//      progetto Vercel (root = <slug>), variabili condivise collegate, primo deploy, store registrato nella Centrale
//   3. dominio: compraDominio() SOLO dopo il tuo ok (spende soldi), poi collegaDominio()
// Token: UFFICIO_ORDINI / GITHUB_AZIONI (GitHub, deve includere il repo "negozi") e VERCEL_TOKEN.
const C = require('./centrale.js');
const G = require('./gemini.js');
const M = require('./negozi-motore.js');

const REPO = process.env.NEGOZI_REPO || 'yassineben2004-droid/Negozi';
const ghToken = () => process.env.GITHUB_AZIONI || process.env.UFFICIO_ORDINI;
const err = (m, codice = 400) => Object.assign(new Error(m), { codice });

async function gh(percorso, opz = {}) {
  if (!ghToken()) throw err('Manca il token GitHub su Vercel (UFFICIO_ORDINI)', 503);
  const r = await fetch('https://api.github.com' + percorso, { method: opz.method || 'GET',
    headers: { Authorization: 'Bearer ' + ghToken(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    body: opz.body ? JSON.stringify(opz.body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(`GitHub ${r.status}: ${j.message || ''}${r.status === 404 ? ' (il token vede il repo "negozi"?)' : ''}`, 502);
  return j;
}
async function vc(percorso, opz = {}) {
  if (!process.env.VERCEL_TOKEN) throw err('Manca VERCEL_TOKEN su Vercel', 503);
  const q = process.env.VERCEL_TEAM ? (percorso.includes('?') ? '&' : '?') + 'teamId=' + process.env.VERCEL_TEAM : '';
  const r = await fetch('https://api.vercel.com' + percorso + q, { method: opz.method || 'GET',
    headers: { Authorization: 'Bearer ' + process.env.VERCEL_TOKEN, 'Content-Type': 'application/json' },
    body: opz.body ? JSON.stringify(opz.body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(`Vercel ${r.status}: ${(j.error && j.error.message) || ''}`, 502);
  return j;
}

/* ---------- archivio dei negozi (tabella c_negozi della Centrale) ---------- */
async function salva(slug, campi) {
  await C.pronto();
  const r = await C.db().query(`INSERT INTO c_negozi (slug, nome, dominio, stato, dati) VALUES ($1,$2,$3,$4,$5::jsonb)
    ON CONFLICT (slug) DO UPDATE SET nome = COALESCE($2, c_negozi.nome), dominio = COALESCE($3, c_negozi.dominio), stato = COALESCE($4, c_negozi.stato),
      dati = c_negozi.dati || $5::jsonb, aggiornato = now() RETURNING *`,
    [slug, campi.nome || null, campi.dominio || null, campi.stato || null, JSON.stringify(campi.dati || {})]);
  return r[0];
}
async function elenco() {
  await C.pronto();
  return C.db().query(`SELECT slug, nome, dominio, stato, dati, creato, aggiornato FROM c_negozi ORDER BY aggiornato DESC LIMIT 50`);
}
async function uno(slug) { await C.pronto(); return (await C.db().query(`SELECT * FROM c_negozi WHERE slug = $1`, [slug]))[0] || null; }

/* ---------- domini: liberi? quanto costano? (gratis da controllare) ---------- */
async function dominio(nome) {
  try {
    const [st, pr] = await Promise.all([vc('/v4/domains/status?name=' + encodeURIComponent(nome)), vc('/v4/domains/price?name=' + encodeURIComponent(nome)).catch(() => ({}))]);
    return { nome, libero: !!st.available, prezzo: pr.price ?? null, anni: pr.period ?? 1 };
  } catch (e) { return { nome, libero: null, errore: e.message }; }
}

/* ---------- 1. pacchetto brand ---------- */
const REGOLE = `Metodo Mani + TTPAnt: prodotto 80% / contenuto 20%; prezzo con valore percepito ≥ 30-40 € o leva (bundle, versione premium); 0-2 competitor = ricalca la struttura, 3+ = serve una leva; pubblico grande, adulto, regalabile.
Legalità UE/IT: niente prezzi barrati, niente recensioni o scorte finte, niente claim di salute, niente "fatto a mano" se falso, niente frasi su tempi di consegna (solo nelle FAQ: 7-12 giorni lavorativi + 1-2 di preparazione, già incluso dal motore), recesso 14 giorni.
Promettere SOLO caratteristiche che il prodotto ha davvero: se non sei sicuro di una caratteristica, scrivila in "da_verificare".`;

// foto del fornitore: arrivano dal telefono già ridotte (JPEG), finiscono nel repo in _foto/<bozza>/ e poi nello store
function leggiFoto(foto) {
  return (Array.isArray(foto) ? foto : []).slice(0, 8).map(f => {
    const m = String(f || '').match(/^(?:data:(image\/(?:jpeg|png|webp));base64,)?([A-Za-z0-9+/=]+)$/);
    if (!m) return null; const b = Buffer.from(m[2], 'base64');
    return b.length > 200 && b.length < 1.5e6 ? { mime: m[1] || 'image/jpeg', b64: m[2] } : null;
  }).filter(Boolean);
}
async function caricaFoto(bozza, foto) {
  if (!foto.length) return [];
  const ref = await gh(`/repos/${REPO}/git/ref/heads/main`), commit = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
  const voci = [];
  for (const [i, f] of foto.entries()) {
    const bl = await gh(`/repos/${REPO}/git/blobs`, { method: 'POST', body: { content: f.b64, encoding: 'base64' } });
    voci.push({ path: `_foto/${bozza}/${i + 1}.jpg`, mode: '100644', type: 'blob', sha: bl.sha });
  }
  const albero = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: commit.tree.sha, tree: voci } });
  const c = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message: `Foto fornitore per la bozza ${bozza}`, tree: albero.sha, parents: [ref.object.sha] } });
  await gh(`/repos/${REPO}/git/refs/heads/main`, { method: 'PATCH', body: { sha: c.sha } });
  return voci.map(v => ({ path: v.path, sha: v.sha }));
}

async function pacchetto({ prodotto, link, competitor, note, prezzo, foto }) {
  const immagini = leggiFoto(foto);
  if (!process.env.GEMINI_API_KEY) throw err('Manca GEMINI_API_KEY su Vercel');
  if (!prodotto && !link) throw err('Dimmi il prodotto o un link');
  const prompt = `Sei l'agente "Brand e sito" dell'Ufficio Dropshipping AI di Yasso (store italiani, contenuti organici su Reels/TikTok). Fai ricerca su Google: competitor in Italia e all'estero, prezzi (Amazon.it, Trovaprezzi, siti brand), fornitori, recensioni.
${REGOLE}

PRODOTTO: ${prodotto || ''} ${link ? '\nLINK (reel o prodotto): ' + link : ''} ${competitor ? '\nCOMPETITOR (studialo: prezzo, offerta, testi, cosa promette): ' + competitor : ''} ${immagini.length ? '\nTi allego ' + immagini.length + ' foto del prodotto dal fornitore: descrivi e prometti solo ciò che si vede o che è confermato.' : ''} ${note ? '\nNOTE DI YASSO: ' + note : ''} ${prezzo ? '\nPREZZO VOLUTO: ' + prezzo + ' €' : ''}

Rispondi SOLO con JSON valido:
{"scheda":{"cosa":"...","domanda":"...","concorrenza":"...","prezzi_mercato":"...","pubblico":"...","verdetto":"GO|GO con leva|NO","leva":"...","perche":"..."},
 "nomi":[{"nome":"...","slug":"solo lettere minuscole","domini":["nome.it","nome.shop","altro.it"],"perche":"..."} x3 (nomi da brand, facili da dire, NON parole come piedi/sexy che sembrano strane)],
 "prezzo_centesimi":2490, "sconti":{"2":15,"3":20}, "prefisso":"2 lettere maiuscole", "accento":"#rrggbb (colore del brand, leggibile su bianco)", "emoji":"1 emoji",
 "unita":["singolare","plurale"], "nav":"es. La cuffia", "prodotto_nome":"nome completo del prodotto", "prodotto_breve":"2-3 parole",
 "home":{"meta":"1 frase","h1":"max 7 parole","sub":"1 frase","alt":"descrizione foto principale","perche_titolo":"2-3 parole","perche_testo":"1 frase"},
 "confezione":"cosa c'è nella confezione e cosa NON è incluso, 1-2 frasi",
 "testi":{"titolo":"<Prodotto> — <Nome>","meta":"1-2 frasi SEO","badge":"MAIUSCOLO max 6 parole + emoji","sub":"come è fatto, 3-4 frasi","chips":["emoji + vantaggio" x4],
   "blocchi":[["img/<prefisso minuscolo>-3.jpg","","titolo problema","testo"],["img/..-1.jpg","","titolo soluzione","testo"],["img/..-5.jpg","","titolo","testo"],["img/..-4.jpg","","titolo","testo"]],
   "faq":[["Cosa c'è nella confezione?","..."],["domanda vera del cliente","..."],["...","..."],["Le foto sono del prodotto reale?","Le scene nelle foto e nei video mostrano come si usa ... colori e dettagli possono variare leggermente."]]},
 "sotto":["Per te","Uno per te, uno da regalare","..."],
 "da_verificare":["caratteristiche da confermare col fornitore"],
 "fonti_prezzi":["sito: prezzo"]}`;
  const j = await G.genera({ contents: [{ role: 'user', parts: [{ text: prompt }, ...immagini.slice(0, 4).map(f => ({ inlineData: { mimeType: f.mime, data: f.b64 } }))] }], tools: [{ google_search: {} }], generationConfig: { temperature: .6 } }, { timeout: 50000 });
  const t = G.testo(j), mm = t.match(/\{[\s\S]*\}/);
  let p; try { p = JSON.parse(mm ? mm[0] : t); } catch (e) { throw err('Pacchetto non leggibile, riprova'); }
  // domini: controllo vero (gratis) per ogni nome
  for (const n of (p.nomi || []).slice(0, 3)) {
    n.slug = String(n.slug || n.nome || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 30);
    n.domini_controllati = await Promise.all((n.domini || [n.slug + '.it', n.slug + '.shop']).slice(0, 3).map(dominio));
  }
  p.fonti = ((((j.candidates || [])[0] || {}).groundingMetadata || {}).groundingChunks || []).map(g => g.web && { titolo: g.web.title, url: g.web.uri }).filter(Boolean).slice(0, 8);
  p.richiesta = { prodotto, link, competitor, note, prezzo };
  const bozza = 'b' + Date.now().toString(36);
  try { p.foto = await caricaFoto(bozza, immagini); } catch (e) { p.foto = []; p.errore_foto = e.message; }
  await salva(bozza, { nome: (p.nomi && p.nomi[0] && p.nomi[0].nome) || 'Bozza', stato: 'bozza', dati: { pacchetto: p } });
  return { bozza, pacchetto: p };
}

// dal pacchetto + nome scelto → negozio.json per il motore
function negozioDa(p, scelta) {
  const slug = scelta.slug, pre = (p.prefisso || slug.slice(0, 2)).toUpperCase().slice(0, 3), id = 'p1', f = pre.toLowerCase();
  const nf = (p.foto || []).length || 8;
  const fix = s => String(s || '').replace(/img\/[a-z0-9.]+-(\d)\.jpg/g, (x, d) => `img/${f}-${((Number(d) - 1) % nf) + 1}.jpg`);
  const testi = JSON.parse(fix(JSON.stringify(p.testi || {})));
  return {
    slug, nome: scelta.nome, dominio: scelta.dominio, prefisso: pre, accento: /^#[0-9a-f]{6}$/i.test(p.accento || '') ? p.accento : '#c2457a',
    sconti: p.sconti || { 2: 15, 3: 20 }, unita_plurale: (p.unita || [])[1] || 'pezzi', nav: p.nav || 'Il prodotto', prodotto_breve: p.prodotto_breve || 'Prodotto',
    emoji: p.emoji || '✨', confezione: p.confezione || '', home: p.home || {}, ordine: [id],
    prodotti: { [id]: { nome: p.prodotto_nome || scelta.nome, breve: p.prodotto_breve || '', pagina: (p.prodotto_breve || 'prodotto').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.html',
      prezzo: Number(p.prezzo_centesimi) || 2490, emoji: p.emoji || '✨', accento: p.accento || '#c2457a', unita: p.unita || ['pezzo', 'pezzi'],
      sotto: p.sotto || ['Per te', 'Uno per te, uno da regalare', 'Per tutta la famiglia'], foto: Array.from({ length: nf }, (x, i) => `img/${f}-${i + 1}.jpg`), opzioni: [] } },
    testi: { [id]: testi }
  };
}

/* ---------- 2. costruisci lo store ---------- */
async function modello() {
  const ref = await gh(`/repos/${REPO}/git/ref/heads/main`);
  const commit = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
  const albero = await gh(`/repos/${REPO}/git/trees/${commit.tree.sha}?recursive=1`);
  const file = albero.tree.filter(x => x.type === 'blob' && x.path.startsWith('_motore/'));
  const testi = {}, binari = [];
  for (const x of file) {
    const rel = x.path.slice('_motore/'.length);
    if (rel === 'negozio-esempio.json') continue;
    if (/\.(woff2?|png|jpe?g|gif|ico|webp)$/i.test(rel)) { binari.push({ rel, sha: x.sha, mode: x.mode }); continue; }
    const b = await gh(`/repos/${REPO}/git/blobs/${x.sha}`);
    testi[rel] = Buffer.from(b.content, 'base64').toString('utf8');
  }
  return { head: ref.object.sha, base: commit.tree.sha, testi, binari };
}

const logoSvg = n => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${60 + n.nome.length * 30} 72"><text x="0" y="54" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="52" fill="${n.accento}">${n.nome.replace(/[<&]/g, '')}</text></svg>`;

async function costruisci(bozzaSlug, scelta) {
  const b = await uno(bozzaSlug); if (!b || !b.dati || !b.dati.pacchetto) throw err('Bozza non trovata');
  if (!M.SLUG.test(scelta.slug || '')) throw err('Nome non valido');
  if (await uno(scelta.slug)) throw err('Esiste già uno store ' + scelta.slug);
  const n = negozioDa(b.dati.pacchetto, scelta);
  const mod = await modello();
  const file = M.genera(n, mod.testi);
  file['img/logo.svg'] = logoSvg(n);
  // un solo commit con tutta la cartella del nuovo store (i binari del motore si riusano senza ricaricarli)
  const voci = [];
  for (const [p, t] of Object.entries(file)) voci.push({ path: `${n.slug}/${p}`, mode: '100644', type: 'blob', content: t });
  for (const x of mod.binari) if (!/^img\//.test(x.rel)) voci.push({ path: `${n.slug}/${x.rel}`, mode: x.mode, type: 'blob', sha: x.sha });
  const pre = n.prefisso.toLowerCase();
  for (const [i, ft] of (b.dati.pacchetto.foto || []).entries()) {
    voci.push({ path: `${n.slug}/img/${pre}-${i + 1}.jpg`, mode: '100644', type: 'blob', sha: ft.sha });
    voci.push({ path: ft.path, mode: '100644', type: 'blob', sha: null });
  }
  const albero = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: mod.base, tree: voci } });
  const c = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message: `Nuovo store ${n.nome} (agente Brand e sito)`, tree: albero.sha, parents: [mod.head] } });
  await gh(`/repos/${REPO}/git/refs/heads/main`, { method: 'PATCH', body: { sha: c.sha } });
  await salva(n.slug, { nome: n.nome, dominio: n.dominio, stato: 'in_costruzione', dati: { negozio: n, commit: c.sha, da_bozza: bozzaSlug, da_verificare: b.dati.pacchetto.da_verificare || [] } });
  await salva(bozzaSlug, { stato: 'usata', dati: { usata_per: n.slug } });
  await C.caricaNegozi();
  // progetto Vercel
  let vercel = null;
  try { vercel = await progettoVercel(n); await salva(n.slug, { dati: { vercel } }); }
  catch (e) { await salva(n.slug, { dati: { errore_vercel: e.message } }); return { ok: true, negozio: n.slug, commit: c.sha, errore_vercel: e.message }; }
  await salva(n.slug, { stato: 'online' });
  return { ok: true, negozio: n.slug, commit: c.sha, vercel };
}

async function progettoVercel(n) {
  const repo = await gh(`/repos/${REPO}`);
  const prog = await vc('/v11/projects', { method: 'POST', body: { name: n.slug + '-store', framework: null, rootDirectory: n.slug,
    gitRepository: { type: 'github', repo: REPO } } });
  // variabili condivise (STRIPE_SECRET_KEY, GMAIL_USER, GMAIL_APP_PASSWORD…) collegate al nuovo progetto
  let collegate = [];
  try {
    const sh = await vc('/v1/env?limit=100');
    const voglio = ['STRIPE_SECRET_KEY', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'CODICE_TEST', 'META_CAPI_TOKEN'];
    const upd = {};
    const nomi = [];
    for (const e of (sh.data || [])) if (voglio.includes(e.key)) { upd[e.id] = { projectIdUpdates: { link: [prog.id] } }; nomi.push(e.key); }
    if (Object.keys(upd).length) await vc('/v1/env', { method: 'PATCH', body: { updates: upd } });
    const mancano = voglio.slice(0, 3).filter(k => !nomi.includes(k));
    collegate = (nomi.join(', ') || 'nessuna') + (mancano.length ? ' — MANCANO tra le Shared: ' + mancano.join(', ') : '');
  } catch (e) { collegate = 'errore: ' + e.message; }
  // primo deploy dal repo
  const dep = await vc('/v13/deployments', { method: 'POST', body: { name: n.slug + '-store', project: prog.id, target: 'production',
    gitSource: { type: 'github', repoId: repo.id, ref: 'main' } } }).catch(e => ({ errore: e.message }));
  return { progetto: prog.id, nome: prog.name, url: `https://${prog.name}.vercel.app`, variabili_collegate: collegate, deploy: dep.url ? 'https://' + dep.url : dep.errore };
}

/* ---------- 3. dominio (SOLO dopo il tuo ok: spende soldi) ---------- */
async function compraDominio(slug, nome, prezzoAtteso) {
  const s = await uno(slug); if (!s) throw err('Store non trovato');
  const d = await dominio(nome);
  if (!d.libero) throw err(`${nome} non è più libero`);
  if (prezzoAtteso != null && d.prezzo != null && Number(d.prezzo) > Number(prezzoAtteso)) throw err(`Il prezzo è salito a ${d.prezzo} $: riapprova`);
  await vc('/v5/domains/buy', { method: 'POST', body: { name: nome, expectedPrice: d.prezzo, renew: true } });
  const r = await collegaDominio(slug, nome);
  return { comprato: nome, prezzo: d.prezzo, ...r };
}
async function collegaDominio(slug, nome) {
  const s = await uno(slug); const pid = s && s.dati && s.dati.vercel && s.dati.vercel.progetto;
  if (!pid) throw err('Prima serve il progetto Vercel dello store');
  await vc(`/v10/projects/${pid}/domains`, { method: 'POST', body: { name: nome } });
  await vc(`/v10/projects/${pid}/domains`, { method: 'POST', body: { name: 'www.' + nome, redirect: nome } }).catch(() => {});
  await salva(slug, { dominio: nome, dati: { dominio_collegato: nome } });
  await C.caricaNegozi();
  return { collegato: nome };
}

// store già presente nel repo (es. Ricciolina fatta a mano): solo progetto Vercel + registrazione
async function metti_online(slug, nome, dominio) {
  if (!M.SLUG.test(slug || '')) throw err('slug non valido');
  const vercel = await progettoVercel({ slug });
  await salva(slug, { nome: nome || slug, dominio: dominio || null, stato: 'online', dati: { vercel } });
  await C.caricaNegozi();
  return { ok: true, vercel };
}

module.exports = { metti_online, pacchetto, costruisci, compraDominio, collegaDominio, dominio, elenco, uno, negozioDa, REPO };
