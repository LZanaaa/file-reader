# KomaReader — Lettore Statico CBZ / CBR / PDF

Lettore statico client-side di fumetti e manga per **GitHub Pages**, progettato per **PC desktop** e **smartphone**, con gestione avanzata della memoria browser.

## Formati supportati
- **CBZ / ZIP**: estrazione istantanea `O(1)` tramite `@zip.js/zip.js` e `File.slice()` (nessun buffering dell'intero file).
- **CBR (RAR4 / RAR5), CB7 (7z), CBT (TAR)**: decodifica WASM in Web Worker (`libarchive.js`) con caricamento a blocchi da 4 MB e *disk-spill* progressivo su **OPFS / IndexedDB** per liberare subito la RAM.
- **PDF**: caricamento dinamico lazy di `pdfjs-dist` con `PDFDataRangeTransport` basato su `File.slice()`.
- **Cartelle / Immagini multiple**: apertura diretta da filesystem senza copie in memoria.

## Sviluppo locale
```bash
npm install
npm run dev
```

## Test e Build statica
```bash
npm test
npm run build
```
La cartella generata `dist/` è completamente statica (`base: './'`) e pronta per GitHub Pages.

## Pubblicazione su GitHub Pages
1. Crea un repository su GitHub e fai push del progetto su `main`.
2. Su GitHub vai in **Settings → Pages → Source** e seleziona **GitHub Actions**.
3. Il workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) compilerà e pubblicherà automaticamente il sito.
