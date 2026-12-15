import type { ComicFormat } from './types';

function matchesBytes(bytes: Uint8Array, offset: number, signature: number[]): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

/**
 * Inspects only the first 512 bytes of a File/Blob via File.slice()
 * so misnamed files (e.g. a .cbr that is actually a .zip) use the optimal engine.
 */
export function detectFormatFromBytes(bytes: Uint8Array, fileName = ''): ComicFormat {
  // ZIP / CBZ: PK\x03\x04 or empty PK\x05\x06 or spanned PK\x07\x08
  if (
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'zip';
  }

  // RAR4: Rar!\x1a\x07\x00  |  RAR5: Rar!\x1a\x07\x01\x00
  if (matchesBytes(bytes, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return 'rar';
  }

  // 7z / CB7: 7z\xbc\xaf\x27\x1c
  if (matchesBytes(bytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return '7z';
  }

  // PDF: %PDF-
  if (matchesBytes(bytes, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'pdf';
  }

  // TAR / CBT: "ustar" at offset 257
  if (matchesBytes(bytes, 257, [0x75, 0x73, 0x74, 0x61, 0x72])) {
    return 'tar';
  }

  return detectFormatFromExtension(fileName);
}

export function detectFormatFromExtension(fileName: string): ComicFormat {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'cbz':
    case 'zip':
      return 'zip';
    case 'cbr':
    case 'rar':
      return 'rar';
    case 'cb7':
    case '7z':
      return '7z';
    case 'cbt':
    case 'tar':
      return 'tar';
    case 'pdf':
      return 'pdf';
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'webp':
    case 'avif':
    case 'gif':
    case 'bmp':
      return 'images';
    default:
      return 'unknown';
  }
}

export async function detectFileFormat(file: File): Promise<ComicFormat> {
  const headerSlice = file.slice(0, 512);
  const buffer = await headerSlice.arrayBuffer();
  return detectFormatFromBytes(new Uint8Array(buffer), file.name);
}

/**
 * Generates a fast, deterministic fingerprint from file name, size, and first 4KB
 * without reading the whole file into memory.
 */
export async function computeFileFingerprint(file: File): Promise<string> {
  const headBuf = await file.slice(0, 4096).arrayBuffer();
  const bytes = new Uint8Array(headBuf);
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48);
  return `${safeName}-${file.size}-${(hash >>> 0).toString(16)}`;
}
