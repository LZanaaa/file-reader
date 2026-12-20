import type { ComicBook, ExtractionProgress, FitMode, MemoryProfile, ReadingDirection, ReadingMode } from '../archive/types';
import { translate, type TranslationKey } from '../i18n/translations';
import {
  createThumbnailBlob,
  getMaxCacheEntries,
  getPreloadRadius,
  getTargetMaxImageWidth,
  processPageBlob,
} from '../memory/imageOptimizer';
import { PageLRUCache, type CachedPage } from '../memory/pageCache';
import { spillStore } from '../memory/spillStore';
import {
  saveSettings,
  upsertRecentComic,
  type AppLanguage,
  type AppTheme,
  type UserSettings,
} from '../storage/progressStore';
import { applyTheme } from '../theme';
import { icons } from './icons';
import { VirtualWebtoonController } from './virtualWebtoon';

export interface ReaderViewOptions {
  root: HTMLElement;
  comic: ComicBook;
  initialPage: number;
  settings: UserSettings;
  onExit: () => void;
  onSettingsChanged: (settings: UserSettings) => void;
}

export class ReaderView {
  private root: HTMLElement;
  private comic: ComicBook;
  private settings: UserSettings;
  private currentPage: number;
  private onExit: () => void;
  private onSettingsChanged: (settings: UserSettings) => void;

  private pageCache: PageLRUCache;
  private thumbCache: PageLRUCache;
  private webtoon: VirtualWebtoonController | null = null;
  private unsubProgress: (() => void) | null = null;

  private hudVisible = true;
  private settingsOpen = false;
  private thumbsOpen = false;
  private shortcutsOpen = false;
  private destroyed = false;
  private renderToken = 0;

  // Zoom & pan state
  private scale = 1;
  private panX = 0;
  private panY = 0;
  private visibleSpreadCount = 1;

  // DOM elements
  private stageEl!: HTMLElement;
  private panLayerEl!: HTMLElement;
  private pagesWrapEl!: HTMLElement;
  private webtoonEl!: HTMLElement;
  private loadingOverlayEl!: HTMLElement;
  private topBarEl!: HTMLElement;
  private bottomBarEl!: HTMLElement;
  private sliderEl!: HTMLInputElement;
  private pageCounterEl!: HTMLButtonElement;
  private progressPillEl!: HTMLElement;
  private modeBtnEl!: HTMLButtonElement;
  private dirBtnEl!: HTMLButtonElement;
  private zoomResetBtnEl!: HTMLButtonElement;
  private settingsDrawerEl!: HTMLElement;
  private thumbsDrawerEl!: HTMLElement;
  private shortcutsModalEl!: HTMLElement;
  private cacheDiagEl!: HTMLElement;
  private thumbObserver: IntersectionObserver | null = null;

  constructor(opts: ReaderViewOptions) {
    this.root = opts.root;
    this.comic = opts.comic;
    this.settings = { ...opts.settings };
    this.currentPage = Math.max(0, Math.min(opts.comic.pages.length - 1, opts.initialPage));
    this.onExit = opts.onExit;
    this.onSettingsChanged = opts.onSettingsChanged;

    // Auto-detect manga RTL from ComicInfo.xml when opening a new comic if not previously set
    if (opts.comic.metadata.manga) {
      this.settings.direction = 'rtl';
    }

    this.pageCache = new PageLRUCache(getMaxCacheEntries(this.settings.memoryProfile));
    this.thumbCache = new PageLRUCache(24);

    this.mountDom();
    this.bindEvents();
    this.subscribeExtractionProgress();
    this.applySettingsUI();
    this.saveProgress();
    this.renderCurrentMode();
  }

  private t(key: TranslationKey, params?: Record<string, string | number>): string {
    return translate(this.settings.language, key, params);
  }

  private mountDom(): void {
    this.root.innerHTML = `
      <div class="reader-shell" data-hud="true">
        <header class="reader-topbar">
          <div class="topbar-left">
            <button class="icon-btn" id="btn-back" title="${this.t('backHome')}">${icons.back}<span class="btn-label-desktop">${this.t('backHome')}</span></button>
            <div class="comic-title-wrap">
              <h1 class="comic-title" title="${this.escapeHtml(this.comic.title)}">${this.escapeHtml(this.comic.title)}</h1>
              <span class="extraction-pill" id="extraction-pill"></span>
            </div>
          </div>
          <div class="topbar-right">
            <button class="chip-btn" id="btn-mode"></button>
            <button class="chip-btn" id="btn-dir"></button>
            <button class="chip-btn hidden" id="btn-zoom-reset">${this.t('zoomReset')}</button>
            <button class="icon-btn desktop-only" id="btn-shortcuts" title="${this.t('shortcutsTitle')}">${icons.help}</button>
            <button class="icon-btn" id="btn-fullscreen" title="${this.t('fullscreen')}">${icons.fullscreen}</button>
            <button class="icon-btn" id="btn-settings" title="${this.t('settingsTitle')}">${icons.settings}</button>
          </div>
        </header>

        <main class="reader-stage" id="reader-stage">
          <div class="stage-pan-layer" id="stage-pan-layer">
            <div class="pages-wrap" id="pages-wrap"></div>
          </div>
          <div class="webtoon-container hidden" id="webtoon-container"></div>
          <div class="stage-loading hidden" id="stage-loading">
            <div class="spinner"></div>
          </div>
          <button class="nav-arrow nav-arrow-left desktop-only" id="btn-nav-left" aria-label="${this.t('prevLabel')}">${icons.back}</button>
          <button class="nav-arrow nav-arrow-right desktop-only" id="btn-nav-right" aria-label="${this.t('nextLabel')}">${icons.next}</button>
        </main>

        <footer class="reader-bottombar">
          <button class="icon-btn" id="btn-thumbs" title="${this.t('thumbnailsTitle')}">${icons.grid}</button>
          <input type="range" class="page-slider" id="page-slider" min="1" max="${this.comic.pages.length}" value="${this.currentPage + 1}" />
          <button class="page-counter-btn" id="btn-page-counter">${this.currentPage + 1} / ${this.comic.pages.length}</button>
        </footer>

        <aside class="drawer drawer-right hidden" id="settings-drawer" aria-label="${this.t('settingsTitle')}"></aside>
        <aside class="drawer drawer-left hidden" id="thumbs-drawer" aria-label="${this.t('thumbnailsTitle')}"></aside>
        <div class="modal-backdrop hidden" id="shortcuts-modal"></div>
      </div>
    `;

    this.stageEl = this.root.querySelector('#reader-stage')!;
    this.panLayerEl = this.root.querySelector('#stage-pan-layer')!;
    this.pagesWrapEl = this.root.querySelector('#pages-wrap')!;
    this.webtoonEl = this.root.querySelector('#webtoon-container')!;
    this.loadingOverlayEl = this.root.querySelector('#stage-loading')!;
    this.topBarEl = this.root.querySelector('.reader-topbar')!;
    this.bottomBarEl = this.root.querySelector('.reader-bottombar')!;
    this.sliderEl = this.root.querySelector('#page-slider')!;
    this.pageCounterEl = this.root.querySelector('#btn-page-counter')!;
    this.progressPillEl = this.root.querySelector('#extraction-pill')!;
    this.modeBtnEl = this.root.querySelector('#btn-mode')!;
    this.dirBtnEl = this.root.querySelector('#btn-dir')!;
    this.zoomResetBtnEl = this.root.querySelector('#btn-zoom-reset')!;
    this.settingsDrawerEl = this.root.querySelector('#settings-drawer')!;
    this.thumbsDrawerEl = this.root.querySelector('#thumbs-drawer')!;
    this.shortcutsModalEl = this.root.querySelector('#shortcuts-modal')!;

    this.renderSettingsDrawer();
    this.renderShortcutsModal();
  }

  private renderSettingsDrawer(): void {
    const s = this.settings;
    this.settingsDrawerEl.innerHTML = `
      <div class="drawer-header">
        <h2>${this.t('settingsTitle')}</h2>
        <button class="icon-btn" id="close-settings">${icons.close}</button>
      </div>
      <div class="drawer-body">
        <div class="setting-group">
          <label><span class="idx">01</span> ${this.t('settingMode')}</label>
          <div class="segmented" data-setting="readingMode">
            <button data-val="single" class="${s.readingMode === 'single' ? 'active' : ''}">${this.t('modeSingle')}</button>
            <button data-val="double" class="${s.readingMode === 'double' ? 'active' : ''}">${this.t('modeDouble')}</button>
            <button data-val="webtoon" class="${s.readingMode === 'webtoon' ? 'active' : ''}">${this.t('modeWebtoon')}</button>
          </div>
        </div>

        <div class="setting-group">
          <label><span class="idx">02</span> ${this.t('settingDirection')}</label>
          <div class="segmented" data-setting="direction">
            <button data-val="ltr" class="${s.direction === 'ltr' ? 'active' : ''}">${this.t('directionLtr')}</button>
            <button data-val="rtl" class="${s.direction === 'rtl' ? 'active' : ''}">${this.t('directionRtl')}</button>
          </div>
        </div>

        <div class="setting-group">
          <label><span class="idx">03</span> ${this.t('settingFit')}</label>
          <select id="select-fit" class="select-input">
            <option value="contain" ${s.fitMode === 'contain' ? 'selected' : ''}>${this.t('fitContain')}</option>
            <option value="width" ${s.fitMode === 'width' ? 'selected' : ''}>${this.t('fitWidth')}</option>
            <option value="height" ${s.fitMode === 'height' ? 'selected' : ''}>${this.t('fitHeight')}</option>
            <option value="original" ${s.fitMode === 'original' ? 'selected' : ''}>${this.t('fitOriginal')}</option>
          </select>
        </div>

        <label class="toggle-row">
          <span>${this.t('settingCoverOffset')}</span>
          <input type="checkbox" id="chk-cover-offset" ${s.doublePageCoverOffset ? 'checked' : ''} />
        </label>

        <hr class="drawer-divider" />

        <div class="setting-group">
          <label><span class="idx">04</span> ${this.t('settingMemoryProfile')}</label>
          <select id="select-memory" class="select-input">
            <option value="eco" ${s.memoryProfile === 'eco' ? 'selected' : ''}>${this.t('memEco')}</option>
            <option value="balanced" ${s.memoryProfile === 'balanced' ? 'selected' : ''}>${this.t('memBalanced')}</option>
            <option value="high" ${s.memoryProfile === 'high' ? 'selected' : ''}>${this.t('memHigh')}</option>
          </select>
        </div>

        <label class="toggle-row">
          <span>${this.t('settingEcoDownscale')}</span>
          <input type="checkbox" id="chk-eco-downscale" ${s.ecoDownscale ? 'checked' : ''} />
        </label>

        <div class="diag-box">
          <div class="diag-title">${this.t('cacheDiagnostics')}</div>
          <div class="diag-line" id="cache-diag-line"></div>
          <button class="secondary-btn small-btn" id="btn-clear-cache">${icons.trash} ${this.t('clearCacheBtn')}</button>
        </div>

        <hr class="drawer-divider" />

        <div class="setting-group">
          <label><span class="idx">05</span> ${this.t('settingTheme')}</label>
          <div class="segmented" data-setting="theme">
            <button data-val="dark" class="${s.theme === 'dark' ? 'active' : ''}">${this.t('themeDark')}</button>
            <button data-val="light" class="${s.theme === 'light' ? 'active' : ''}">${this.t('themeLight')}</button>
          </div>
        </div>

        <div class="setting-group">
          <label><span class="idx">06</span> ${this.t('settingLanguage')}</label>
          <div class="segmented" data-setting="language">
            <button data-val="it" class="${s.language === 'it' ? 'active' : ''}">Italiano</button>
            <button data-val="en" class="${s.language === 'en' ? 'active' : ''}">English</button>
          </div>
        </div>
      </div>
    `;

    this.cacheDiagEl = this.settingsDrawerEl.querySelector('#cache-diag-line')!;
    this.updateMemoryDiagnostics();

    this.settingsDrawerEl.querySelector('#close-settings')?.addEventListener('click', () => {
      this.toggleSettings(false);
    });

    this.settingsDrawerEl.querySelectorAll('.segmented button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.parentElement?.getAttribute('data-setting');
        const val = btn.getAttribute('data-val');
        if (!group || !val) return;
        if (group === 'readingMode') {
          this.setReadingMode(val as ReadingMode);
        } else if (group === 'direction') {
          this.setDirection(val as ReadingDirection);
        } else if (group === 'theme') {
          this.setTheme(val as AppTheme);
        } else if (group === 'language') {
          this.setLanguage(val as AppLanguage);
        }
      });
    });

    const fitSel = this.settingsDrawerEl.querySelector('#select-fit') as HTMLSelectElement;
    fitSel.addEventListener('change', () => {
      this.settings.fitMode = fitSel.value as FitMode;
      this.persistSettings();
      this.applyFitClass();
    });

    const memSel = this.settingsDrawerEl.querySelector('#select-memory') as HTMLSelectElement;
    memSel.addEventListener('change', () => {
      this.settings.memoryProfile = memSel.value as MemoryProfile;
      this.pageCache.setMaxEntries(getMaxCacheEntries(this.settings.memoryProfile));
      this.webtoon?.setOverscan(getPreloadRadius(this.settings.memoryProfile) + 1);
      this.persistSettings();
      this.updateMemoryDiagnostics();
    });

    const coverChk = this.settingsDrawerEl.querySelector('#chk-cover-offset') as HTMLInputElement;
    coverChk.addEventListener('change', () => {
      this.settings.doublePageCoverOffset = coverChk.checked;
      this.persistSettings();
      if (this.settings.readingMode === 'double') this.renderCurrentMode();
    });

    const downscaleChk = this.settingsDrawerEl.querySelector('#chk-eco-downscale') as HTMLInputElement;
    downscaleChk.addEventListener('change', () => {
      this.settings.ecoDownscale = downscaleChk.checked;
      this.pageCache.clear();
      this.persistSettings();
      this.renderCurrentMode();
    });

    this.settingsDrawerEl.querySelector('#btn-clear-cache')?.addEventListener('click', async () => {
      this.pageCache.clear();
      this.thumbCache.clear();
      await spillStore.clearAll();
      this.updateMemoryDiagnostics();
      alert(this.t('cacheCleared'));
    });
  }

  private renderShortcutsModal(): void {
    this.shortcutsModalEl.innerHTML = `
      <div class="modal-card">
        <div class="drawer-header">
          <h2>${this.t('shortcutsTitle')}</h2>
          <button class="icon-btn" id="close-shortcuts">${icons.close}</button>
        </div>
        <ul class="shortcuts-list">
          <li><kbd>←</kbd> / <kbd>→</kbd> <span>${this.t('shortcutNav')}</span></li>
          <li><kbd>Space</kbd> / <kbd>Shift+Space</kbd> <span>${this.t('shortcutSpace')}</span></li>
          <li><kbd>M</kbd> <span>${this.t('shortcutMode')}</span></li>
          <li><kbd>D</kbd> <span>${this.t('shortcutDir')}</span></li>
          <li><kbd>F</kbd> <span>${this.t('shortcutFullscreen')}</span></li>
          <li><kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> <span>${this.t('shortcutZoom')}</span></li>
          <li><kbd>G</kbd> <span>${this.t('shortcutGoto')}</span></li>
        </ul>
      </div>
    `;

    this.shortcutsModalEl.addEventListener('click', (e) => {
      if (e.target === this.shortcutsModalEl) this.toggleShortcuts(false);
    });
    this.shortcutsModalEl.querySelector('#close-shortcuts')?.addEventListener('click', () => {
      this.toggleShortcuts(false);
    });
  }

  private bindEvents(): void {
    this.root.querySelector('#btn-back')?.addEventListener('click', () => this.onExit());
    this.modeBtnEl.addEventListener('click', () => this.cycleReadingMode());
    this.dirBtnEl.addEventListener('click', () => {
      this.setDirection(this.settings.direction === 'ltr' ? 'rtl' : 'ltr');
    });
    this.zoomResetBtnEl.addEventListener('click', () => this.resetZoom());
    this.root.querySelector('#btn-settings')?.addEventListener('click', () => this.toggleSettings());
    this.root.querySelector('#btn-thumbs')?.addEventListener('click', () => this.toggleThumbs());
    this.root.querySelector('#btn-shortcuts')?.addEventListener('click', () => this.toggleShortcuts());
    this.root.querySelector('#btn-fullscreen')?.addEventListener('click', () => this.toggleFullscreen());

    this.root.querySelector('#btn-nav-left')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.stepDirection('left');
    });
    this.root.querySelector('#btn-nav-right')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.stepDirection('right');
    });

    this.sliderEl.addEventListener('input', () => {
      const total = this.comic.pages.length;
      const raw = Number(this.sliderEl.value);
      const target = this.settings.direction === 'rtl' && this.settings.readingMode !== 'webtoon'
        ? total - raw
        : raw - 1;
      this.goToPage(target);
    });

    this.pageCounterEl.addEventListener('click', () => this.promptGoToPage());

    window.addEventListener('keydown', this.handleKeyDown);
    this.bindStageGestures();
  }

  private bindStageGestures(): void {
    // Desktop wheel zoom (Ctrl/Meta + wheel) & mouse pan
    this.stageEl.addEventListener(
      'wheel',
      (e) => {
        if (this.settings.readingMode === 'webtoon') return;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 1.15 : 0.87;
          this.setZoom(this.scale * delta);
        }
      },
      { passive: false },
    );

    let mouseDragging = false;
    let mouseMoved = false;
    let startX = 0;
    let startY = 0;
    let basePanX = 0;
    let basePanY = 0;

    this.stageEl.addEventListener('mousedown', (e) => {
      if (this.settings.readingMode === 'webtoon' || e.button !== 0) return;
      if ((e.target as HTMLElement).closest('button')) return;
      mouseDragging = true;
      mouseMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      basePanX = this.panX;
      basePanY = this.panY;
    });

    window.addEventListener('mousemove', this.handleMouseMove = (e) => {
      if (!mouseDragging || this.scale <= 1.02) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        mouseMoved = true;
        this.panX = basePanX + dx;
        this.panY = basePanY + dy;
        this.applyZoomTransform();
      }
    });

    window.addEventListener('mouseup', this.handleMouseUp = () => {
      mouseDragging = false;
    });

    this.stageEl.addEventListener('dblclick', (e) => {
      if (this.settings.readingMode === 'webtoon') return;
      if ((e.target as HTMLElement).closest('button')) return;
      if (this.scale > 1.05) {
        this.resetZoom();
      } else {
        this.setZoom(2.0);
      }
    });

    // Touch gestures: tap zones, swipe turn, pinch-to-zoom, 1-finger pan, double-tap
    let touchMode: 'none' | 'pan' | 'pinch' | 'swipe' = 'none';
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let lastTapTime = 0;
    let tapTimer: number | null = null;

    const getTouchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    this.stageEl.addEventListener(
      'touchstart',
      (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (this.settings.readingMode === 'webtoon') return;

        if (e.touches.length === 2) {
          touchMode = 'pinch';
          pinchStartDist = getTouchDist(e.touches[0], e.touches[1]);
          pinchStartScale = this.scale;
          if (tapTimer) {
            clearTimeout(tapTimer);
            tapTimer = null;
          }
          return;
        }

        if (e.touches.length === 1) {
          const t = e.touches[0];
          touchStartX = t.clientX;
          touchStartY = t.clientY;
          touchStartTime = Date.now();
          basePanX = this.panX;
          basePanY = this.panY;
          touchMode = this.scale > 1.02 ? 'pan' : 'swipe';
        }
      },
      { passive: true },
    );

    this.stageEl.addEventListener(
      'touchmove',
      (e) => {
        if (this.settings.readingMode === 'webtoon') return;

        if (touchMode === 'pinch' && e.touches.length === 2) {
          e.preventDefault();
          const dist = getTouchDist(e.touches[0], e.touches[1]);
          if (pinchStartDist > 0) {
            this.setZoom(pinchStartScale * (dist / pinchStartDist));
          }
          return;
        }

        if (touchMode === 'pan' && e.touches.length === 1) {
          e.preventDefault();
          const t = e.touches[0];
          this.panX = basePanX + (t.clientX - touchStartX);
          this.panY = basePanY + (t.clientY - touchStartY);
          this.applyZoomTransform();
        }
      },
      { passive: false },
    );

    this.stageEl.addEventListener('touchend', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;

      if (this.settings.readingMode === 'webtoon') {
        if (e.changedTouches.length === 1 && e.touches.length === 0) {
          const t = e.changedTouches[0];
          const moved = Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY);
          if (moved < 10 && Date.now() - touchStartTime < 260) {
            this.toggleHud();
          }
        }
        return;
      }

      if (touchMode === 'pinch') {
        if (e.touches.length === 0) touchMode = 'none';
        return;
      }

      if (e.changedTouches.length === 1 && e.touches.length === 0) {
        const t = e.changedTouches[0];
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        const elapsed = Date.now() - touchStartTime;

        if (touchMode === 'swipe' && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4 && elapsed < 500) {
          if (dx < 0) this.stepDirection('right');
          else this.stepDirection('left');
          touchMode = 'none';
          return;
        }

        // Single / double tap detection
        if (Math.hypot(dx, dy) < 12 && elapsed < 280) {
          const now = Date.now();
          if (now - lastTapTime < 280) {
            lastTapTime = 0;
            if (tapTimer) {
              clearTimeout(tapTimer);
              tapTimer = null;
            }
            if (this.scale > 1.05) this.resetZoom();
            else this.setZoom(2.2);
          } else {
            lastTapTime = now;
            const tapX = t.clientX;
            tapTimer = window.setTimeout(() => {
              tapTimer = null;
              this.handleTapZone(tapX);
            }, 220);
          }
        }
      }
      touchMode = 'none';
    });

    // Desktop click tap-zone (when not dragging)
    this.stageEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (mouseMoved) {
        mouseMoved = false;
        return;
      }
      // Touch taps are handled in touchend
      if ('ontouchstart' in window && navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches) {
        return;
      }
      if (this.settings.readingMode === 'webtoon') {
        this.toggleHud();
        return;
      }
      this.handleTapZone(e.clientX);
    });
  }

  private handleMouseMove: ((e: MouseEvent) => void) | null = null;
  private handleMouseUp: (() => void) | null = null;

  private handleTapZone(clientX: number): void {
    const rect = this.stageEl.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    if (ratio < 0.26) {
      this.stepDirection('left');
    } else if (ratio > 0.74) {
      this.stepDirection('right');
    } else {
      this.toggleHud();
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      if (e.key === 'Escape') (e.target as HTMLElement).blur();
      return;
    }

    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        this.stepDirection('left');
        break;
      case 'ArrowRight':
        e.preventDefault();
        this.stepDirection('right');
        break;
      case ' ':
        e.preventDefault();
        if (this.settings.readingMode === 'webtoon') {
          this.webtoonEl.scrollBy({ top: (e.shiftKey ? -0.8 : 0.8) * window.innerHeight, behavior: 'smooth' });
        } else {
          if (e.shiftKey) this.prevPage();
          else this.nextPage();
        }
        break;
      case 'Home':
        this.goToPage(0);
        break;
      case 'End':
        this.goToPage(this.comic.pages.length - 1);
        break;
      case 'm':
      case 'M':
        this.cycleReadingMode();
        break;
      case 'd':
      case 'D':
        this.setDirection(this.settings.direction === 'ltr' ? 'rtl' : 'ltr');
        break;
      case 'f':
      case 'F':
        this.toggleFullscreen();
        break;
      case 'g':
      case 'G':
        this.promptGoToPage();
        break;
      case '+':
      case '=':
        this.setZoom(this.scale * 1.2);
        break;
      case '-':
        this.setZoom(this.scale * 0.84);
        break;
      case '0':
        this.resetZoom();
        break;
      case '?':
        this.toggleShortcuts();
        break;
      case 'Escape':
        if (this.settingsOpen) this.toggleSettings(false);
        else if (this.thumbsOpen) this.toggleThumbs(false);
        else if (this.shortcutsOpen) this.toggleShortcuts(false);
        else if (this.scale > 1.05) this.resetZoom();
        break;
    }
  };

  private formatBackend(backend: ExtractionProgress['backend']): string {
    switch (backend) {
      case 'direct':
        return this.t('backendDirect');
      case 'opfs':
        return this.t('backendOpfs');
      case 'indexeddb':
        return this.t('backendIdb');
      case 'memory':
        return this.t('backendMemory');
      case 'pdf-range':
        return this.t('backendPdf');
    }
  }

  private subscribeExtractionProgress(): void {
    const update = (p: ExtractionProgress) => {
      if (this.destroyed) return;
      if (p.done) {
        this.progressPillEl.textContent = '';
        this.progressPillEl.classList.add('hidden');
      } else {
        this.progressPillEl.textContent = this.t('extractingProgress', {
          extracted: p.extracted,
          total: p.total,
        });
        this.progressPillEl.classList.remove('hidden');
      }
      this.updateMemoryDiagnostics();
    };
    this.unsubProgress = this.comic.onProgress(update);
  }

  private async loadAndProcessPage(index: number): Promise<CachedPage> {
    return await this.pageCache.getOrLoad(index, async () => {
      const rawBlob = await this.comic.getPageBlob(index);
      const maxWidth = getTargetMaxImageWidth(
        this.settings.memoryProfile,
        this.settings.ecoDownscale,
      );
      return await processPageBlob(rawBlob, maxWidth);
    });
  }

  private renderCurrentMode(): void {
    this.resetZoom();
    this.applyFitClass();

    if (this.settings.readingMode === 'webtoon') {
      this.panLayerEl.classList.add('hidden');
      this.webtoonEl.classList.remove('hidden');
      this.loadingOverlayEl.classList.add('hidden');

      if (!this.webtoon) {
        this.webtoon = new VirtualWebtoonController({
          container: this.webtoonEl,
          totalPages: this.comic.pages.length,
          initialPage: this.currentPage,
          overscan: getPreloadRadius(this.settings.memoryProfile) + 1,
          loadPage: (idx) => this.loadAndProcessPage(idx),
          onEvictRange: (minKeep, maxKeep) => {
            this.pageCache.evictOutsideWindow(minKeep, maxKeep);
            this.updateMemoryDiagnostics();
          },
          onActivePageChange: (idx) => {
            this.currentPage = idx;
            this.updateCounterAndSlider();
            this.saveProgress();
          },
        });
      }
      this.updateCounterAndSlider();
      return;
    }

    if (this.webtoon) {
      this.webtoon.destroy();
      this.webtoon = null;
    }
    this.webtoonEl.classList.add('hidden');
    this.panLayerEl.classList.remove('hidden');
    this.renderPagedView();
  }

  private async renderPagedView(): Promise<void> {
    const token = ++this.renderToken;
    const total = this.comic.pages.length;
    const index = Math.max(0, Math.min(total - 1, this.currentPage));
    this.currentPage = index;

    const showLoading = !this.pageCache.getCached(index);
    if (showLoading) this.loadingOverlayEl.classList.remove('hidden');

    try {
      const firstPage = await this.loadAndProcessPage(index);
      if (this.destroyed || token !== this.renderToken) return;

      const indicesToDisplay = [index];
      let secondPage: CachedPage | null = null;

      const isSingleCover = this.settings.doublePageCoverOffset && index === 0;
      const isFirstWide = firstPage.width > 0 && firstPage.height > 0 && firstPage.width > firstPage.height * 1.15;

      if (
        this.settings.readingMode === 'double' &&
        !isSingleCover &&
        !isFirstWide &&
        index + 1 < total
      ) {
        const candidate = await this.loadAndProcessPage(index + 1);
        if (this.destroyed || token !== this.renderToken) return;
        const isSecondWide =
          candidate.width > 0 && candidate.height > 0 && candidate.width > candidate.height * 1.15;
        if (!isSecondWide) {
          secondPage = candidate;
          indicesToDisplay.push(index + 1);
        }
      }

      this.visibleSpreadCount = indicesToDisplay.length;
      this.pagesWrapEl.innerHTML = '';
      this.pagesWrapEl.classList.toggle('is-double', secondPage !== null);
      this.pagesWrapEl.classList.toggle('is-rtl', this.settings.direction === 'rtl');

      const appendImg = (cached: CachedPage) => {
        const img = document.createElement('img');
        img.className = 'comic-page-img';
        img.src = cached.url;
        img.alt = this.t('pageLabel', { n: cached.index + 1 });
        img.draggable = false;
        this.pagesWrapEl.appendChild(img);
      };

      appendImg(firstPage);
      if (secondPage) appendImg(secondPage);

      this.updateCounterAndSlider();
      this.saveProgress();
      this.preloadAround(index);
      this.updateMemoryDiagnostics();
    } catch (err) {
      if (!this.destroyed && token === this.renderToken) {
        console.error(err);
      }
    } finally {
      if (!this.destroyed && token === this.renderToken) {
        this.loadingOverlayEl.classList.add('hidden');
      }
    }
  }

  private preloadAround(center: number): void {
    const radius = getPreloadRadius(this.settings.memoryProfile);
    const total = this.comic.pages.length;
    const targets: number[] = [];

    for (let offset = 1; offset <= radius; offset++) {
      if (center + offset < total) targets.push(center + offset);
      if (center - offset >= 0) targets.push(center - offset);
    }

    for (const idx of targets) {
      if (!this.pageCache.getCached(idx)) {
        this.loadAndProcessPage(idx)
          .then(() => this.updateMemoryDiagnostics())
          .catch(() => {});
      }
    }
  }

  private stepDirection(side: 'left' | 'right'): void {
    const rtl = this.settings.direction === 'rtl';
    if (side === 'right') {
      if (rtl) this.prevPage();
      else this.nextPage();
    } else {
      if (rtl) this.nextPage();
      else this.prevPage();
    }
  }

  private nextPage(): void {
    const step = this.settings.readingMode === 'double' ? this.visibleSpreadCount : 1;
    const next = Math.min(this.comic.pages.length - 1, this.currentPage + step);
    if (next !== this.currentPage) {
      this.goToPage(next);
    }
  }

  private prevPage(): void {
    if (this.currentPage <= 0) return;
    if (this.settings.readingMode === 'double') {
      if (this.settings.doublePageCoverOffset && this.currentPage <= 2) {
        this.goToPage(0);
        return;
      }
      this.goToPage(Math.max(0, this.currentPage - 2));
      return;
    }
    this.goToPage(Math.max(0, this.currentPage - 1));
  }

  private goToPage(index: number): void {
    const clamped = Math.max(0, Math.min(this.comic.pages.length - 1, index));
    this.currentPage = clamped;
    if (this.settings.readingMode === 'webtoon') {
      this.webtoon?.scrollToPage(clamped, 'smooth');
      this.updateCounterAndSlider();
      this.saveProgress();
    } else {
      this.resetZoom();
      this.renderPagedView();
    }
  }

  private promptGoToPage(): void {
    const total = this.comic.pages.length;
    const raw = window.prompt(this.t('gotoPrompt', { total }), String(this.currentPage + 1));
    if (!raw) return;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= total) {
      this.goToPage(parsed - 1);
    }
  }

  private setZoom(nextScale: number): void {
    const clamped = Math.max(1, Math.min(4, nextScale));
    this.scale = clamped;
    if (clamped <= 1.02) {
      this.scale = 1;
      this.panX = 0;
      this.panY = 0;
    }
    this.applyZoomTransform();
    this.zoomResetBtnEl.classList.toggle('hidden', this.scale <= 1.02);
  }

  private resetZoom(): void {
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyZoomTransform();
    this.zoomResetBtnEl.classList.add('hidden');
  }

  private applyZoomTransform(): void {
    this.panLayerEl.style.transform = `translate3d(${this.panX}px, ${this.panY}px, 0) scale(${this.scale})`;
    this.stageEl.classList.toggle('is-zoomed', this.scale > 1.02);
  }

  private applyFitClass(): void {
    this.stageEl.dataset.fit = this.settings.fitMode;
  }

  private applySettingsUI(): void {
    const modeKey: Record<ReadingMode, TranslationKey> = {
      single: 'modeSingle',
      double: 'modeDouble',
      webtoon: 'modeWebtoon',
    };
    this.modeBtnEl.textContent = this.t(modeKey[this.settings.readingMode]);
    this.dirBtnEl.textContent = this.settings.direction.toUpperCase();
    this.updateCounterAndSlider();
  }

  private updateCounterAndSlider(): void {
    const total = this.comic.pages.length;
    const shownEnd =
      this.settings.readingMode === 'double' && this.visibleSpreadCount === 2
        ? `${this.currentPage + 1}-${this.currentPage + 2}`
        : `${this.currentPage + 1}`;
    this.pageCounterEl.textContent = `${shownEnd} / ${total}`;

    const sliderVal =
      this.settings.direction === 'rtl' && this.settings.readingMode !== 'webtoon'
        ? total - this.currentPage
        : this.currentPage + 1;
    this.sliderEl.value = String(sliderVal);
  }

  private cycleReadingMode(): void {
    const order: ReadingMode[] = ['single', 'double', 'webtoon'];
    const next = order[(order.indexOf(this.settings.readingMode) + 1) % order.length];
    this.setReadingMode(next);
  }

  private setReadingMode(mode: ReadingMode): void {
    this.settings.readingMode = mode;
    this.persistSettings();
    this.applySettingsUI();
    this.renderSettingsDrawer();
    this.renderCurrentMode();
  }

  private setDirection(dir: ReadingDirection): void {
    this.settings.direction = dir;
    this.persistSettings();
    this.applySettingsUI();
    this.renderSettingsDrawer();
    if (this.settings.readingMode !== 'webtoon') {
      this.renderPagedView();
    }
  }

  private setTheme(theme: AppTheme): void {
    this.settings.theme = theme;
    applyTheme(theme);
    this.persistSettings();
    this.renderSettingsDrawer();
  }

  private setLanguage(lang: AppLanguage): void {
    this.settings.language = lang;
    this.persistSettings();
    this.mountDom();
    this.bindEvents();
    this.subscribeExtractionProgress();
    this.applySettingsUI();
    this.renderCurrentMode();
    if (this.settingsOpen) this.toggleSettings(true);
  }

  private persistSettings(): void {
    saveSettings(this.settings);
    this.onSettingsChanged({ ...this.settings });
  }

  private saveProgress(): void {
    upsertRecentComic({
      id: this.comic.id,
      title: this.comic.title,
      fileName: this.comic.fileName,
      fileSize: this.comic.fileSize,
      format: this.comic.format,
      currentPage: this.currentPage,
      totalPages: this.comic.pages.length,
      readingMode: this.settings.readingMode,
      direction: this.settings.direction,
      updatedAt: Date.now(),
    });
  }

  private updateMemoryDiagnostics(): void {
    if (!this.cacheDiagEl) return;
    const p = this.comic.getProgress();
    const ramMb = (this.pageCache.totalBytes / (1024 * 1024)).toFixed(1);
    this.cacheDiagEl.textContent = this.t('cacheStatusLine', {
      backend: this.formatBackend(p.backend),
      ramPages: this.pageCache.size,
      ramMb,
    });
  }

  private toggleHud(force?: boolean): void {
    this.hudVisible = force ?? !this.hudVisible;
    const shell = this.root.querySelector('.reader-shell') as HTMLElement | null;
    if (shell) shell.dataset.hud = String(this.hudVisible);
    this.topBarEl.classList.toggle('is-hidden', !this.hudVisible);
    this.bottomBarEl.classList.toggle('is-hidden', !this.hudVisible);
  }

  private toggleSettings(force?: boolean): void {
    this.settingsOpen = force ?? !this.settingsOpen;
    if (this.settingsOpen) this.toggleThumbs(false);
    this.settingsDrawerEl.classList.toggle('hidden', !this.settingsOpen);
    if (this.settingsOpen) this.updateMemoryDiagnostics();
  }

  private toggleShortcuts(force?: boolean): void {
    this.shortcutsOpen = force ?? !this.shortcutsOpen;
    this.shortcutsModalEl.classList.toggle('hidden', !this.shortcutsOpen);
  }

  private toggleThumbs(force?: boolean): void {
    this.thumbsOpen = force ?? !this.thumbsOpen;
    if (this.thumbsOpen) this.toggleSettings(false);
    this.thumbsDrawerEl.classList.toggle('hidden', !this.thumbsOpen);

    if (this.thumbsOpen) {
      this.renderThumbnailsDrawer();
    } else {
      this.thumbObserver?.disconnect();
      this.thumbObserver = null;
      this.thumbsDrawerEl.innerHTML = '';
      this.thumbCache.clear();
    }
  }

  private renderThumbnailsDrawer(): void {
    this.thumbsDrawerEl.innerHTML = `
      <div class="drawer-header">
        <h2>${this.t('thumbnailsTitle')} (${this.comic.pages.length})</h2>
        <button class="icon-btn" id="close-thumbs">${icons.close}</button>
      </div>
      <div class="thumbs-grid" id="thumbs-grid"></div>
    `;

    this.thumbsDrawerEl.querySelector('#close-thumbs')?.addEventListener('click', () => {
      this.toggleThumbs(false);
    });

    const grid = this.thumbsDrawerEl.querySelector('#thumbs-grid')!;
    const frag = document.createDocumentFragment();

    for (let i = 0; i < this.comic.pages.length; i++) {
      const btn = document.createElement('button');
      btn.className = `thumb-card ${i === this.currentPage ? 'active' : ''}`;
      btn.dataset.index = String(i);
      btn.innerHTML = `<div class="thumb-img-box"></div><span>${i + 1}</span>`;
      btn.addEventListener('click', () => {
        this.goToPage(i);
        this.toggleThumbs(false);
      });
      frag.appendChild(btn);
    }

    grid.appendChild(frag);

    this.thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const card = entry.target as HTMLElement;
          const idx = Number(card.dataset.index);
          const box = card.querySelector('.thumb-img-box')!;
          if (entry.isIntersecting) {
            if (!box.querySelector('img')) {
              this.thumbCache
                .getOrLoad(idx, async () => {
                  const blob = await this.comic.getPageBlob(idx);
                  const thumb = await createThumbnailBlob(blob, 160);
                  return { blob: thumb, width: 160, height: 226 };
                })
                .then((cached) => {
                  if (!this.thumbsOpen || this.destroyed) return;
                  if (!box.querySelector('img')) {
                    const img = document.createElement('img');
                    img.src = cached.url;
                    img.alt = String(idx + 1);
                    img.loading = 'lazy';
                    box.appendChild(img);
                  }
                })
                .catch(() => {});
            }
          } else {
            const img = box.querySelector('img');
            if (img) {
              img.removeAttribute('src');
              img.remove();
            }
          }
        }
      },
      { root: grid, rootMargin: '200px 0px' },
    );

    grid.querySelectorAll('.thumb-card').forEach((card) => this.thumbObserver!.observe(card));
    grid.querySelector(`.thumb-card[data-index="${this.currentPage}"]`)?.scrollIntoView({
      block: 'center',
    });
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubProgress?.();
    window.removeEventListener('keydown', this.handleKeyDown);
    if (this.handleMouseMove) window.removeEventListener('mousemove', this.handleMouseMove);
    if (this.handleMouseUp) window.removeEventListener('mouseup', this.handleMouseUp);
    this.thumbObserver?.disconnect();
    this.webtoon?.destroy();
    this.pageCache.clear();
    this.thumbCache.clear();
    this.comic.close().catch(() => {});
  }
}
