import { openLibArchiveComic } from './archiveEngine';
import { openImagesComic } from './folderEngine';
import { detectFileFormat } from './formatDetector';
import { openPdfComic } from './pdfEngine';
import type { ComicBook } from './types';
import { openZipComic } from './zipEngine';

export async function openComicFromFiles(
  files: File[],
  getPdfMaxWidth: () => number,
): Promise<ComicBook> {
  if (files.length === 0) {
    throw new Error('NO_FILES');
  }

  if (files.length > 1) {
    return await openImagesComic(files);
  }

  const file = files[0];
  const format = await detectFileFormat(file);

  switch (format) {
    case 'zip':
      return await openZipComic(file);
    case 'rar':
    case '7z':
    case 'tar':
      return await openLibArchiveComic(file, format);
    case 'pdf':
      return await openPdfComic(file, getPdfMaxWidth);
    case 'images':
      return await openImagesComic([file]);
    default:
      throw new Error('UNSUPPORTED_FORMAT');
  }
}
