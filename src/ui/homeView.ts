import { computeFileFingerprint } from '../archive/formatDetector';
import { translate, type TranslationKey } from '../i18n/translations';
import { spillStore } from '../memory/spillStore';
import {
  getFileHandle,
  loadRecentComics,
  removeRecentComic,
  saveFileHandle,
  saveSettings,
  type AppLanguage,
  type AppTheme,
  type RecentComicRecord,
  type UserSettings,
} from '../storage/progressStore';
import { applyTheme } from '../theme';
import { icons } from './icons';

export interface HomeViewOptions {
  root: HTMLElement;
  settings: UserSettings;
  onOpenFiles: (files: File[], resumePage?: number) => void;
  onSettingsChanged: (settings: UserSettings) => void;
}

interface FileSystemPermissionHandle extends FileSystemFileHandle {
  queryPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export class HomeView {
  private root: HTMLElement;
  private settings: UserSettings;
  private onOpenFiles: (files: File[], resumePage?: number) => void;
  private onSettingsChanged: (settings: UserSettings) => void;
  private statusMessage = '';
  private statusIsError = false;

  constructor(opts: HomeViewOptions) {
    this.root = opts.root;
    this.settings = opts.settings;
    this.onOpenFiles = opts.onOpenFiles;
    this.onSettingsChanged = opts.onSettingsChanged;
    this.render();
  }

  private t(key: TranslationKey, params?: Record<string, string | number>): string {
    return translate(this.settings.language, key, params);
  }

  showError(message: string): void {
    this.statusMessage = message;
    this.statusIsError = true;
    this.renderStatus();
  }

  showInfo(message: string): void {
    this.statusMessage = message;
    this.statusIsError = false;
    this.renderStatus();
  }

  private renderStatus(): void {
    const banner = this.root.querySelector('#home-status-banner') as HTMLElement | null;
    if (!banner) return;
    if (!this.statusMessage) {
      banner.classList.add('hidden');
      banner.textContent = '';
      return;
    }
    banner.textContent = this.statusMessage;
    banner.classList.remove('hidden', 'is-error', 'is-info');
    banner.classList.add(this.statusIsError ? 'is-error' : 'is-info');
  }

  private renderGeometricPoster(): string {
    return `
      <svg class="swiss-poster" viewBox="0 0 240 240" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
        <!-- Base grid subdivisions -->
        <rect x="0" y="0" width="240" height="240" fill="var(--surface)" />
        <line x1="60" y1="0" x2="60" y2="240" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="120" y1="0" x2="120" y2="240" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="180" y1="0" x2="180" y2="240" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="0" y1="60" x2="240" y2="60" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="0" y1="120" x2="240" y2="120" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="0" y1="180" x2="240" y2="180" stroke="var(--grid-line)" stroke-width="1" />

        <!-- Bauhaus / Swiss interlocking primitives -->
        <rect x="0" y="0" width="120" height="120" fill="var(--text)" />
        <path d="M0,120 A120,120 0 0,1 120,0 L120,120 Z" fill="var(--accent)" />
        <circle cx="180" cy="60" r="36" fill="none" stroke="var(--text)" stroke-width="10" />
        <rect x="120" y="120" width="120" height="120" fill="var(--ink-block)" />
        <circle cx="180" cy="180" r="30" fill="var(--bg)" />
        <polygon points="0,120 120,240 0,240" fill="var(--text)" />
        <line x1="0" y1="120" x2="120" y2="240" stroke="var(--accent)" stroke-width="5" />
        <rect x="172" y="172" width="16" height="16" fill="var(--accent)" />
      </svg>
      <svg class="swiss-poster-mobile" viewBox="0 0 360 72" aria-hidden="true" preserveAspectRatio="none">
        <rect x="0" y="0" width="360" height="72" fill="var(--surface)" />
        <rect x="0" y="0" width="72" height="72" fill="var(--text)" />
        <path d="M0,72 A72,72 0 0,1 72,0 L72,72 Z" fill="var(--accent)" />
        <line x1="144" y1="0" x2="144" y2="72" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="216" y1="0" x2="216" y2="72" stroke="var(--grid-line)" stroke-width="1" />
        <line x1="288" y1="0" x2="288" y2="72" stroke="var(--grid-line)" stroke-width="1" />
        <circle cx="108" cy="36" r="18" fill="none" stroke="var(--text)" stroke-width="6" />
        <polygon points="144,0 216,72 144,72" fill="var(--text)" />
        <rect x="216" y="0" width="72" height="72" fill="var(--ink-block)" />
        <rect x="242" y="26" width="20" height="20" fill="var(--accent)" />
        <circle cx="324" cy="36" r="22" fill="var(--accent)" />
      </svg>
    `;
  }

  render(): void {
    const recents = loadRecentComics();
    const isLight = this.settings.theme === 'light';
    const exts = ['.cbz', '.cbr', '.cb7', '.cbt', '.pdf', '.zip', '.rar', '.7z', '.tar', 'img'];

    this.root.innerHTML = `
      <div class="home-shell" id="drop-zone">
        <div class="swiss-frame">
          <header class="home-header">
            <div class="brand-cell">
              <span class="brand-dot" aria-hidden="true"></span>
              <span class="brand-name">KomaReader</span>
            </div>
            <div class="header-actions">
              <button class="cell-btn" id="btn-home-theme" title="${this.t('toggleTheme')}" aria-label="${this.t('toggleTheme')}">${isLight ? icons.moon : icons.sun}</button>
              <button class="cell-btn" id="btn-home-clear-cache" title="${this.t('clearCacheBtn')}" aria-label="${this.t('clearCacheBtn')}">${icons.trash}</button>
              <button class="cell-btn lang-cell ${this.settings.language === 'it' ? 'active' : ''}" data-lang="it">IT</button>
              <button class="cell-btn lang-cell ${this.settings.language === 'en' ? 'active' : ''}" data-lang="en">EN</button>
            </div>
          </header>

          <main class="home-main">
            <section class="drop-grid">
              <div class="drop-panel">
                <div class="section-index">01</div>
                <p class="drop-hint">${this.t('dropHint')}</p>

                <div class="cta-row">
                  <button class="primary-btn" id="btn-open-file">${icons.file}<span>${this.t('openFileBtn')}</span></button>
                  <button class="secondary-btn" id="btn-open-folder">${icons.folder}<span>${this.t('openFolderBtn')}</span></button>
                </div>

                <div class="ext-matrix" aria-label="${this.t('supportedFormats')}">
                  ${exts.map((ext) => `<span class="ext-cell">${ext}</span>`).join('')}
                </div>
                <div class="local-note">${this.t('localNote')}</div>

                <div class="status-banner hidden" id="home-status-banner"></div>
              </div>

              <div class="poster-cell">
                ${this.renderGeometricPoster()}
              </div>
            </section>

            <section class="recents-section">
              <div class="recents-header">
                <span class="section-index-inline">02</span>
                <h2>${this.t('recentTitle')}</h2>
              </div>
              <div class="recents-list" id="recents-list">
                ${recents.length === 0 ? `<div class="recents-empty">${this.t('recentEmpty')}</div>` : ''}
              </div>
            </section>
          </main>
        </div>

        <input type="file" id="input-file" multiple class="sr-only" />
        <input type="file" id="input-folder" webkitdirectory directory multiple class="sr-only" />
      </div>
    `;

    this.renderRecentsList(recents);
    this.renderStatus();
    this.bindEvents();
  }

  private renderRecentsList(recents: RecentComicRecord[]): void {
    const listEl = this.root.querySelector('#recents-list');
    if (!listEl || recents.length === 0) return;

    listEl.innerHTML = '';
    recents.forEach((item, idx) => {
      const pct = item.totalPages > 0 ? Math.round(((item.currentPage + 1) / item.totalPages) * 100) : 0;
      const num = String(idx + 1).padStart(2, '0');
      const card = document.createElement('div');
      card.className = 'recent-card';
      card.innerHTML = `
        <span class="recent-num">${num}</span>
        <button class="recent-main" data-id="${item.id}">
          <span class="format-tag">${item.format.toUpperCase()}</span>
          <div class="recent-info">
            <div class="recent-title">${this.escapeHtml(item.title)}</div>
            <div class="recent-meta">${this.t('recentPage', { current: item.currentPage + 1, total: item.totalPages })} · ${this.formatBytes(item.fileSize)}</div>
            <div class="recent-bar"><div class="recent-bar-fill" style="width:${pct}%"></div></div>
          </div>
        </button>
        <button class="cell-btn recent-del" title="${this.t('removeRecent')}" aria-label="${this.t('removeRecent')}">${icons.close}</button>
      `;

      card.querySelector('.recent-main')?.addEventListener('click', () => this.reopenRecent(item));
      card.querySelector('.recent-del')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeRecentComic(item.id);
        this.render();
      });

      listEl.appendChild(card);
    });
  }

  private async reopenRecent(item: RecentComicRecord): Promise<void> {
    const handle = (await getFileHandle(item.id)) as FileSystemPermissionHandle | null;
    if (handle) {
      try {
        if (handle.queryPermission && handle.requestPermission) {
          let perm = await handle.queryPermission({ mode: 'read' });
          if (perm !== 'granted') {
            perm = await handle.requestPermission({ mode: 'read' });
          }
          if (perm === 'granted') {
            const file = await handle.getFile();
            this.onOpenFiles([file], item.currentPage);
            return;
          }
        }
      } catch {
        // Fall through to prompt re-select
      }
    }

    this.showInfo(
      this.t('recentNeedsFile', { name: item.fileName, page: item.currentPage + 1 }),
    );
    const input = this.root.querySelector('#input-file') as HTMLInputElement;
    input.click();
  }

  private bindEvents(): void {
    const fileInput = this.root.querySelector('#input-file') as HTMLInputElement;
    const folderInput = this.root.querySelector('#input-folder') as HTMLInputElement;

    this.root.querySelector('#btn-open-file')?.addEventListener('click', async () => {
      const pickerWin = window as Window & {
        showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>;
      };
      if (typeof pickerWin.showOpenFilePicker === 'function') {
        try {
          const handles = await pickerWin.showOpenFilePicker({
            multiple: true,
            types: [
              {
                description: 'CBZ, CBR, CB7, CBT, PDF, Images',
                accept: {
                  'application/octet-stream': ['.cbz', '.cbr', '.cb7', '.cbt', '.zip', '.rar', '.7z', '.tar', '.pdf'],
                  'application/pdf': ['.pdf'],
                  'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'],
                },
              },
            ],
          });
          if (handles.length === 1) {
            const file = await handles[0].getFile();
            const fp = await computeFileFingerprint(file);
            await saveFileHandle(fp, handles[0]);
            this.onOpenFiles([file]);
            return;
          }
          if (handles.length > 1) {
            const files = await Promise.all(handles.map((h) => h.getFile()));
            this.onOpenFiles(files);
            return;
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
          // Fallback to <input> below
        }
      }
      fileInput.click();
    });

    this.root.querySelector('#btn-open-folder')?.addEventListener('click', () => {
      folderInput.click();
    });

    fileInput.addEventListener('change', () => {
      const files = Array.from(fileInput.files ?? []);
      fileInput.value = '';
      if (files.length > 0) this.onOpenFiles(files);
    });

    folderInput.addEventListener('change', () => {
      const files = Array.from(folderInput.files ?? []);
      folderInput.value = '';
      if (files.length > 0) this.onOpenFiles(files);
    });

    this.root.querySelector('#btn-home-theme')?.addEventListener('click', () => {
      const nextTheme: AppTheme = this.settings.theme === 'light' ? 'dark' : 'light';
      this.settings.theme = nextTheme;
      applyTheme(nextTheme);
      saveSettings(this.settings);
      this.onSettingsChanged({ ...this.settings });
      this.render();
    });

    this.root.querySelector('#btn-home-clear-cache')?.addEventListener('click', async () => {
      await spillStore.clearAll();
      this.showInfo(this.t('cacheCleared'));
    });

    this.root.querySelectorAll('.lang-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lang = btn.getAttribute('data-lang') as AppLanguage;
        this.settings.language = lang;
        saveSettings(this.settings);
        this.onSettingsChanged({ ...this.settings });
        this.render();
      });
    });

    const dropZone = this.root.querySelector('#drop-zone') as HTMLElement;
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragging');
    });
    dropZone.addEventListener('dragleave', (e) => {
      if (e.target === dropZone) dropZone.classList.remove('is-dragging');
    });
    dropZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragging');
      const items = e.dataTransfer?.items;
      if (items && items.length > 0) {
        const collected = await this.collectDroppedFiles(items);
        if (collected.length > 0) {
          this.onOpenFiles(collected);
          return;
        }
      }
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) this.onOpenFiles(files);
    });
  }

  private async collectDroppedFiles(items: DataTransferItemList): Promise<File[]> {
    const out: File[] = [];
    const traverse = async (entry: FileSystemEntry): Promise<void> => {
      if (entry.isFile) {
        await new Promise<void>((resolve) => {
          (entry as FileSystemFileEntry).file(
            (f) => {
              out.push(f);
              resolve();
            },
            () => resolve(),
          );
        });
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const readAll = (): Promise<FileSystemEntry[]> =>
          new Promise((resolve) => {
            const acc: FileSystemEntry[] = [];
            const next = () => {
              reader.readEntries(
                (batch) => {
                  if (batch.length === 0) resolve(acc);
                  else {
                    acc.push(...batch);
                    next();
                  }
                },
                () => resolve(acc),
              );
            };
            next();
          });
        const children = await readAll();
        for (const child of children) {
          await traverse(child);
        }
      }
    };

    const entries: FileSystemEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const getEntry = (items[i] as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry;
      const entry = getEntry?.call(items[i]);
      if (entry) entries.push(entry);
    }

    if (entries.length === 0) return out;
    for (const entry of entries) {
      await traverse(entry);
    }
    return out;
  }

  private formatBytes(bytes: number): string {
    if (bytes <= 0) return '0 MB';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private escapeHtml(str: string): string {
    return str
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }
}
