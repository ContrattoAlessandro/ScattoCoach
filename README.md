# ScattoCoach — Assistente Fotografico AI (PWA Mobile)

App mobile installabile (**PWA** per **iPhone/iOS**, **Android** e **Desktop**) che utilizza la fotocamera per valutare in tempo reale ciò che stai inquadrando, dare un voto (0–10), spiegare cosa non va e suggerire azioni concrete su come migliorare la foto.

## Funzionalità principali

- **Coach fotografico live (100% locale, offline, gratuito)**: mentre inquadri calcola in tempo reale esposizione, nitidezza, composizione (regola dei terzi + bordi), colori e orizzonte (giroscopio + fallback visivo), con stabilizzazione anti-sfarfallio e indicatore *"Scatta ora!"*.
- **Scheda valutazione dettagliata allo scatto**:
  - Anteprima con overlay **Griglia Regola dei Terzi + Punto Focale** e **Istogramma Luminanza**.
  - Pagella per 5 categorie tecniche.
  - Spiegazione chiara di **cosa funziona**, **perché qualcosa non va** e **cosa fare adesso**.
- **Critica estetica AI opzionale (Gemini Vision)**: inserendo una Gemini API key nelle Impostazioni (o in `.env.local`), valuta soggetto, sfondo, posa e storytelling con voto ibrido e checklist mirata per rifare lo scatto.
- **Storico & Confronto Prima/Dopo**: salva gli scatti in IndexedDB e confronta i progressi tra uno scatto e il suo retake (`+X.X punti`).

## Avvio su PC

> Su Windows PowerShell usa `npm.cmd` se l'esecuzione di script `.ps1` è disabilitata.

```powershell
npm.cmd install
npm.cmd run dev
```

Apri `http://localhost:5173` nel browser. Se il PC non ha una webcam puoi comunque caricare foto dalla galleria o usare i pulsanti **Demo** integrati.

## Prova sul Telefono (iPhone / Android via Wi-Fi)

Sia Safari (iOS) sia Chrome (Android) richiedono **HTTPS** per consentire l'accesso a fotocamera e giroscopio su IP locale:

```powershell
npm.cmd run dev:mobile
```

1. Collega telefono e PC allo stesso Wi-Fi.
2. Apri sul telefono l'indirizzo `https://<IP-DEL-PC>:5173` mostrato nel terminale.
3. Accetta una sola volta l'avviso del certificato locale autofirmato.
4. Per installarla come app sulla schermata Home:
   - **iPhone (Safari)**: Condividi → *Aggiungi alla schermata Home*.
   - **Android (Chrome)**: Menu `⋮` → *Installa app*.

## Test e Build

```powershell
npm.cmd run test
npm.cmd run build
```
