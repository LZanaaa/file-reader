import { describe, expect, it } from 'vitest';
import {
  compareNaturalPaths,
  inferMimeType,
  isComicInfoXml,
  isImageFileName,
  parseComicInfoXml,
} from '../src/archive/naturalSort';

describe('naturalSort & archive entry helpers', () => {
  it('sorts numeric filenames and nested chapters naturally', () => {
    const input = [
      'ch10/page_1.jpg',
      'ch2/page_10.jpg',
      'ch2/page_2.jpg',
      'ch2/page_1.jpg',
    ];
    const sorted = [...input].sort(compareNaturalPaths);
    expect(sorted).toEqual([
      'ch2/page_1.jpg',
      'ch2/page_2.jpg',
      'ch2/page_10.jpg',
      'ch10/page_1.jpg',
    ]);
  });

  it('filters out macOS junk, hidden files, and non-images', () => {
    expect(isImageFileName('001.jpg')).toBe(true);
    expect(isImageFileName('Chapter 1/02.WEBP')).toBe(true);
    expect(isImageFileName('__MACOSX/._001.jpg')).toBe(false);
    expect(isImageFileName('.DS_Store')).toBe(false);
    expect(isImageFileName('Thumbs.db')).toBe(false);
    expect(isImageFileName('ComicInfo.xml')).toBe(false);
  });

  it('infers mime types cleanly', () => {
    expect(inferMimeType('page.JPG')).toBe('image/jpeg');
    expect(inferMimeType('page.webp')).toBe('image/webp');
    expect(inferMimeType('page.png')).toBe('image/png');
  });

  it('parses ComicInfo.xml metadata including manga RTL flag', () => {
    expect(isComicInfoXml('Sub/ComicInfo.xml')).toBe(true);
    const meta = parseComicInfoXml(`
      <ComicInfo>
        <Title>One Piece &amp; Friends</Title>
        <Series>One Piece</Series>
        <Number>101</Number>
        <Manga>YesAndRightToLeft</Manga>
      </ComicInfo>
    `);
    expect(meta).toEqual({
      title: 'One Piece & Friends',
      series: 'One Piece',
      number: '101',
      writer: undefined,
      manga: true,
    });
  });
});
