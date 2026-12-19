# KomaReader

Applicazione statica per aprire in locale file `.cbz`, `.cbr`, `.cb7`, `.cbt`, `.pdf`, `.zip`, `.rar`, `.7z`, `.tar` e cartelle di immagini, da usare su PC e smartphone.

I file vengono letti direttamente dal browser. Per i `.cbr` / `.cb7` / `.cbt` l'estrazione passa in un Web Worker con cache temporanea su disco (OPFS/IndexedDB) quando disponibile; in lettura resta in RAM solo una piccola finestra di pagine.

## Comandi

```bash
npm install
npm run dev
npm test
npm run build
```

## GitHub Pages

Con il push su `main` il workflow `.github/workflows/deploy.yml` compila e pubblica la cartella `dist/`. Nelle impostazioni del repository basta selezionare **Pages → Source → GitHub Actions**.
