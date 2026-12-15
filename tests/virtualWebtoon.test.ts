import { describe, expect, it } from 'vitest';
import { computeVisibleWindow } from '../src/ui/virtualWebtoon';

describe('computeVisibleWindow', () => {
  it('expands visible indices by overscan clamped to [0, totalPages - 1]', () => {
    expect(computeVisibleWindow([0, 1], 50, 2)).toEqual({ minKeep: 0, maxKeep: 3 });
    expect(computeVisibleWindow([10, 11], 50, 2)).toEqual({ minKeep: 8, maxKeep: 13 });
    expect(computeVisibleWindow([48, 49], 50, 3)).toEqual({ minKeep: 45, maxKeep: 49 });
  });

  it('returns null when visible set or totalPages is empty', () => {
    expect(computeVisibleWindow([], 50, 2)).toBeNull();
    expect(computeVisibleWindow([0], 0, 2)).toBeNull();
  });
});
