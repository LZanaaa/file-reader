import type { ComicMetadata } from './types';

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'bmp',
]);

const MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

export function isImageFileName(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  const baseName = normalized.split('/').pop() ?? '';
  if (!baseName || baseName.startsWith('.')) return false;
  if (normalized.includes('__MACOSX/')) return false;
  const lower = baseName.toLowerCase();
  if (lower === 'thumbs.db' || lower === 'desktop.ini') return false;
  const ext = lower.split('.').pop() ?? '';
  return IMAGE_EXTENSIONS.has(ext);
}

export function inferMimeType(fileName: string): string {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Compares paths segment-by-segment using natural numeric sorting
 * so "chapter 2/page 2.jpg" precedes "chapter 2/page 10.jpg" and "chapter 10/page 1.jpg".
 */
export function compareNaturalPaths(a: string, b: string): number {
  const partsA = a.replace(/\\/g, '/').split('/');
  const partsB = b.replace(/\\/g, '/').split('/');
  const len = Math.min(partsA.length, partsB.length);

  for (let i = 0; i < len; i++) {
    if (partsA[i] !== partsB[i]) {
      return naturalCollator.compare(partsA[i], partsB[i]);
    }
  }
  return partsA.length - partsB.length;
}

export function isComicInfoXml(path: string): boolean {
  const base = path.replace(/\\/g, '/').split('/').pop()?.toLowerCase();
  return base === 'comicinfo.xml';
}

function extractXmlTag(xml: string, tag: string): string | undefined {
  const regex = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const match = regex.exec(xml);
  if (!match) return undefined;
  return match[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function parseComicInfoXml(xml: string): ComicMetadata {
  const title = extractXmlTag(xml, 'Title');
  const series = extractXmlTag(xml, 'Series');
  const number = extractXmlTag(xml, 'Number');
  const writer = extractXmlTag(xml, 'Writer');
  const mangaTag = extractXmlTag(xml, 'Manga')?.toLowerCase();
  const manga =
    mangaTag === 'yes' || mangaTag === 'yesandrighttoleft' ? true : undefined;

  return { title, series, number, writer, manga };
}

export function stripExtension(fileName: string): string {
  return fileName.replace(/\.(cbz|cbr|cb7|cbt|zip|rar|7z|tar|pdf)$/i, '');
}
