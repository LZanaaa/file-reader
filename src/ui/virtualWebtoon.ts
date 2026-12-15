import type { CachedPage } from '../memory/pageCache';

export interface VisibleWindow {
  minKeep: number;
  maxKeep: number;
}

export function computeVisibleWindow(
  visibleIndices: Iterable<number>,
  totalPages: number,
  overscan: number,
): VisibleWindow | null {
  if (totalPages <= 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const idx of visibleIndices) {
    if (idx >= 0 && idx < totalPages) {
      if (idx < min) min = idx;
      if (idx > max) max = idx;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return {
    minKeep: Math.max(0, min - overscan),
    maxKeep: Math.min(totalPages - 1, max + overscan),
  };
}

export interface VirtualWebtoonOptions {
  container: HTMLElement;
  totalPages: number;
  initialPage: number;
  overscan: number;
  loadPage: (index: number) => Promise<CachedPage>;
  onEvictRange: (minKeep: number, maxKeep: number) => void;
  onActivePageChange: (pageIndex: number) => void;
}

export class VirtualWebtoonController {
  private container: HTMLElement;
  private totalPages: number;
  private overscan: number;
  private loadPage: (index: number) => Promise<CachedPage>;
  private onEvictRange: (minKeep: number, maxKeep: number) => void;
  private onActivePageChange: (pageIndex: number) => void;

  private slots: HTMLElement[] = [];
  private visibleSet = new Set<number>();
  private loadingSet = new Set<number>();
  private observer: IntersectionObserver | null = null;
  private currentPage: number;
  private destroyed = false;
  private scrollRaf = 0;

  constructor(opts: VirtualWebtoonOptions) {
    this.container = opts.container;
    this.totalPages = opts.totalPages;
    this.currentPage = opts.initialPage;
    this.overscan = opts.overscan;
    this.loadPage = opts.loadPage;
    this.onEvictRange = opts.onEvictRange;
    this.onActivePageChange = opts.onActivePageChange;

    this.mount();
  }

  private mount(): void {
    this.container.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (let i = 0; i < this.totalPages; i++) {
      const slot = document.createElement('div');
      slot.className = 'wt-slot';
      slot.dataset.index = String(i);
      slot.style.aspectRatio = '0.707';

      const badge = document.createElement('span');
      badge.className = 'wt-placeholder-num';
      badge.textContent = String(i + 1);
      slot.appendChild(badge);

      this.slots.push(slot);
      frag.appendChild(slot);
    }

    this.container.appendChild(frag);

    this.observer = new IntersectionObserver(
      (entries) => {
        if (this.destroyed) return;
        for (const entry of entries) {
          const idx = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting) {
            this.visibleSet.add(idx);
          } else {
            this.visibleSet.delete(idx);
          }
        }
        this.syncWindow();
        this.updateCenteredPage();
      },
      {
        root: this.container,
        rootMargin: '80% 0px 80% 0px',
        threshold: 0.01,
      },
    );

    for (const slot of this.slots) {
      this.observer.observe(slot);
    }

    this.container.addEventListener('scroll', this.handleScroll, { passive: true });
    this.scrollToPage(this.currentPage, 'auto');
    // Seed initial window around starting page immediately
    this.visibleSet.add(this.currentPage);
    this.syncWindow();
  }

  private handleScroll = (): void => {
    if (this.scrollRaf) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = 0;
      if (!this.destroyed) {
        this.updateCenteredPage();
      }
    });
  };

  private updateCenteredPage(): void {
    if (this.visibleSet.size === 0) return;
    const containerRect = this.container.getBoundingClientRect();
    const midY = containerRect.top + containerRect.height * 0.45;

    let bestIdx = this.currentPage;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const idx of this.visibleSet) {
      const slot = this.slots[idx];
      if (!slot) continue;
      const rect = slot.getBoundingClientRect();
      const center = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(center - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    }

    if (bestIdx !== this.currentPage) {
      this.currentPage = bestIdx;
      this.onActivePageChange(bestIdx);
    }
  }

  private syncWindow(): void {
    const win = computeVisibleWindow(this.visibleSet, this.totalPages, this.overscan);
    if (!win) return;

    // Unload images outside active window to release GPU textures
    for (let i = 0; i < this.slots.length; i++) {
      if (i < win.minKeep || i > win.maxKeep) {
        const slot = this.slots[i];
        const img = slot.querySelector('img');
        if (img) {
          img.removeAttribute('src');
          img.remove();
        }
      }
    }

    this.onEvictRange(win.minKeep, win.maxKeep);

    // Load images inside active window
    for (let i = win.minKeep; i <= win.maxKeep; i++) {
      this.ensureSlotLoaded(i);
    }
  }

  private ensureSlotLoaded(index: number): void {
    const slot = this.slots[index];
    if (!slot || slot.querySelector('img') || this.loadingSet.has(index)) return;

    this.loadingSet.add(index);
    this.loadPage(index)
      .then((cached) => {
        this.loadingSet.delete(index);
        if (this.destroyed) return;
        const win = computeVisibleWindow(this.visibleSet, this.totalPages, this.overscan);
        if (win && (index < win.minKeep || index > win.maxKeep)) {
          return;
        }
        if (cached.width > 0 && cached.height > 0) {
          slot.style.aspectRatio = `${cached.width} / ${cached.height}`;
        }
        if (!slot.querySelector('img')) {
          const img = document.createElement('img');
          img.className = 'wt-img';
          img.alt = `Page ${index + 1}`;
          img.decoding = 'async';
          img.src = cached.url;
          img.addEventListener('load', () => {
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              slot.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
            }
          });
          slot.appendChild(img);
        }
      })
      .catch(() => {
        this.loadingSet.delete(index);
      });
  }

  setOverscan(overscan: number): void {
    this.overscan = overscan;
    this.syncWindow();
  }

  scrollToPage(index: number, behavior: ScrollBehavior = 'smooth'): void {
    const clamped = Math.max(0, Math.min(this.totalPages - 1, index));
    this.currentPage = clamped;
    const slot = this.slots[clamped];
    if (slot) {
      slot.scrollIntoView({ behavior, block: 'start' });
    }
    this.visibleSet.add(clamped);
    this.syncWindow();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.scrollRaf) cancelAnimationFrame(this.scrollRaf);
    this.container.removeEventListener('scroll', this.handleScroll);
    this.observer?.disconnect();
    this.observer = null;
    for (const slot of this.slots) {
      const img = slot.querySelector('img');
      if (img) {
        img.removeAttribute('src');
        img.remove();
      }
    }
    this.slots = [];
    this.visibleSet.clear();
    this.loadingSet.clear();
    this.container.innerHTML = '';
  }
}
