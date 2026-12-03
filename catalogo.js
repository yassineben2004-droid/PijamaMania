/* ============================================================
   CATALOGO PIJAMAMANIA — unica fonte di verità
   Lo usa il SERVER (api/create-payment-intent.js) per calcolare
   quanto paga davvero il cliente, e il SITO per mostrare i prezzi.
   Prezzi in CENTESIMI (3990 = 39,90 €).
   prezzoPrima (facoltativo) = prezzo di confronto mostrato barrato.

   Per cambiare un prezzo: modifica qui, poi `node strumenti/genera-pagine.js`
   per rigenerare le pagine prodotto. Fine.
   ============================================================ */
(function (root) {

const CATALOGO = {

  // sconto bundle sul totale del carrello, in base a QUANTI pezzi ci sono
  // (qualsiasi combinazione di prodotti). La chiave più alta vale "o più".
  sconti: { 2: 10, 3: 15 },        // 2 pezzi -10%, 3 o più -15%
  maxPezzi: 10,                      // pezzi massimi per ordine

  ordine: ['barbie', 'squalo', 'pinguino', 'mucca', 'bluey', 'bingo', 'hellokitty', 'anatra', 'stranger', 'stitch', 'sdentato'],

  prodotti: {

    barbie: {
      nascosto: true,   // 3/12/2026: in attesa della conferma di produzione del fornitore
      nome: 'Pigiama Barbie Girl Luminoso',
      breve: 'Pigiama Barbie Luminoso',
      pagina: 'pigiama-barbie-luminoso.html',
      prezzo: 4490,
      prezzoPrima: 6490,
      emoji: '💖',
      accento: '#e0287d',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3, 4, 5].map(n => 'img/barbie-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',  nome: 'S',  sub: '155-162 cm' },
          { id: 'M',  nome: 'M',  sub: '162-168 cm' },
          { id: 'L',  nome: 'L',  sub: '168-174 cm' },
          { id: 'XL', nome: 'XL', sub: '174-180 cm' }
        ], predef: 'M' }
      ]
    },

    squalo: {
      nome: 'Coperta Squalo Indossabile',
      breve: 'Coperta Squalo',
      pagina: 'coperta-squalo.html',
      prezzo: 3990,
      prezzoPrima: 5490,
      emoji: '🦈',
      accento: '#3b8fd6',
      unita: ['coperta', 'coperte'],
      foto: [1, 2, 3, 4, 5, 6].map(n => 'img/squalo-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'M',   nome: 'M',   sub: '50-60 kg' },
          { id: 'L',   nome: 'L',   sub: '60-70 kg' },
          { id: 'XL',  nome: 'XL',  sub: '70-80 kg' },
          { id: 'XXL', nome: 'XXL', sub: '80-100 kg' }
        ], predef: 'L' }
      ]
    },

    pinguino: {
      nome: 'Pigiama Pinguino',
      breve: 'Pigiama Pinguino',
      pagina: 'pigiama-pinguino.html',
      prezzo: 3990,
      emoji: '🐧',
      accento: '#1f2a36',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3].map(n => 'img/pinguino-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',  nome: 'S',  sub: '148-158 cm' },
          { id: 'M',  nome: 'M',  sub: '158-168 cm' },
          { id: 'L',  nome: 'L',  sub: '168-178 cm' },
          { id: 'XL', nome: 'XL', sub: '178-188 cm' }
        ], predef: 'M' }
      ]
    },

    mucca: {
      nome: 'Pigiama Mucca',
      breve: 'Pigiama Mucca',
      pagina: 'pigiama-mucca.html',
      prezzo: 3990,
      emoji: '🐮',
      accento: '#e07aa0',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3].map(n => 'img/mucca-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',  nome: 'S',  sub: '148-158 cm' },
          { id: 'M',  nome: 'M',  sub: '158-168 cm' },
          { id: 'L',  nome: 'L',  sub: '168-178 cm' },
          { id: 'XL', nome: 'XL', sub: '178-188 cm' }
        ], predef: 'M' }
      ]
    },

    bluey: {
      nome: 'Pigiama Bluey',
      breve: 'Pigiama Bluey',
      pagina: 'pigiama-bluey.html',
      prezzo: 4990,
      emoji: '💙',
      accento: '#4a90d9',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2].map(n => 'img/bluey-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',  nome: 'S',  sub: '147-157 cm' },
          { id: 'M',  nome: 'M',  sub: '157-165 cm' },
          { id: 'L',  nome: 'L',  sub: '166-175 cm' },
          { id: 'XL', nome: 'XL', sub: '175-188 cm' }
        ], predef: 'M' }
      ]
    },

    bingo: {
      nome: 'Pigiama Bingo',
      breve: 'Pigiama Bingo',
      pagina: 'pigiama-bingo.html',
      prezzo: 3990,
      emoji: '🧡',
      accento: '#f08a1c',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3].map(n => 'img/bingo-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',  nome: 'S',  sub: '148-158 cm' },
          { id: 'M',  nome: 'M',  sub: '158-168 cm' },
          { id: 'L',  nome: 'L',  sub: '168-178 cm' },
          { id: 'XL', nome: 'XL', sub: '178-188 cm' }
        ], predef: 'M' }
      ]
    },

    hellokitty: {
      nome: 'Pantaloni Pigiama Hello Kitty',
      breve: 'Pantaloni Hello Kitty',
      pagina: 'pantaloni-hello-kitty.html',
      prezzo: 2290,
      emoji: '🎀',
      accento: '#e8467c',
      unita: ['pantalone', 'pantaloni'],
      foto: [1, 2].map(n => 'img/hellokitty-' + n + '.jpg'),
      opzioni: [
        { id: 'colore', nome: 'Colore', valori: [
          { id: 'rosa',   nome: 'Rosa acceso' },
          { id: 'nero',   nome: 'Nero' },
          { id: 'pesca',  nome: 'Rosa pesca' },
          { id: 'bianco', nome: 'Bianco' }
        ], predef: 'rosa' },
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'M',   nome: 'M' },
          { id: 'L',   nome: 'L' },
          { id: 'XL',  nome: 'XL' },
          { id: 'XXL', nome: 'XXL' }
        ], predef: 'M' }
      ]
    },

    anatra: {
      nome: 'Pigiama Anatra',
      breve: 'Pigiama Anatra',
      pagina: 'pigiama-anatra.html',
      prezzo: 4490,
      emoji: '🦆',
      accento: '#e8a400',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3, 4, 5, 6].map(n => 'img/anatra-' + n + '.jpg'),
      opzioni: [
        { id: 'colore', nome: 'Colore', valori: [
          { id: 'bianco', nome: 'Bianco' },
          { id: 'nero',   nome: 'Nero' }
        ], predef: 'bianco' },
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',   nome: 'S',   sub: 'fino a 152 cm' },
          { id: 'M',   nome: 'M',   sub: '152-160 cm' },
          { id: 'L',   nome: 'L',   sub: '160-165 cm' },
          { id: 'XL',  nome: 'XL',  sub: '165-172 cm' },
          { id: 'XXL', nome: 'XXL', sub: '172-185 cm' }
        ], predef: 'L' },
        // ⚠️ taglie ciabatte PROVVISORIE: da confermare col fornitore
        { id: 'ciabatte', nome: 'Ciabatte anatra abbinate', valori: [
          { id: 'no',    nome: 'No grazie', sub: 'solo pigiama' },
          { id: '36-38', nome: '36-38', sub: '+5,00 €', piu: 500 },
          { id: '39-41', nome: '39-41', sub: '+5,00 €', piu: 500 },
          { id: '42-44', nome: '42-44', sub: '+5,00 €', piu: 500 }
        ], predef: 'no' }
      ]
    },

    stranger: {
      nome: 'Pigiama Stranger Things Demogorgone',
      breve: 'Pigiama Demogorgone',
      pagina: 'pigiama-stranger-things.html',
      prezzo: 4490,
      emoji: '👹',
      accento: '#c8102e',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3, 4, 5].map(n => 'img/stranger-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'KS',  nome: 'Bimbo S',  sub: '110-120 cm' },
          { id: 'KM',  nome: 'Bimbo M',  sub: '120-130 cm' },
          { id: 'KL',  nome: 'Bimbo L',  sub: '130-140 cm' },
          { id: 'KXL', nome: 'Bimbo XL', sub: '140-155 cm' },
          { id: 'S',   nome: 'Adulto S', sub: '156-170 cm' },
          { id: 'M',   nome: 'Adulto M', sub: '170-180 cm' },
          { id: 'L',   nome: 'Adulto L', sub: '180-190 cm' }
        ], predef: 'M' }
      ]
    },

    stitch: {
      nome: 'Pigiama Stitch',
      breve: 'Pigiama Stitch',
      pagina: 'pigiama-stitch.html',
      prezzo: 2990,
      emoji: '💙',
      accento: '#2f7fd8',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3, 4, 5].map(n => 'img/stitch-' + n + '.jpg'),
      opzioni: [
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',   nome: 'S',   sub: '145-155 cm' },
          { id: 'M',   nome: 'M',   sub: '155-165 cm' },
          { id: 'L',   nome: 'L',   sub: '165-175 cm' },
          { id: 'XL',  nome: 'XL',  sub: '175-185 cm' },
          { id: 'XXL', nome: 'XXL', sub: '185-195 cm' }
        ], predef: 'L' }
      ]
    },

    sdentato: {
      nome: 'Pigiama Dragon Trainer',
      breve: 'Pigiama Dragon Trainer',
      pagina: 'pigiama-dragon-trainer.html',
      prezzo: 4490,
      emoji: '🐉',
      accento: '#5c9a3c',
      unita: ['pigiama', 'pigiami'],
      foto: [1, 2, 3, 4, 5, 6].map(n => 'img/sdentato-' + n + '.jpg'),
      opzioni: [
        { id: 'colore', nome: 'Colore', valori: [
          { id: 'nero',   nome: 'Nero',   sub: 'Sdentato' },
          { id: 'bianco', nome: 'Bianco', sub: 'Furia Chiara' }
        ], predef: 'nero' },
        { id: 'taglia', nome: 'Taglia', valori: [
          { id: 'S',   nome: 'S',   sub: '145-155 cm' },
          { id: 'M',   nome: 'M',   sub: '155-165 cm' },
          { id: 'L',   nome: 'L',   sub: '165-175 cm' },
          { id: 'XL',  nome: 'XL',  sub: '175-185 cm' },
          { id: 'XXL', nome: 'XXL', sub: '185-195 cm' }
        ], predef: 'L' }
      ]
    }
  }
};

/* ---------- funzioni comuni (uguali per sito e server) ---------- */

// percentuale di sconto per N pezzi
CATALOGO.scontoPer = function (n) {
  let pct = 0;
  Object.keys(CATALOGO.sconti).map(Number).sort((a, b) => a - b)
    .forEach(k => { if (n >= k) pct = CATALOGO.sconti[k]; });
  return pct;
};

// controlla un articolo {p, colore, taglia, ...} e ne restituisce prezzo e descrizione.
// Restituisce null se qualcosa non torna (prodotto o opzione inesistente).
// prodotti in vendita (esclusi quelli con nascosto: true)
CATALOGO.visibili = CATALOGO.ordine.filter(id => !CATALOGO.prodotti[id].nascosto);

CATALOGO.valuta = function (art) {
  const prod = art && CATALOGO.prodotti[art.p];
  if (!prod || prod.nascosto) return null;   // prodotto nascosto = non ordinabile
  let prezzo = prod.prezzo;
  const parti = [];
  const scelte = {};
  for (const o of prod.opzioni) {
    const v = o.valori.find(x => x.id === String(art[o.id] == null ? o.predef : art[o.id]));
    if (!v) return null;
    scelte[o.id] = v.id;
    prezzo += v.piu || 0;
    if (o.id === 'ciabatte') { if (v.id !== 'no') parti.push('+ ciabatte ' + v.nome); }
    else if (o.id === 'taglia') parti.push('taglia ' + v.nome);
    else parti.push(v.nome.toLowerCase());
  }
  return { p: art.p, scelte, prezzo, nome: prod.nome, breve: prod.breve, dettagli: parti.join(', ') };
};

// totale di un carrello: [{p, ...opzioni}, ...]
CATALOGO.totale = function (articoli) {
  const righe = articoli.map(CATALOGO.valuta);
  if (righe.some(r => !r)) return null;
  const pieno = righe.reduce((s, r) => s + r.prezzo, 0);
  const pct = CATALOGO.scontoPer(righe.length);
  const importo = Math.round(pieno * (100 - pct) / 100);
  // prezzo di confronto (barrato): somma dei prezzoPrima, se più alti del prezzo
  const confronto = righe.reduce((t, r) => { const pr = CATALOGO.prodotti[r.p]; return t + r.prezzo + (pr.prezzoPrima > pr.prezzo ? pr.prezzoPrima - pr.prezzo : 0); }, 0);
  return { righe, pieno, pct, importo, sconto: pieno - importo, confronto };
};

if (typeof module !== 'undefined' && module.exports) module.exports = CATALOGO;
else root.CATALOGO = CATALOGO;

})(typeof window !== 'undefined' ? window : this);
