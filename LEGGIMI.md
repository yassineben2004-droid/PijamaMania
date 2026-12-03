# PijamaMania — negozio multi-prodotto

Homepage-catalogo + una pagina per prodotto + carrello unico con sconto bundle,
checkout **sul tuo dominio** (Stripe Payment Element).

## Come è fatto (novembre 2026)

| File | Cosa fa |
|---|---|
| `catalogo.js` | **unica fonte di verità**: prodotti, prezzi, taglie, colori, ciabatte, sconti bundle. Lo usano sia il sito sia il server |
| `strumenti/genera-pagine.js` | testi delle pagine + genera `index.html` e le pagine prodotto |
| `tracciamento.js` | misura il sito: view_item, add_to_cart, begin_checkout, purchase… verso Vercel Analytics (senza cookie) e, se compili `GA4_ID` / `META_PIXEL_ID` in cima al file, Google Analytics 4 e Meta Pixel (con banner consenso) |
| `stile.css`, `carrello.js`, `pagina-prodotto.js` | grafica, carrello (salvato nel browser), logica pagina prodotto |
| `index.html` | catalogo (GENERATO) |
| `coperta-squalo.html`, `pigiama-anatra.html`, `pigiama-stranger-things.html`, `pigiama-stitch.html`, `pigiama-dragon-trainer.html`, `pigiama-barbie-luminoso.html` | pagine prodotto (GENERATE) |

**Per cambiare prezzi, taglie o sconti:** modifica `catalogo.js`, poi lancia
`node strumenti/genera-pagine.js` e fai push. Il server legge gli stessi prezzi, quindi non serve toccare altro.
**Per cambiare i testi:** modifica `strumenti/genera-pagine.js` e rilancialo. Non modificare a mano le pagine generate.

Sconto bundle attuale: 2 pezzi -10%, 3 o più -15%, su qualsiasi combinazione.

### Foto da caricare in `img/`
Foto generate con Higgsfield (GPT Image 2.5) dalle foto fornitore: `anatra-1…6`, `stranger-1…5`, `stitch-1…5`, `sdentato-1…6`, `barbie-1…5` (.jpg).
anche nel catalogo; la 2-5 vanno nei blocchi descrizione). Finché manca, il sito mostra un riquadro col nome del file.

---
(Sotto: note originali del sito squalo.)

## File

```
index.html                      pagina prodotto (4 taglie, sconto quantità, descrizione, FAQ)
checkout.html                   checkout personalizzato (form tuo + Payment Element)
grazie.html                     conferma ordine
api/create-payment-intent.js    funzione serverless: calcola il prezzo e parla con Stripe
package.json                    dipendenza stripe
img/                            ← metti qui le foto
```

## Immagini da mettere in `img/`

Prendile dal listing del tuo fornitore, non dalla CDN di un altro store
(se lui le sostituisce o blocca l'hotlink, la tua pagina si rompe).

| File | Cosa serve |
|---|---|
| `squalo-1.jpg` … `squalo-6.jpg` | galleria prodotto (la 1 è la principale) |
| `desc-1.jpg` | persona avvolta sul divano |
| `desc-2.gif` | si infila dentro la coda |
| `desc-3.gif` | reazione / gruppo che ride |
| `desc-4.jpg` | dettaglio tessuto o lavaggio |

I riquadri vuoti mostrano già il nome del file che si aspettano, quindi
capisci a colpo d'occhio cosa manca.

## Prima di pubblicare

1. **Chiavi Stripe** da dashboard.stripe.com → Sviluppatori → Chiavi API
2. **Dati aziendali** nel footer di `index.html`: ragione sociale, P.IVA, indirizzo, email
3. Le pagine legali: `termini.html`, `privacy.html`, `spedizioni.html`, `contatti.html`
   (i link nel footer ci sono già, i file no)

## Deploy su Vercel (gratis)

```bash
npm i -g vercel
vercel
```

Poi nelle impostazioni del progetto Vercel → **Environment Variables**:

```
STRIPE_SECRET_KEY = sk_test_xxxxx      (poi sk_live_xxxxx quando vai online)
```

⚠️ La chiave segreta (`sk_`) va SOLO lì, mai nei file HTML.
La chiave pubblicabile (`pk_`) va scritta a mano in due punti:
- `checkout.html` → `const STRIPE_PUBLIC_KEY = ...`
- `grazie.html` → stessa riga

## Testare senza soldi veri

Con le chiavi `pk_test_` / `sk_test_`:

| Esito | Numero carta |
|---|---|
| Pagamento riuscito | 4242 4242 4242 4242 |
| Richiede 3D Secure | 4000 0025 0000 3155 |
| Carta rifiutata | 4000 0000 0000 9995 |

Scadenza: una data futura qualsiasi. CVC: tre cifre qualsiasi.

## Prezzi e offerte

| Offerta | Prezzo | Margine (costo 16 €/pz + Stripe, prima della pubblicità) |
|---|---|---|
| 1 coperta | 39,90 € | 23,05 € |
| 2 coperte | 69,90 € | 36,60 € |
| 3 coperte | 94,90 € | 45,23 € |

Ogni coperta dell'offerta ha la sua taglia (Bimbo 2-5, Bambino 6-10, Ragazzo 11-15, Adulto 16+).

Per cambiare i prezzi servono **due** punti, da tenere allineati:
- `api/create-payment-intent.js` → `OFFERTE` e `PREZZO_SINGOLO`, in centesimi ← **quello che il cliente paga davvero**
- `index.html` → `OFFERTE` e `PREZZO` nello script (solo quello che si vede a schermo)

Consegna: mai banner, countdown o frasi "ordina entro … per riceverlo prima di Natale". I tempi stanno solo nella FAQ
"Quanto ci vorrà per il mio pacco?" (oltre alle pagine legali).

Statistiche: su Vercel → progetto → **Analytics** → Enable. Le visite a `grazie.html` sono gli acquisti.

## Tre cose da sistemare prima di andare live

1. **Prezzo barrato.** In Italia il prezzo sbarrato deve essere il prezzo più basso
   realmente applicato nei 30 giorni precedenti (direttiva Omnibus). I valori `prima:`
   in `index.html` (69,90 €) sono segnaposto: mettici cifre che puoi dimostrare.

2. **Recensioni.** La sezione "Cosa ne pensano i clienti" è SEGNAPOSTO con 4 stelle e 100 clienti fittizi.
   Non puoi pubblicare queste fake review: è una pratica commerciale scorretta e sanzionata.
   **Opzioni:** (a) togliamo la sezione per ora e la rimettiamo quando hai clienti veri;
   (b) la riscriviamo con una sola frase tipo "Attendi le prime recensioni dei clienti veri"
   senza numeri inventati. Dimmi quale preferisci.

3. **Tempi di consegna.** Le FAQ dicono "5-9 giorni lavorativi" per la consegna.
   Tu mi hai detto "7-12 giorni lavorativi": cambia il numero nella FAQ perché corrisponda
   a quello che fa davvero il fornitore, altrimenti arrivano chargeback e Stripe blocca i fondi.

## Ricevere ed evadere gli ordini (automatico)

A ogni pagamento riuscito Stripe chiama `api/stripe-webhook.js`, che manda:
1. la conferma al cliente (se la pagina "grazie" non l'ha già fatto),
2. una copia a te con il CSV dell'ordine allegato,
3. l'ordine al fornitore (in inglese, con il CSV allegato, tu in copia).
Gli ordini di prova (codice test) non vanno mai al fornitore. I pagamenti degli altri negozi sullo stesso account Stripe vengono ignorati.

**Configurazione (una volta sola):**
1. Stripe → Sviluppatori → Webhook → Aggiungi endpoint
   - URL: `https://pijamamania.it/api/stripe-webhook`
   - Evento: `payment_intent.succeeded`
   - copia il "Segreto di firma" (`whsec_...`)
2. Vercel → progetto → Settings → Environment Variables:
   - `STRIPE_WEBHOOK_SECRET` = `whsec_...`
   - `FORNITORE_EMAIL` = email del fornitore
   - `ORDINI_CHIAVE` = una parola segreta lunga (min 12 caratteri)
3. Vercel → Deployments → Redeploy (le variabili valgono dal deploy successivo).

**Export CSV quando vuoi** (dati clienti, non condividere il link):
`https://pijamamania.it/api/ordini-csv?chiave=ORDINI_CHIAVE` → ultimi 7 giorni
aggiungi `&giorni=30` per più giorni, `&solo_nuovi=1` per gli ordini non ancora mandati al fornitore.
