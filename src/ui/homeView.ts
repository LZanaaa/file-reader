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
  type RecentComicRecord,
  type UserSettings,
} from '../storage/progressStore';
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

  render(): void {
    const recents = loadRecentComics();

    this.root.innerHTML = `
      <div class="home-shell" id="drop-zone">
        <header class="home-header">
          <div class="brand">
            <span class="brand-logo">${icons.book}</span>
            <div>
              <div class="brand-name">KomaReader</div>
              <div class="brand-tag">${this.t('appTagline')}</div>
            </div>
          </div>
          <div class="header-actions">
            <button class="chip-btn" id="btn-home-clear-cache" title="${this.t('clearCacheBtn')}">${icons.trash}</button>
            <div class="lang-switch">
              <button class="chip-btn ${this.settings.language === 'it' ? 'active' : ''}" data-lang="it">IT</button>
              <button class="chip-btn ${this.settings.language === 'en' ? 'active' : ''}" data-lang="en">EN</button>
            </div>
          </div>
        </header>

        <main class="home-main">
          <section class="hero-card">
            <h1>${this.t('heroTitle')}</h1>
            <p class="hero-sub">${this.t('heroSubtitle')}</p>

            <div class="cta-row">
              <button class="primary-btn" id="btn-open-file">${icons.file}<span>${this.t('openFileBtn')}</span></button>
              <button class="secondary-btn" id="btn-open-folder">${icons.folder}<span>${this.t('openFolderBtn')}</span></button>
            </div>

            <div class="drop-hint">${this.t('dropHint')}</div>
            <div class="format-badges">${this.t('supportedBadges')}</div>

            <div class="status-banner hidden" id="home-status-banner"></div>
          </section>

          <section class="recents-section">
            <h2>${this.t('recentTitle')}</h2>
            <div class="recents-list" id="recents-list">
              ${recents.length === 0 ? `<div class="recents-empty">${this.t('recentEmpty')}</div>` : ''}
            </div>
          </section>
        </main>

        <!-- Deliberately omit restrictive accept="" so iOS/Android file pickers never grey out .cbr/.cbz -->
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
    for (const item of recents) {
      const pct = item.totalPages > 0 ? Math.round(((item.currentPage + 1) / item.totalPages) * 100) : 0;
      const card = document.createElement('div');
      card.className = 'recent-card';
      card.innerHTML = `
        <button class="recent-main" data-id="${item.id}">
          <span class="format-tag">${item.format.toUpperCase()}</span>
          <div class="recent-info">
            <div class="recent-title">${this.escapeHtml(item.title)}</div>
            <div class="recent-meta">${this.t('recentPage', { current: item.currentPage + 1, total: item.totalPages })} · ${this.formatBytes(item.fileSize)}</div>
            <div class="recent-bar"><div class="recent-bar-fill" style="width:${pct}%"></div></div>
          </div>
        </button>
        <button class="icon-btn recent-del" title="${this.t('removeRecent')}" aria-label="${this.t('removeRecent')}">${icons.close}</button>
      `;

      card.querySelector('.recent-main')?.addEventListener('click', () => this.reopenRecent(item));
      card.querySelector('.recent-del')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeRecentComic(item.id);
        this.render();
      });

      listEl.appendChild(card);
    }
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
                description: 'Comics & Archives',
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

    this.root.querySelector('#btn-home-clear-cache')?.addEventListener('click', async () => {
      await spillStore.clearAll();
      this.showInfo(this.t('cacheCleared'));
    });

    this.root.querySelectorAll('.lang-switch button').forEach((btn) => {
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
