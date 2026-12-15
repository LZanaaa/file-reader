export interface CachedPage {
  index: number;
  url: string;
  width: number;
  height: number;
  byteSize: number;
}

export interface PageCacheHooks {
  createUrl?: (blob: Blob) => string;
  revokeUrl?: (url: string) => void;
}

/**
 * Sliding-window LRU cache for active ObjectURLs.
 * Evicted entries immediately call URL.revokeObjectURL() so native browser
 * blob memory does not accumulate while reading large comics on mobile.
 */
export class PageLRUCache {
  private entries = new Map<number, CachedPage>();
  private inFlight = new Map<number, Promise<CachedPage>>();
  private maxEntries: number;
  private createUrl: (blob: Blob) => string;
  private revokeUrl: (url: string) => void;

  constructor(maxEntries = 5, hooks: PageCacheHooks = {}) {
    this.maxEntries = Math.max(2, maxEntries);
    this.createUrl = hooks.createUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeUrl = hooks.revokeUrl ?? ((url) => URL.revokeObjectURL(url));
  }

  setMaxEntries(maxEntries: number): void {
    this.maxEntries = Math.max(2, maxEntries);
    this.trimToLimit();
  }

  getMaxEntries(): number {
    return this.maxEntries;
  }

  get size(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    let sum = 0;
    for (const item of this.entries.values()) {
      sum += item.byteSize;
    }
    return sum;
  }

  getCached(index: number): CachedPage | undefined {
    const item = this.entries.get(index);
    if (!item) return undefined;
    // Refresh recency in Map insertion order
    this.entries.delete(index);
    this.entries.set(index, item);
    return item;
  }

  async getOrLoad(
    index: number,
    loader: () => Promise<{ blob: Blob; width: number; height: number }>,
  ): Promise<CachedPage> {
    const cached = this.getCached(index);
    if (cached) return cached;

    const pending = this.inFlight.get(index);
    if (pending) return pending;

    const promise = (async () => {
      const loaded = await loader();
      const url = this.createUrl(loaded.blob);
      const entry: CachedPage = {
        index,
        url,
        width: loaded.width,
        height: loaded.height,
        byteSize: loaded.blob.size,
      };
      // If another caller somehow populated it, revoke old before replacing
      const existing = this.entries.get(index);
      if (existing) {
        this.revokeUrl(existing.url);
        this.entries.delete(index);
      }
      this.entries.set(index, entry);
      this.trimToLimit();
      return entry;
    })().finally(() => {
      this.inFlight.delete(index);
    });

    this.inFlight.set(index, promise);
    return promise;
  }

  evict(index: number): boolean {
    const item = this.entries.get(index);
    if (!item) return false;
    this.entries.delete(index);
    this.revokeUrl(item.url);
    return true;
  }

  evictOutsideWindow(minKeep: number, maxKeep: number): number {
    let evicted = 0;
    for (const [idx, item] of this.entries.entries()) {
      if (idx < minKeep || idx > maxKeep) {
        this.entries.delete(idx);
        this.revokeUrl(item.url);
        evicted++;
      }
    }
    return evicted;
  }

  private trimToLimit(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.revokeUrl(oldest.url);
      }
    }
  }

  clear(): void {
    for (const item of this.entries.values()) {
      this.revokeUrl(item.url);
    }
    this.entries.clear();
    this.inFlight.clear();
  }
}
