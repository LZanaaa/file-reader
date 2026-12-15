import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { describe, expect, it } from 'vitest';
import { openZipComic } from '../src/archive/zipEngine';

describe('openZipComic (CBZ integration)', () => {
  it('opens a CBZ archive, ignores non-images, parses ComicInfo.xml, and extracts pages on demand', async () => {
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    await writer.add('page_10.jpg', new BlobReader(new Blob([new Uint8Array([1, 2, 3])])));
    await writer.add('page_2.jpg', new BlobReader(new Blob([new Uint8Array([4, 5, 6, 7])])));
    await writer.add('__MACOSX/._page_2.jpg', new BlobReader(new Blob([new Uint8Array([9])])));
    await writer.add(
      'ComicInfo.xml',
      new TextReader('<ComicInfo><Title>Test Manga</Title><Manga>Yes</Manga></ComicInfo>'),
    );
    const zipBlob = await writer.close();
    const file = new File([zipBlob], 'sample.cbz', { type: 'application/zip' });

    const comic = await openZipComic(file);
    expect(comic.title).toBe('Test Manga');
    expect(comic.metadata.manga).toBe(true);
    expect(comic.pages.map((p) => p.name)).toEqual(['page_2.jpg', 'page_10.jpg']);

    const page0 = await comic.getPageBlob(0);
    expect(new Uint8Array(await page0.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6, 7]));

    const page1 = await comic.getPageBlob(1);
    expect(new Uint8Array(await page1.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    await comic.close();
  });
});
