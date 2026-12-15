const OPFS_ROOT_DIR = 'komareader-cache';
const IDB_NAME = 'komareader-spill-db';
const IDB_STORE = 'pages';

export type SpillBackend = 'opfs' | 'indexeddb' | 'memory';

export function pageFileName(index: number): string {
  return `page_${String(index).padStart(6, '0')}`;
}

export async function isOpfsAvailable(): Promise<boolean> {
  try {
    if (!('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') {
      return false;
    }
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
    // Verify writable check on Safari private browsing where getDirectory succeeds but writes fail
    const probe = await dir.getFileHandle('__probe__', { create: true });
    if (typeof probe.createWritable === 'function') {
      const w = await probe.createWritable();
      await w.write(new Uint8Array([1]));
      await w.close();
    }
    await dir.removeEntry('__probe__').catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function openSpillDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export class SpillStore {
  private db: IDBDatabase | null = null;
  private memoryFallback = new Map<string, Blob>();
  private opfsDirCache = new Map<string, FileSystemDirectoryHandle>();

  async prepareComicCache(activeCacheKey: string): Promise<void> {
    // Clean up older comic caches so mobile storage does not grow unboundedly
    try {
      if ('storage' in navigator && typeof navigator.storage.getDirectory === 'function') {
        const root = await navigator.storage.getDirectory();
        const cacheRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
        const entries = (cacheRoot as unknown as {
          entries?: () => AsyncIterable<[string, FileSystemHandle]>;
        }).entries?.();
        if (entries) {
          for await (const [name] of entries) {
            if (name !== activeCacheKey) {
              await cacheRoot.removeEntry(name, { recursive: true }).catch(() => {});
            }
          }
        }
      }
    } catch {
      // Ignore OPFS cleanup failure
    }

    try {
      const db = await this.getDb();
      if (db) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          const req = store.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor) {
              const key = String(cursor.key);
              if (!key.startsWith(`${activeCacheKey}:`)) {
                cursor.delete();
              }
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    } catch {
      // Ignore IDB cleanup failure
    }

    for (const key of this.memoryFallback.keys()) {
      if (!key.startsWith(`${activeCacheKey}:`)) {
        this.memoryFallback.delete(key);
      }
    }
  }

  private async getDb(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    try {
      this.db = await openSpillDb();
      return this.db;
    } catch {
      return null;
    }
  }

  async putPageBuffer(
    cacheKey: string,
    index: number,
    buffer: ArrayBuffer,
    mimeType: string,
  ): Promise<SpillBackend> {
    const blob = new Blob([buffer], { type: mimeType });
    const key = `${cacheKey}:${index}`;
    const db = await this.getDb();
    if (db) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(blob, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return 'indexeddb';
      } catch {
        // Fallback to memory if IDB quota fails
      }
    }

    this.memoryFallback.set(key, blob);
    return 'memory';
  }

  async getPageBlob(
    cacheKey: string,
    index: number,
    backend: SpillBackend,
    mimeType: string,
  ): Promise<Blob | null> {
    if (backend === 'opfs') {
      try {
        let comicDir = this.opfsDirCache.get(cacheKey);
        if (!comicDir) {
          const root = await navigator.storage.getDirectory();
          const cacheRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR);
          comicDir = await cacheRoot.getDirectoryHandle(cacheKey);
          this.opfsDirCache.set(cacheKey, comicDir);
        }
        const fh = await comicDir.getFileHandle(pageFileName(index));
        const file = await fh.getFile();
        return file.type === mimeType ? file : file.slice(0, file.size, mimeType);
      } catch {
        return null;
      }
    }

    const key = `${cacheKey}:${index}`;
    if (backend === 'indexeddb') {
      const db = await this.getDb();
      if (db) {
        try {
          const result = await new Promise<Blob | undefined>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(key);
            req.onsuccess = () => resolve(req.result as Blob | undefined);
            req.onerror = () => reject(req.error);
          });
          if (result) return result;
        } catch {
          // fallback below
        }
      }
    }

    return this.memoryFallback.get(key) ?? null;
  }

  async clearComic(cacheKey: string): Promise<void> {
    this.opfsDirCache.delete(cacheKey);
    try {
      if ('storage' in navigator && typeof navigator.storage.getDirectory === 'function') {
        const root = await navigator.storage.getDirectory();
        const cacheRoot = await root.getDirectoryHandle(OPFS_ROOT_DIR);
        await cacheRoot.removeEntry(cacheKey, { recursive: true }).catch(() => {});
      }
    } catch {
      // ignore
    }

    for (const key of this.memoryFallback.keys()) {
      if (key.startsWith(`${cacheKey}:`)) {
        this.memoryFallback.delete(key);
      }
    }
  }

  async clearAll(): Promise<void> {
    this.opfsDirCache.clear();
    this.memoryFallback.clear();

    try {
      if ('storage' in navigator && typeof navigator.storage.getDirectory === 'function') {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(OPFS_ROOT_DIR, { recursive: true }).catch(() => {});
      }
    } catch {
      // ignore
    }

    try {
      const db = await this.getDb();
      if (db) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    } catch {
      // ignore
    }
  }

  async estimateUsageBytes(): Promise<number | null> {
    try {
      if ('storage' in navigator && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        return est.usage ?? null;
      }
    } catch {
      // ignore
    }
    return null;
  }
}

export const spillStore = new SpillStore();
