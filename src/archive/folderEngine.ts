import {
  compareNaturalPaths,
  inferMimeType,
  isComicInfoXml,
  isImageFileName,
  parseComicInfoXml,
} from './naturalSort';
import type {
  ComicBook,
  ComicMetadata,
  ComicPageInfo,
  ExtractionProgress,
} from './types';

function getFilePath(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return rel && rel.length > 0 ? rel : file.name;
}

export async function openImagesComic(files: File[]): Promise<ComicBook> {
  let metadata: ComicMetadata = {};
  const xmlFile = files.find((f) => isComicInfoXml(getFilePath(f)));
  if (xmlFile) {
    try {
      metadata = parseComicInfoXml(await xmlFile.text());
    } catch {
      // ignore
    }
  }

  const sorted = files
    .filter((f) => isImageFileName(getFilePath(f)))
    .sort((a, b) => compareNaturalPaths(getFilePath(a), getFilePath(b)));

  if (sorted.length === 0) {
    throw new Error('NO_IMAGES');
  }

  let totalSize = 0;
  const pages: ComicPageInfo[] = sorted.map((file, index) => {
    totalSize += file.size;
    const path = getFilePath(file);
    return {
      index,
      name: file.name,
      path,
      mimeType: file.type || inferMimeType(file.name),
      size: file.size,
    };
  });

  const firstRel = getFilePath(sorted[0]);
  const folderTitle = firstRel.includes('/') ? firstRel.split('/')[0] : sorted[0].name;
  const title = metadata.title || metadata.series || folderTitle;
  const id = `images-${title}-${sorted.length}-${totalSize}`;

  const progress: ExtractionProgress = {
    extracted: sorted.length,
    total: sorted.length,
    backend: 'direct',
    done: true,
  };

  return {
    id,
    title,
    fileName: folderTitle,
    fileSize: totalSize,
    format: 'images',
    pages,
    metadata,
    async getPageBlob(index: number): Promise<Blob> {
      const f = sorted[index];
      if (!f) throw new Error(`Page ${index} not found`);
      return f;
    },
    getProgress(): ExtractionProgress {
      return progress;
    },
    onProgress(): () => void {
      return () => {};
    },
    async close(): Promise<void> {
      // Native File handles are lightweight references; nothing to release.
    },
  };
}
