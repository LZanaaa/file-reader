import type { MemoryProfile } from '../archive/types';

export interface OptimizedImageResult {
  blob: Blob;
  width: number;
  height: number;
}

export function isMobileLikeDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const narrow = window.innerWidth <= 820;
  return coarse || narrow;
}

export function detectDefaultMemoryProfile(): MemoryProfile {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const mem = nav?.deviceMemory;
  if (typeof mem === 'number') {
    if (mem <= 4) return 'eco';
    if (mem <= 6) return 'balanced';
  }
  return isMobileLikeDevice() ? 'eco' : 'high';
}

export function getMaxCacheEntries(profile: MemoryProfile): number {
  switch (profile) {
    case 'eco':
      return 3;
    case 'balanced':
      return 7;
    case 'high':
      return 13;
  }
}

export function getPreloadRadius(profile: MemoryProfile): number {
  switch (profile) {
    case 'eco':
      return 1;
    case 'balanced':
      return 2;
    case 'high':
      return 3;
  }
}

export function getTargetMaxImageWidth(profile: MemoryProfile, ecoDownscale: boolean): number {
  if (!ecoDownscale) return Number.POSITIVE_INFINITY;
  switch (profile) {
    case 'eco':
      return 1600;
    case 'balanced':
      return 2200;
    case 'high':
      return 3200;
  }
}

async function encodeCanvasBlob(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      return await canvas.convertToBlob({ type: mimeType, quality });
    }
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), mimeType, quality),
      );
      canvas.width = 0;
      canvas.height = 0;
      return blob;
    }
  }
  return null;
}

export async function processPageBlob(
  blob: Blob,
  maxWidth: number,
): Promise<OptimizedImageResult> {
  if (typeof createImageBitmap !== 'function') {
    return { blob, width: 0, height: 0 };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const origW = bitmap.width;
    const origH = bitmap.height;

    // Preserve animated GIFs and images already within budget
    if (blob.type === 'image/gif' || !Number.isFinite(maxWidth) || origW <= maxWidth) {
      return { blob, width: origW, height: origH };
    }

    const scale = maxWidth / origW;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const outMime = blob.type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const resized = await encodeCanvasBlob(bitmap, targetW, targetH, outMime, 0.88);
    if (resized && resized.size > 0 && resized.size < blob.size * 1.15) {
      return { blob: resized, width: targetW, height: targetH };
    }

    return { blob, width: origW, height: origH };
  } catch {
    return { blob, width: 0, height: 0 };
  } finally {
    bitmap?.close();
  }
}

export async function createThumbnailBlob(blob: Blob, thumbWidth = 180): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return blob;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    if (bitmap.width <= thumbWidth) return blob;
    const targetH = Math.max(1, Math.round((bitmap.height * thumbWidth) / bitmap.width));
    const thumb = await encodeCanvasBlob(bitmap, thumbWidth, targetH, 'image/webp', 0.72);
    return thumb ?? blob;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
  }
}
