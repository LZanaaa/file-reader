import { describe, expect, it } from 'vitest';
import {
  getMaxCacheEntries,
  getPreloadRadius,
  getTargetMaxImageWidth,
} from '../src/memory/imageOptimizer';

describe('memory profile budgets', () => {
  it('caps active RAM ObjectURL slots per profile', () => {
    expect(getMaxCacheEntries('eco')).toBe(3);
    expect(getMaxCacheEntries('balanced')).toBe(7);
    expect(getMaxCacheEntries('high')).toBe(13);
  });

  it('bounds preload radius and target downscale widths', () => {
    expect(getPreloadRadius('eco')).toBe(1);
    expect(getPreloadRadius('balanced')).toBe(2);
    expect(getPreloadRadius('high')).toBe(3);

    expect(getTargetMaxImageWidth('eco', true)).toBe(1600);
    expect(getTargetMaxImageWidth('balanced', true)).toBe(2200);
    expect(getTargetMaxImageWidth('eco', false)).toBe(Number.POSITIVE_INFINITY);
  });
});
