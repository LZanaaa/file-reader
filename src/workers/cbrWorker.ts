import libarchive, { type LibArchiveEmscriptenModule } from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import {
  compareNaturalPaths,
  inferMimeType,
  isComicInfoXml,
  isImageFileName,
  parseComicInfoXml,
} from '../archive/naturalSort';
import type { ComicMetadata, ComicPageInfo } from '../archive/types';
import { pageFileName } from '../memory/spillStore';

interface StartMessage {
  type: 'start';
  file: File;
  wasmUrl: string;
  cacheKey: string;
  useOpfs: boolean;
  passphrase?: string | null;
}

interface AbortMessage {
  type: 'abort';
}

type WorkerInMessage = StartMessage | AbortMessage;

interface RawEntry {
  seqIndex: number;
  path: string;
  name: string;
  size: number;
}

const CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB slices keep JS peak heap tiny
const REGULAR_FILE_TYPE = 32768;

let aborted = false;

self.addEventListener('message', async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'abort') {
    aborted = true;
    return;
  }

  if (msg.type === 'start') {
    aborted = false;
    try {
      await runExtraction(msg);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      self.postMessage({ type: 'error', error: message });
    }
  }
});

function bindWasmFunctions(mod: LibArchiveEmscriptenModule) {
  return {
    openArchive: mod.cwrap('archive_open', 'number', ['number', 'number', 'string', 'string']),
    getNextEntry: mod.cwrap('get_next_entry', 'number', ['number']),
    getFileData: mod.cwrap('get_filedata', 'number', ['number', 'number']),
    skipEntry: mod.cwrap('archive_read_data_skip', 'number', ['number']),
    closeArchive: mod.cwrap('archive_close', null, ['number']),
    getEntrySize: mod.cwrap('archive_entry_size', 'number', ['number']),
    getEntryNameUtf8: mod.cwrap('archive_entry_pathname_utf8', 'string', ['number']),
    getEntryNameFallback: mod.cwrap('archive_entry_pathname', 'string', ['number']),
    getEntryType: mod.cwrap('archive_entry_filetype', 'number', ['number']),
    getError: mod.cwrap('archive_error_string', 'string', ['number']),
    hasEncryptedEntries: mod.cwrap('archive_read_has_encrypted_entries', 'number', ['number']),
    malloc: mod.cwrap('malloc', 'number', ['number']),
    free: mod.cwrap('free', null, ['number']),
  };
}

async function copyFileIntoWasmHeap(
  file: File,
  mod: LibArchiveEmscriptenModule,
  malloc: (size: number) => number,
): Promise<{ ptr: number; length: number }> {
  const length = file.size;
  const ptr = malloc(length);
  if (!ptr) {
    throw new Error('OUT_OF_MEMORY');
  }

  let offset = 0;
  while (offset < length) {
    if (aborted) {
      mod._free(ptr);
      throw new Error('ABORTED');
    }
    const end = Math.min(offset + CHUNK_BYTES, length);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();
    // Re-read HEAPU8 on each chunk in case WASM memory grew
    mod.HEAPU8.set(new Uint8Array(sliceBuf), ptr + offset);
    offset = end;
  }

  return { ptr, length };
}

async function openOpfsComicDir(cacheKey: string): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!('storage' in self) || typeof self.navigator?.storage?.getDirectory !== 'function') {
      return null;
    }
    const root = await self.navigator.storage.getDirectory();
    const cacheRoot = await root.getDirectoryHandle('komareader-cache', { create: true });
    return await cacheRoot.getDirectoryHandle(cacheKey, { create: true });
  } catch {
    return null;
  }
}

async function writePageToOpfs(
  dir: FileSystemDirectoryHandle,
  pageIndex: number,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  try {
    const fileHandle = await dir.getFileHandle(pageFileName(pageIndex), { create: true });
    const withSync = fileHandle as FileSystemFileHandle & {
      createSyncAccessHandle?: () => Promise<{
        truncate: (size: number) => void;
        write: (buffer: BufferSource, options?: { at?: number }) => number;
        flush: () => void;
        close: () => void;
      }>;
    };

    if (typeof withSync.createSyncAccessHandle === 'function') {
      const access = await withSync.createSyncAccessHandle();
      try {
        access.truncate(0);
        access.write(bytes, { at: 0 });
        access.flush();
      } finally {
        access.close();
      }
      return true;
    }

    if (typeof fileHandle.createWritable === 'function') {
      const writable = await fileHandle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function runExtraction(msg: StartMessage): Promise<void> {
  const mod = await libarchive({
    locateFile: (path: string) => (path.endsWith('.wasm') ? msg.wasmUrl : path),
  });
  const api = bindWasmFunctions(mod);

  let filePtr = 0;
  let archivePtr = 0;

  try {
    const loaded = await copyFileIntoWasmHeap(msg.file, mod, api.malloc);
    filePtr = loaded.ptr;
    const passphrase = msg.passphrase ?? null;
    const locale = 'en_US.UTF-8';

    // Pass 1: Fast header scan (skips image payloads)
    archivePtr = api.openArchive(filePtr, loaded.length, passphrase, locale);
    if (!archivePtr) {
      throw new Error('ARCHIVE_OPEN_FAILED');
    }

    const rawEntries: RawEntry[] = [];
    let metadata: ComicMetadata = {};
    let seqIndex = 0;
    let encrypted = false;

    while (true) {
      if (aborted) throw new Error('ABORTED');
      const entryPtr = api.getNextEntry(archivePtr);
      if (entryPtr === 0) break;

      if (api.hasEncryptedEntries(archivePtr) > 0) {
        encrypted = true;
      }

      const fileType = api.getEntryType(entryPtr);
      const path = api.getEntryNameUtf8(entryPtr) || api.getEntryNameFallback(entryPtr) || '';
      const size = api.getEntrySize(entryPtr);

      if (fileType === REGULAR_FILE_TYPE && path) {
        if (isComicInfoXml(path) && size > 0 && size < 1024 * 1024) {
          const dataPtr = api.getFileData(archivePtr, size);
          if (dataPtr > 0) {
            const xmlBytes = mod.HEAPU8.slice(dataPtr, dataPtr + size);
            api.free(dataPtr);
            metadata = parseComicInfoXml(new TextDecoder().decode(xmlBytes));
          } else {
            api.skipEntry(archivePtr);
          }
        } else if (isImageFileName(path) && size > 0) {
          const name = path.replace(/\\/g, '/').split('/').pop() ?? path;
          rawEntries.push({ seqIndex, path, name, size });
          api.skipEntry(archivePtr);
        } else {
          api.skipEntry(archivePtr);
        }
      } else {
        api.skipEntry(archivePtr);
      }

      seqIndex++;
    }

    api.closeArchive(archivePtr);
    archivePtr = 0;

    if (rawEntries.length === 0) {
      throw new Error(encrypted ? 'ENCRYPTED' : 'NO_IMAGES');
    }

    rawEntries.sort((a, b) => compareNaturalPaths(a.path, b.path));

    const seqToSortedIndex = new Map<number, number>();
    const pages: ComicPageInfo[] = rawEntries.map((entry, idx) => {
      seqToSortedIndex.set(entry.seqIndex, idx);
      return {
        index: idx,
        name: entry.name,
        path: entry.path,
        mimeType: inferMimeType(entry.name),
        size: entry.size,
      };
    });

    self.postMessage({ type: 'index', pages, metadata });

    // Pass 2: Sequential extraction directly to OPFS (or transferable chunks)
    const opfsDir = msg.useOpfs ? await openOpfsComicDir(msg.cacheKey) : null;
    archivePtr = api.openArchive(filePtr, loaded.length, passphrase, locale);
    if (!archivePtr) {
      throw new Error('ARCHIVE_OPEN_FAILED');
    }

    let currentSeq = 0;
    let extractedCount = 0;

    while (true) {
      if (aborted) throw new Error('ABORTED');
      const entryPtr = api.getNextEntry(archivePtr);
      if (entryPtr === 0) break;

      const sortedIndex = seqToSortedIndex.get(currentSeq);
      currentSeq++;

      if (sortedIndex === undefined) {
        api.skipEntry(archivePtr);
        continue;
      }

      const size = api.getEntrySize(entryPtr);
      if (size <= 0) {
        api.skipEntry(archivePtr);
        continue;
      }

      const dataPtr = api.getFileData(archivePtr, size);
      if (dataPtr < 0) {
        const errText = api.getError(archivePtr) || '';
        if (errText.toLowerCase().includes('passphrase') || encrypted) {
          throw new Error('ENCRYPTED');
        }
        throw new Error(errText || 'DECOMPRESS_FAILED');
      }

      const pageBytes = mod.HEAPU8.slice(dataPtr, dataPtr + size) as Uint8Array<ArrayBuffer>;
      api.free(dataPtr);

      let storedInOpfs = false;
      if (opfsDir) {
        storedInOpfs = await writePageToOpfs(opfsDir, sortedIndex, pageBytes);
      }

      if (storedInOpfs) {
        self.postMessage({
          type: 'page-ready',
          index: sortedIndex,
          storage: 'opfs',
        });
      } else {
        const buffer = pageBytes.buffer;
        self.postMessage(
          {
            type: 'page-data',
            index: sortedIndex,
            buffer,
            mimeType: pages[sortedIndex].mimeType,
          },
          { transfer: [buffer] },
        );
      }

      extractedCount++;
      // Yield periodically so abort messages can interrupt promptly
      if (extractedCount % 4 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    api.closeArchive(archivePtr);
    archivePtr = 0;
    api.free(filePtr);
    filePtr = 0;

    self.postMessage({ type: 'done' });
  } finally {
    if (archivePtr) {
      try {
        api.closeArchive(archivePtr);
      } catch {
        // ignore
      }
    }
    if (filePtr) {
      try {
        api.free(filePtr);
      } catch {
        // ignore
      }
    }
  }
}
