import { describe, expect, it, vi } from 'vitest';
import { PageLRUCache } from '../src/memory/pageCache';

describe('PageLRUCache', () => {
  it('evicts least-recently-used entries and revokes their ObjectURLs', async () => {
    let seq = 0;
    const revoked: string[] = [];
    const cache = new PageLRUCache(3, {
      createUrl: () => `blob:page-${++seq}`,
      revokeUrl: (url) => revoked.push(url),
    });

    const load = (n: number) => () =>
      Promise.resolve({ blob: new Blob([`data-${n}`]), width: 100, height: 150 });

    await cache.getOrLoad(0, load(0));
    await cache.getOrLoad(1, load(1));
    await cache.getOrLoad(2, load(2));
    expect(cache.size).toBe(3);

    // Touch page 0 so page 1 becomes least recently used
    expect(cache.getCached(0)?.url).toBe('blob:page-1');

    await cache.getOrLoad(3, load(3));
    expect(cache.size).toBe(3);
    expect(revoked).toEqual(['blob:page-2']);
    expect(cache.getCached(1)).toBeUndefined();
  });

  it('evicts pages outside active window and deduplicates concurrent loads', async () => {
    let seq = 0;
    const revoked: string[] = [];
    const cache = new PageLRUCache(10, {
      createUrl: () => `blob:u-${++seq}`,
      revokeUrl: (url) => revoked.push(url),
    });

    const slowLoader = vi.fn(
      () =>
        new Promise<{ blob: Blob; width: number; height: number }>((resolve) =>
          setTimeout(() => resolve({ blob: new Blob(['abc']), width: 10, height: 20 }), 10),
        ),
    );

    const [a, b] = await Promise.all([
      cache.getOrLoad(5, slowLoader),
      cache.getOrLoad(5, slowLoader),
    ]);
    expect(slowLoader).toHaveBeenCalledTimes(1);
    expect(a.url).toBe(b.url);

    await cache.getOrLoad(1, () => Promise.resolve({ blob: new Blob(['1']), width: 10, height: 10 }));
    await cache.getOrLoad(9, () => Promise.resolve({ blob: new Blob(['9']), width: 10, height: 10 }));

    const count = cache.evictOutsideWindow(4, 6);
    expect(count).toBe(2);
    expect(cache.size).toBe(1);
    expect(revoked).toHaveLength(2);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(revoked).toHaveLength(3);
  });
});
