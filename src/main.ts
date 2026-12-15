import { computeFileFingerprint } from './archive/formatDetector';
import { openComicFromFiles } from './archive/openComic';
import { translate } from './i18n/translations';
import { getTargetMaxImageWidth } from './memory/imageOptimizer';
import { getRecentComic, loadSettings, type UserSettings } from './storage/progressStore';
import './styles/main.css';
import { HomeView } from './ui/homeView';
import { ReaderView } from './ui/readerView';

const appRoot = document.querySelector<HTMLElement>('#app')!;
let settings: UserSettings = loadSettings();
let homeView: HomeView | null = null;
let readerView: ReaderView | null = null;

function registerServiceWorker(): void {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function showLoadingOverlay(show: boolean): void {
  let overlay = document.querySelector<HTMLElement>('#global-loading');
  if (!show) {
    overlay?.remove();
    return;
  }
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'global-loading';
    overlay.className = 'app-loading-overlay';
    overlay.innerHTML = `
      <div class="spinner"></div>
      <div>${translate(settings.language, 'loadingTitle')}</div>
      <div style="font-size:0.82rem;color:var(--muted)">${translate(settings.language, 'loadingScanning')}</div>
    `;
    document.body.appendChild(overlay);
  }
}

function mapErrorMessage(err: unknown): string {
  const code = err instanceof Error ? err.message : String(err);
  switch (code) {
    case 'NO_IMAGES':
      return translate(settings.language, 'errNoImages');
    case 'UNSUPPORTED_FORMAT':
      return translate(settings.language, 'errUnsupported');
    case 'ENCRYPTED':
      return translate(settings.language, 'errEncrypted');
    case 'OUT_OF_MEMORY':
      return translate(settings.language, 'errOutOfMemory');
    default:
      return translate(settings.language, 'errGeneric', { msg: code });
  }
}

function showHome(): void {
  readerView?.destroy();
  readerView = null;
  homeView = new HomeView({
    root: appRoot,
    settings,
    onOpenFiles: handleOpenFiles,
    onSettingsChanged: (updated) => {
      settings = updated;
    },
  });
}

async function handleOpenFiles(files: File[], explicitResumePage?: number): Promise<void> {
  showLoadingOverlay(true);
  try {
    let resumePage = explicitResumePage ?? 0;
    if (files.length === 1 && explicitResumePage === undefined) {
      const fp = await computeFileFingerprint(files[0]);
      const recent = getRecentComic(fp);
      if (recent) resumePage = recent.currentPage;
    }

    const comic = await openComicFromFiles(files, () =>
      getTargetMaxImageWidth(settings.memoryProfile, settings.ecoDownscale),
    );

    homeView = null;
    readerView?.destroy();
    readerView = new ReaderView({
      root: appRoot,
      comic,
      initialPage: resumePage,
      settings,
      onExit: showHome,
      onSettingsChanged: (updated) => {
        settings = updated;
      },
    });
  } catch (err) {
    if (!homeView) showHome();
    homeView?.showError(mapErrorMessage(err));
  } finally {
    showLoadingOverlay(false);
  }
}

registerServiceWorker();
showHome();
