declare module 'libarchive.js/src/webworker/wasm-gen/libarchive.js' {
  export interface LibArchiveEmscriptenModule {
    HEAPU8: Uint8Array;
    cwrap: (ident: string, returnType: string | null, argTypes: string[]) => (...args: any[]) => any;
    _free: (ptr: number) => void;
    locateFile?: (path: string, prefix: string) => string;
  }

  export default function libarchive(moduleArg?: Record<string, unknown>): Promise<LibArchiveEmscriptenModule>;
}
