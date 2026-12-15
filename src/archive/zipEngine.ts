import { BlobReader, BlobWriter, TextWriter, ZipReader, type Entry, type FileEntry } from '@zip.js/zip.js';
import { computeFileFingerprint } from './formatDetector';
import {
  compareNaturalPaths,
  inferMimeType,
  isComicInfoXml,
  isImageFileName,
  parseComicInfoXml,
  stripExtension,
} from './naturalSort';
import type {
  ComicBook,
  ComicMetadata,
  ComicPageInfo,
  ExtractionProgress,
} from './types';

interface ZipPageEntry {
  info: ComicPageInfo;
  entry: FileEntry;
}

function isFileEntry(entry: Entry): entry is FileEntry {
  return !entry.directory && 'getData' in entry && typeof entry.getData === 'function';
}

export async function openZipComic(file: File): Promise<ComicBook> {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: true });
  const entries = await reader.getEntries();

  let metadata: ComicMetadata = {};
  const comicInfoEntry = entries.find((e) => isFileEntry(e) && isComicInfoXml(e.filename));
  if (comicInfoEntry && isFileEntry(comicInfoEntry)) {
    try {
      const xml = await comicInfoEntry.getData(new TextWriter());
      metadata = parseComicInfoXml(xml);
    } catch {
      // Ignore malformed ComicInfo.xml
    }
  }

  const imageEntries = entries
    .filter((e): e is FileEntry => isFileEntry(e) && isImageFileName(e.filename))
    .sort((a, b) => compareNaturalPaths(a.filename, b.filename));

  if (imageEntries.length === 0) {
    await reader.close().catch(() => {});
    throw new Error('NO_IMAGES');
  }

  const zipPages: ZipPageEntry[] = imageEntries.map((entry, index) => {
    const name = entry.filename.replace(/\\/g, '/').split('/').pop() ?? entry.filename;
    return {
      info: {
        index,
        name,
        path: entry.filename,
        mimeType: inferMimeType(name),
        size: entry.uncompressedSize,
      },
      entry,
    };
  });

  const id = await computeFileFingerprint(file);
  const title = metadata.title || metadata.series || stripExtension(file.name);
  const progress: ExtractionProgress = {
    extracted: zipPages.length,
    total: zipPages.length,
    backend: 'direct',
    done: true,
  };

  return {
    id,
    title,
    fileName: file.name,
    fileSize: file.size,
    format: 'zip',
    pages: zipPages.map((p) => p.info),
    metadata,
    async getPageBlob(index: number): Promise<Blob> {
      const page = zipPages[index];
      if (!page) {
        throw new Error(`Page ${index} not found`);
      }
      return await page.entry.getData(new BlobWriter(page.info.mimeType));
    },
    getProgress(): ExtractionProgress {
      return progress;
    },
    onProgress(): () => void {
      return () => {};
    },
    async close(): Promise<void> {
      await reader.close().catch(() => {});
    },
  };
}
