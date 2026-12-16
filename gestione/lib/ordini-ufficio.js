// ORDINI DELL'UFFICIO — cosa può far partire Yasso (o la chat) dai bottoni degli agenti.
// Solo azioni GRATIS: lanciano un workflow del bot su GitHub (Actions) o aprono Claude.
// Crediti, ads e acquisti NON stanno qui: passano sempre dalle approvazioni.
//
// Serve su Vercel la variabile GITHUB_AZIONI: token "fine-grained" di GitHub solo sul repo auto-edit-post,
// permessi Actions: Read and write + Contents: Read and write.

const REPO = 'yassineben2004-droid/auto-edit-post';
const GH = 'https://api.github.com';
const pulito = (v, re, max = 80) => { const s = String(v ?? '').trim(); return s && s.length <= max && re.test(s) ? s : null; };

// tipo: 'bot' = workflow sul repo, 'claude' = si apre Claude col contesto pronto
const ORDINI = {
  ricarica: { titolo: 'Ricarica la coda', per: ['store'], tipo: 'bot',
    spiega: 'Mette in coda tutti i reel già montati che non ci sono ancora, con l\'audio.',
    comando: (p) => ({ workflow: 'pubblica.yml', inputs: { comando: `aggiungi ${p.pagina} clip_montate/${p.pagina} --ricarica` } }) },
  analizza_reel: { titolo: 'Analizza un reel', per: ['store', 'ricerca', 'studio'], tipo: 'bot', campi: [{ id: 'link', etichetta: 'Link del reel o TikTok', esempio: 'https://www.instagram.com/reel/…' }],
    spiega: 'Il bot scarica il reel e scrive l\'analisi (hook, testo, audio) in analisi/.',
    comando: (p) => { const l = pulito(p.link, /^https:\/\/(www\.)?(instagram\.com|tiktok\.com|vm\.tiktok\.com|youtube\.com|youtu\.be)\/\S+$/i, 300); return l && { workflow: 'analizza-reel.yml', inputs: { link: l } }; } },
  pausa: { titolo: 'Metti in pausa un prodotto', per: ['store'], tipo: 'pausa', campi: [{ id: 'prefisso', etichetta: 'Inizio del nome dei reel (es. sq, pr)', esempio: 'sq' }],
    spiega: 'I reel che iniziano così non escono più (si riattivano dalla pagina.yaml).' },
  profilo: { titolo: 'Analizza un profilo', per: ['ricerca', 'store'], tipo: 'bot', campi: [{ id: 'profilo', etichetta: 'Username Instagram, oppure tiktok:nome', esempio: 'tiktok:sharkblankieshop' }],
    spiega: 'Classifica i video del profilo rispetto alla sua media: si vede nel registro dal vivo.',
    comando: (p) => { const u = pulito(String(p.profilo || '').replace(/^@/, ''), /^(tiktok:)?@?[A-Za-z0-9._]{2,40}$/); return u && { workflow: 'pubblica.yml', inputs: { comando: `scout --profilo ${u}` } }; } },
  giro_ricerca: { titolo: 'Nuovo giro di ricerca', per: ['ricerca'], tipo: 'bot', spiega: 'Rilancia subito l\'agente Ad Library.',
    comando: () => ({ workflow: 'pubblica.yml', inputs: { comando: 'ricerca' } }) },
  giro_radar: { titolo: 'Giro del radar adesso', per: ['ricerca'], tipo: 'bot', spiega: 'La squadra radar scorre subito hashtag e profili TikTok.',
    comando: () => ({ workflow: 'pubblica.yml', inputs: { comando: 'radar' } }) },
  giro_scout: { titolo: 'Nuovo giro dello scout', per: ['ricerca'], tipo: 'bot', spiega: 'Rilegge subito i competitor di tutti gli store.',
    comando: () => ({ workflow: 'pubblica.yml', inputs: { comando: 'scout' } }) },
  rivaluta: { titolo: 'Rivaluta adesso', per: ['validazione', 'direzione'], tipo: 'bot', spiega: 'Statistiche fresche e nuovi verdetti kill/store/scala.',
    comando: () => ({ workflow: 'pubblica.yml', inputs: { comando: 'validazione' } }) },
  varianti: { titolo: 'Fai varianti nuove', per: ['store', 'studio'], tipo: 'claude', spiega: 'Claude scrive le ricette dai reel migliori e le monta (0 crediti).' },
  reel_codice: { titolo: 'Reel in codice', per: ['studio', 'store'], tipo: 'claude', spiega: 'Mascotte o motore v2, 0 crediti.' },
  higgsfield: { titolo: 'Genera con Higgsfield', per: ['studio'], tipo: 'claude', spiega: 'Claude prepara immagini e costo: parte solo col tuo ok.' },
  scheda: { titolo: 'Scheda prodotto', per: ['ricerca'], tipo: 'claude', spiega: 'Scheda Mani + TTPAnt e piano 2-2-2 da un link.' },
  crea_store: { titolo: 'Crea lo store per un prodotto', per: ['brand'], tipo: 'brand',
    campi: [{ id: 'prodotto', etichetta: 'Prodotto', esempio: 'cuffia asciugacapelli' }, { id: 'link', etichetta: 'Link reel', esempio: 'https://www.instagram.com/reel/…' },
      { id: 'competitor', etichetta: 'Link competitor', esempio: 'https://…' }, { id: 'prezzo', etichetta: 'Prezzo €', esempio: '24,90' }],
    spiega: 'Apre il modulo del piano Brand già compilato: aggiungi le foto del fornitore e parte la scheda (poi scegli il nome e lo store va online).' },
  priorita: { titolo: 'Priorità di oggi', per: ['direzione'], tipo: 'claude', spiega: 'Claude legge tutto l\'ufficio e ti dice cosa fare prima.' },
};

function perPiano(p) {
  const chiave = p.tipo === 'store' ? 'store' : p.id;
  return Object.entries(ORDINI).filter(([, o]) => o.per.includes(chiave)).map(([id, o]) => ({ id, titolo: o.titolo, tipo: o.tipo, spiega: o.spiega, campi: o.campi || [] }));
}

async function gh(percorso, opz = {}) {
  const t = process.env.GITHUB_AZIONI || process.env.UFFICIO_ORDINI;
  if (!t) throw Object.assign(new Error('Manca GITHUB_AZIONI su Vercel (token GitHub per far partire il bot)'), { codice: 503, manca: 'GITHUB_AZIONI' });
  const r = await fetch(GH + percorso, { ...opz, headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'centrale-ufficio', ...(opz.headers || {}) } });
  if (!r.ok && r.status !== 204) throw Object.assign(new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`), { codice: 502 });
  return r.status === 204 ? {} : r.json();
}

// pausa: aggiunge il prefisso a `sospesi` di pagine/<pagina>/pagina.yaml con un commit
async function pausa(pagina, prefisso) {
  const pref = pulito(prefisso, /^[a-z]{1,12}$/i, 12), pag = pulito(pagina, /^[a-z0-9_-]{2,40}$/);
  if (!pref || !pag) throw Object.assign(new Error('Prefisso non valido (solo lettere, es. sq)'), { codice: 400 });
  const percorso = `pagine/${pag}/pagina.yaml`;
  const f = await gh(`/repos/${REPO}/contents/${percorso}`);
  let testo = Buffer.from(f.content, 'base64').toString('utf8');
  const m = testo.match(/^sospesi:\s*\[([^\]]*)\]/m);
  const gia = m ? m[1].split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
  if (gia.includes(pref.toLowerCase())) return { gia: true };
  const riga = 'sospesi: [' + [...gia, pref.toLowerCase()].map(x => `"${x}"`).join(', ') + ']';
  testo = m ? testo.replace(m[0], riga) : testo.replace(/\n*$/, `\n\n${riga}   # messo in pausa dall'Ufficio\n`);
  await gh(`/repos/${REPO}/contents/${percorso}`, { method: 'PUT', body: JSON.stringify({ message: `Ufficio: pausa ai reel "${pref}" su ${pag}`, content: Buffer.from(testo).toString('base64'), sha: f.sha }) });
  return { ok: true };
}

async function esegui(id, p, piano) {
  const o = ORDINI[id];
  if (!o || o.tipo === 'claude' || o.tipo === 'brand') throw Object.assign(new Error('Ordine non eseguibile dal bot'), { codice: 400 });
  const chiave = piano.tipo === 'store' ? 'store' : piano.id;
  if (!o.per.includes(chiave)) throw Object.assign(new Error('Ordine non previsto per questo piano'), { codice: 400 });
  const par = { ...p, pagina: piano.tipo === 'store' ? piano.id : p.pagina };
  if (o.tipo === 'pausa') return { ...(await pausa(par.pagina, par.prefisso)), descrizione: `Pausa ai reel "${par.prefisso}" su ${piano.nome}` };
  const c = o.comando(par);
  if (!c) throw Object.assign(new Error('Dati dell\'ordine non validi'), { codice: 400 });
  await gh(`/repos/${REPO}/actions/workflows/${c.workflow}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: c.inputs }) });
  return { ok: true, descrizione: `${o.titolo}: ${Object.values(c.inputs).join(' ')}` };
}

module.exports = { ORDINI, perPiano, esegui, REPO };
