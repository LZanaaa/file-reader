import { isOpfsAvailable, spillStore, type SpillBackend } from '../memory/spillStore';
import { computeFileFingerprint } from './formatDetector';
import { stripExtension } from './naturalSort';
import type {
  ComicBook,
  ComicFormat,
  ComicMetadata,
  ComicPageInfo,
  ExtractionProgress,
} from './types';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type WorkerOutMessage =
  | { type: 'index'; pages: ComicPageInfo[]; metadata: ComicMetadata }
  | { type: 'page-ready'; index: number; storage: 'opfs' }
  | { type: 'page-data'; index: number; buffer: ArrayBuffer; mimeType: string }
  | { type: 'done' }
  | { type: 'error'; error: string };

export async function openLibArchiveComic(
  file: File,
  format: ComicFormat,
): Promise<ComicBook> {
  const id = await computeFileFingerprint(file);
  await spillStore.prepareComicCache(id);
  const useOpfs = await isOpfsAvailable();

  const worker = new Worker(new URL('../workers/cbrWorker.ts', import.meta.url), {
    type: 'module',
  });
  const wasmUrl = new URL('./vendor/libarchive/libarchive.wasm', document.baseURI).href;

  const indexDeferred = createDeferred<{ pages: ComicPageInfo[]; metadata: ComicMetadata }>();
  const pageDeferreds = new Map<number, Deferred<SpillBackend>>();
  const readyBackends = new Map<number, SpillBackend>();
  const listeners = new Set<(progress: ExtractionProgress) => void>();

  let pages: ComicPageInfo[] = [];
  let metadata: ComicMetadata = {};
  let extractedCount = 0;
  let activeBackend: SpillBackend = useOpfs ? 'opfs' : 'indexeddb';
  let done = false;
  let closed = false;
  let fatalError: Error | null = null;

  function emitProgress(): void {
    const snapshot = getProgress();
    for (const cb of listeners) {
      cb(snapshot);
    }
  }

  function getProgress(): ExtractionProgress {
    return {
      extracted: extractedCount,
      total: pages.length,
      backend: activeBackend,
      done,
    };
  }

  function failAllPending(err: Error): void {
    fatalError = err;
    indexDeferred.reject(err);
    for (const d of pageDeferreds.values()) {
      d.reject(err);
    }
    pageDeferreds.clear();
  }

  worker.addEventListener('message', async (event: MessageEvent<WorkerOutMessage>) => {
    if (closed) return;
    const msg = event.data;

    if (msg.type === 'index') {
      pages = msg.pages;
      metadata = msg.metadata;
      indexDeferred.resolve({ pages, metadata });
      emitProgress();
      return;
    }

    if (msg.type === 'page-ready') {
      activeBackend = 'opfs';
      readyBackends.set(msg.index, 'opfs');
      extractedCount++;
      pageDeferreds.get(msg.index)?.resolve('opfs');
      pageDeferreds.delete(msg.index);
      emitProgress();
      return;
    }

    if (msg.type === 'page-data') {
      const backend = await spillStore.putPageBuffer(id, msg.index, msg.buffer, msg.mimeType);
      if (closed) return;
      activeBackend = backend;
      readyBackends.set(msg.index, backend);
      extractedCount++;
      pageDeferreds.get(msg.index)?.resolve(backend);
      pageDeferreds.delete(msg.index);
      emitProgress();
      return;
    }

    if (msg.type === 'done') {
      done = true;
      emitProgress();
      worker.terminate();
      return;
    }

    if (msg.type === 'error') {
      if (msg.error !== 'ABORTED') {
        failAllPending(new Error(msg.error));
      }
      worker.terminate();
    }
  });

  worker.addEventListener('error', (ev) => {
    failAllPending(new Error(ev.message || 'WORKER_ERROR'));
    worker.terminate();
  });

  worker.postMessage({
    type: 'start',
    file,
    wasmUrl,
    cacheKey: id,
    useOpfs,
  });

  const indexed = await indexDeferred.promise;
  const title = indexed.metadata.title || indexed.metadata.series || stripExtension(file.name);

  return {
    id,
    title,
    fileName: file.name,
    fileSize: file.size,
    format,
    pages: indexed.pages,
    metadata: indexed.metadata,
    async getPageBlob(index: number): Promise<Blob> {
      const page = pages[index];
      if (!page) throw new Error(`Page ${index} not found`);

      let backend = readyBackends.get(index);
      if (!backend) {
        if (fatalError) throw fatalError;
        let deferred = pageDeferreds.get(index);
        if (!deferred) {
          deferred = createDeferred<SpillBackend>();
          pageDeferreds.set(index, deferred);
        }
        backend = await deferred.promise;
      }

      const blob = await spillStore.getPageBlob(id, index, backend, page.mimeType);
      if (!blob) {
        throw new Error(`Missing spilled blob for page ${index}`);
      }
      return blob;
    },
    getProgress,
    onProgress(listener: (progress: ExtractionProgress) => void): () => void {
      listeners.add(listener);
      listener(getProgress());
      return () => {
        listeners.delete(listener);
      };
    },
    async close(): Promise<void> {
      closed = true;
      listeners.clear();
      try {
        worker.postMessage({ type: 'abort' });
      } catch {
        // ignore
      }
      worker.terminate();
      failAllPending(new Error('ABORTED'));
    },
  };
}
