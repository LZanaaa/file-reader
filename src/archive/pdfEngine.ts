import { computeFileFingerprint } from './formatDetector';
import { stripExtension } from './naturalSort';
import type {
  ComicBook,
  ComicPageInfo,
  ExtractionProgress,
} from './types';

let workerConfigured = false;

export async function openPdfComic(
  file: File,
  getMaxRenderWidth: () => number,
): Promise<ComicBook> {
  const pdfjs = await import('pdfjs-dist');
  if (!workerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerConfigured = true;
  }

  class FileSliceRangeTransport extends pdfjs.PDFDataRangeTransport {
    private sourceFile: File | null;

    constructor(source: File) {
      super(source.size, new Uint8Array(0));
      this.sourceFile = source;
    }

    override async requestDataRange(begin: number, end: number): Promise<void> {
      if (!this.sourceFile) return;
      try {
        const clampedEnd = Math.min(end, this.sourceFile.size);
        const buf = await this.sourceFile.slice(begin, clampedEnd).arrayBuffer();
        this.onDataRange(begin, new Uint8Array(buf));
      } catch {
        // Ignore if closed mid-request
      }
    }

    override abort(): void {
      this.sourceFile = null;
      super.abort();
    }
  }

  const transport = new FileSliceRangeTransport(file);
  const loadingTask = pdfjs.getDocument({
    range: transport,
    rangeChunkSize: 65536,
    disableAutoFetch: true,
    disableStream: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  if (numPages === 0) {
    await loadingTask.destroy().catch(() => {});
    throw new Error('NO_IMAGES');
  }

  let docTitle = stripExtension(file.name);
  try {
    const meta = await pdfDoc.getMetadata();
    const infoTitle = (meta?.info as Record<string, unknown> | undefined)?.Title;
    if (typeof infoTitle === 'string' && infoTitle.trim().length > 0) {
      docTitle = infoTitle.trim();
    }
  } catch {
    // ignore metadata errors
  }

  const pages: ComicPageInfo[] = Array.from({ length: numPages }, (_, index) => ({
    index,
    name: `Pagina ${index + 1}`,
    path: `page-${index + 1}.webp`,
    mimeType: 'image/webp',
  }));

  const id = await computeFileFingerprint(file);
  const progress: ExtractionProgress = {
    extracted: numPages,
    total: numPages,
    backend: 'pdf-range',
    done: true,
  };

  let closed = false;
  const inFlight = new Map<number, Promise<Blob>>();

  async function renderPdfPageToBlob(index: number): Promise<Blob> {
    if (closed) throw new Error('Archive closed');
    const page = await pdfDoc.getPage(index + 1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetMaxWidth = getMaxRenderWidth();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const desiredWidth = Math.min(targetMaxWidth, Math.max(1200, baseViewport.width * dpr));
    const scale = Math.max(0.5, Math.min(3, desiredWidth / Math.max(1, baseViewport.width)));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      page.cleanup();
      throw new Error('Canvas 2D unavailable');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({ canvasContext: ctx, viewport });
    await renderTask.promise;
    page.cleanup();

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Failed to encode PDF page'));
        },
        'image/webp',
        0.9,
      );
    });

    // Immediately release backing GPU/bitmap memory of temporary canvas
    canvas.width = 0;
    canvas.height = 0;

    return blob;
  }

  return {
    id,
    title: docTitle,
    fileName: file.name,
    fileSize: file.size,
    format: 'pdf',
    pages,
    metadata: { title: docTitle },
    async getPageBlob(index: number): Promise<Blob> {
      const existing = inFlight.get(index);
      if (existing) return existing;
      const promise = renderPdfPageToBlob(index).finally(() => {
        inFlight.delete(index);
      });
      inFlight.set(index, promise);
      return promise;
    },
    getProgress(): ExtractionProgress {
      return progress;
    },
    onProgress(): () => void {
      return () => {};
    },
    async close(): Promise<void> {
      closed = true;
      inFlight.clear();
      transport.abort();
      await loadingTask.destroy().catch(() => {});
    },
  };
}
