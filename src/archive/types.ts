export type ComicFormat = 'zip' | 'rar' | '7z' | 'tar' | 'pdf' | 'images' | 'unknown';

export type ReadingMode = 'single' | 'double' | 'webtoon';
export type ReadingDirection = 'ltr' | 'rtl';
export type FitMode = 'contain' | 'width' | 'height' | 'original';
export type MemoryProfile = 'eco' | 'balanced' | 'high';

export interface ComicMetadata {
  title?: string;
  series?: string;
  number?: string;
  writer?: string;
  manga?: boolean;
}

export interface ComicPageInfo {
  index: number;
  name: string;
  path: string;
  mimeType: string;
  size?: number;
}

export interface ExtractionProgress {
  extracted: number;
  total: number;
  backend: 'direct' | 'opfs' | 'indexeddb' | 'memory' | 'pdf-range';
  done: boolean;
}

export interface ComicBook {
  readonly id: string;
  readonly title: string;
  readonly fileName: string;
  readonly fileSize: number;
  readonly format: ComicFormat;
  readonly pages: ComicPageInfo[];
  readonly metadata: ComicMetadata;
  getPageBlob(index: number): Promise<Blob>;
  getProgress(): ExtractionProgress;
  onProgress(listener: (progress: ExtractionProgress) => void): () => void;
  close(): Promise<void>;
}
