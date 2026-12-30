# ScattoCoach

App per il telefono che dà un voto alla bellezza di una foto mentre la inquadri, suggerisce come renderla più forte (luce, profondità, composizione) e corregge quelle già scattate.
Voto, consigli e correzioni nascono sul telefono: nessuna foto esce, e dopo il primo download funziona anche senza rete.

## Cosa fa

- **Voto dal vivo, da 0 a 10.** 6 è una foto media, 8 sta fra le migliori 10%, da 9 in su è eccezionale. Accanto c'è «meglio del X%» del campione. Mentre ricomponi il voto resta fermo; torna quando ti fermi.
- **Coach nel mirino.** Un consiglio alla volta, con il perché e il come: metti qualcosa in primo piano, gira attorno finché un lato resta in ombra, lascia spazio dalla parte dello sguardo. Compare solo se almeno due indizi concordano. Se non c'è nulla da correggere arriva uno spunto creativo. Orizzonte e tremolio non diventano mai consigli.
- **Taglio suggerito.** Da fermo l'app prova altre inquadrature dentro la tua: se una vale almeno 0,3 punti in più la disegna in giallo. Sulle scene già ben composte compare di rado.
- **Tocca il soggetto** per dire al coach cosa conta e mettere a fuoco lì.
- **Scheda dopo lo scatto**: tecniche per rifarla, cosa tenere, pagella, mappa di vicino, medio e lontano, luci e ombre. «Rifai la foto» torna al mirino con il promemoria e il voto da battere.
- **Migliora la foto**: ritaglio, raddrizzamento, luce, colore e profondità. Ogni modifica resta solo se alza il voto; la confronti trascinando la linea, la regoli o la spegni. «Salva copia» lavora a piena risoluzione e non tocca l'originale.
- **Secondo parere di Gemini**, facoltativo e separato: serve una chiave gratuita di Google e la foto viene inviata solo quando lo chiedi.

## Provarla sul telefono

Telefono e PC sulla stessa rete Wi-Fi, poi sul PC:

```powershell
npm.cmd install
npm.cmd run dev:mobile
```

1. Sul telefono apri in Chrome l'indirizzo `https://…:5173` scritto accanto a «Network».
2. Accetta una volta l'avviso sul certificato: è quello locale del PC.
3. Consenti la fotocamera, tocca **Scarica** (circa 70–80 MB, una volta sola) e aspetta che compaia il voto.

In **Impostazioni, Motore** trovi i tempi reali del telefono. Se i voti sembrano casuali o l'app si blocca, accendi **Modalità compatibile**: usa solo il processore, è più lenta ma sicura.

L'installazione sulla schermata Home e l'uso senza rete richiedono la versione pubblicata: il certificato locale non basta.

## Sul PC

```powershell
npm.cmd run dev
```

Senza webcam puoi valutare foto dalla galleria. In sviluppo c'è anche una fotocamera finta che trema come una mano: copia una foto in `public` (e toglila prima di pubblicare), poi apri `http://localhost:5173/?sim=/foto.jpg`. Con `|` fra due foto la scena cambia, con `&pan=0.3` si ricompone.

```powershell
npm.cmd test
npm.cmd run build
```

## Come nasce il voto

Il giudizio viene da [Charm](https://github.com/FBehrad/Charm), una rete addestrata su foto comuni votate da persone (70%), unita a una seconda valutazione addestrata sui voti di AADB (30%). Solo i difetti tecnici gravi, come mosso o luci bruciate, tolgono punti: al massimo 1,5 e sempre spiegati. L'inclinazione non conta.

Quanto la classifica dell'app somiglia a quella delle persone (Spearman: 1 = identica, 0 = casuale):

| | AADB, 1.000 foto | TAD66K, 684 foto |
|---|---|---|
| Versione precedente (regole scritte a mano) | 0,12 | 0,08 |
| **Versione attuale** | **0,76** | **0,31** |
| Voto dal vivo senza scheda grafica | 0,70 | 0,27 |

AADB è la raccolta su cui è addestrata una parte del voto, anche se con foto diverse. TAD66K non è mai stata usata per addestrare: lì il gusto cambia molto da un tema all'altro e il margine d'errore resta ampio.

Da tenere a mente:

- il voto riflette la media dei gusti di molte persone, non una verità;
- il voto previsto delle correzioni viene dallo stesso giudice che le ha scelte;
- distanze e direzione della luce sono stime ricavate da una sola immagine.

## Codice

| Cartella | Contenuto |
|---|---|
| `src/ai` | modelli in un Web Worker, download e conservazione, voto, riconoscimento della scena, difetti tecnici |
| `src/scene` | lettura della foto: soggetto, piani, luce, linee |
| `src/coach` | tecniche, spunti e scelta di cosa dire |
| `src/camera` | assetto del telefono, inquadratura, movimento |
| `src/edit` | ricetta delle correzioni, resa e ricerca automatica |
| `src/components`, `src/hooks` | interfaccia |
| `public/models` | modelli compressi con [origini e licenze](public/models/NOTICE.md) |
| `tools/ai` | preparazione dei modelli, taratura e prove (solo sviluppo, Python e Node) |

Per vedere voto e consigli su una cartella di foto direttamente dal PC (serve Python con Pillow):

```powershell
node tools/ai/read_photos.mjs python "C:\percorso\delle\foto" 20
```

## Pubblicazione

Ogni push su `main` esegue i test e pubblica il sito su GitHub Pages. Non impostare `VITE_GEMINI_API_KEY` in una versione pubblicata: finirebbe nel codice, leggibile da chiunque. Ognuno può inserire la propria chiave nelle Impostazioni.

I modelli hanno licenze libere (Apache 2.0 e MIT), ma i dati con cui sono nati vengono dalla ricerca: prima di vendere l'app vanno riverificate le condizioni d'uso.
