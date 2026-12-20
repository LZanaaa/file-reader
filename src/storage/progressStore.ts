import type {
  ComicFormat,
  FitMode,
  MemoryProfile,
  ReadingDirection,
  ReadingMode,
} from '../archive/types';
import { detectDefaultMemoryProfile, isMobileLikeDevice } from '../memory/imageOptimizer';

export type AppLanguage = 'it' | 'en';
export type AppTheme = 'dark' | 'light';

export interface UserSettings {
  language: AppLanguage;
  theme: AppTheme;
  readingMode: ReadingMode;
  direction: ReadingDirection;
  fitMode: FitMode;
  memoryProfile: MemoryProfile;
  ecoDownscale: boolean;
  doublePageCoverOffset: boolean;
}

export interface RecentComicRecord {
  id: string;
  title: string;
  fileName: string;
  fileSize: number;
  format: ComicFormat;
  currentPage: number;
  totalPages: number;
  readingMode: ReadingMode;
  direction: ReadingDirection;
  updatedAt: number;
}

const SETTINGS_KEY = 'komareader.settings.v1';
const RECENTS_KEY = 'komareader.recents.v1';
const HANDLE_DB_NAME = 'komareader-handles-db';
const HANDLE_STORE = 'handles';
const MAX_RECENTS = 15;

export function getDefaultSettings(): UserSettings {
  const mobile = isMobileLikeDevice();
  const profile = detectDefaultMemoryProfile();
  return {
    language: 'it',
    theme: 'dark',
    readingMode: mobile ? 'single' : 'single',
    direction: 'ltr',
    fitMode: mobile ? 'width' : 'contain',
    memoryProfile: profile,
    ecoDownscale: mobile || profile === 'eco',
    doublePageCoverOffset: true,
  };
}

export function loadSettings(): UserSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota failures
  }
}

export function loadRecentComics(): RecentComicRecord[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as RecentComicRecord[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function getRecentComic(id: string): RecentComicRecord | undefined {
  return loadRecentComics().find((item) => item.id === id);
}

export function upsertRecentComic(record: RecentComicRecord): void {
  try {
    const list = loadRecentComics().filter((item) => item.id !== record.id);
    list.unshift(record);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, MAX_RECENTS)));
  } catch {
    // ignore
  }
}

export function removeRecentComic(id: string): void {
  try {
    const list = loadRecentComics().filter((item) => item.id !== id);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  deleteFileHandle(id).catch(() => {});
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveFileHandle(id: string, handle: FileSystemFileHandle): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // FileSystemFileHandle cloning may fail on unsupported browsers
  }
}

export async function getFileHandle(id: string): Promise<FileSystemFileHandle | null> {
  try {
    const db = await openHandleDb();
    return await new Promise<FileSystemFileHandle | null>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(id);
      req.onsuccess = () => resolve((req.result as FileSystemFileHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteFileHandle(id: string): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
