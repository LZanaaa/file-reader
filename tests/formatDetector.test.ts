import { describe, expect, it } from 'vitest';
import { detectFormatFromBytes } from '../src/archive/formatDetector';

describe('detectFormatFromBytes', () => {
  it('detects ZIP magic bytes even when file extension is .cbr', () => {
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect(detectFormatFromBytes(zipBytes, 'misnamed.cbr')).toBe('zip');
  });

  it('detects RAR4 and RAR5 magic bytes', () => {
    const rar4 = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
    const rar5 = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    expect(detectFormatFromBytes(rar4, 'book.cbr')).toBe('rar');
    expect(detectFormatFromBytes(rar5, 'book.cbr')).toBe('rar');
  });

  it('detects 7z, PDF, and TAR ustar signatures', () => {
    expect(
      detectFormatFromBytes(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), 'a.cb7'),
    ).toBe('7z');
    expect(
      detectFormatFromBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), 'a.pdf'),
    ).toBe('pdf');

    const tarHeader = new Uint8Array(300);
    tarHeader.set([0x75, 0x73, 0x74, 0x61, 0x72], 257); // "ustar"
    expect(detectFormatFromBytes(tarHeader, 'a.cbt')).toBe('tar');
  });

  it('falls back to extension when bytes are ambiguous', () => {
    expect(detectFormatFromBytes(new Uint8Array([0, 1, 2, 3]), 'issue.cbz')).toBe('zip');
    expect(detectFormatFromBytes(new Uint8Array([0, 1, 2, 3]), 'unknown.xyz')).toBe('unknown');
  });
});
