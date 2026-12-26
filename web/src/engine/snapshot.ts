// Starting Python and importing numpy, scipy and dofile takes seconds and comes out the same every time. So the build
// does it once and saves the whole of Python's memory, the heap. The page copies that back, and Python goes on from
// there with everything imported.
//
// The compiled libraries (numpy's and scipy's C code) are the hard part: they are linked into WebAssembly's function
// table, which the heap does not include. So the build logs where each library was, and the restore links it again at
// the same address, without its initialisation, whose effects are already in the heap. Pyodide's loader cannot do that;
// the text replacements below teach it. More: docs/pyodide-snapshot.md.

import type { BrotliWasmType } from "brotli-wasm";
import type { PyodideAPI, PyodideConfig } from "pyodide";

import type { SnapshotFile } from "./types.ts";

type PyodideModule = Awaited<ReturnType<NonNullable<PyodideConfig["createPyodideModule"]>>>;

const ALLOC =
  "var memoryBase=metadata.memorySize?alignMemory(getMemory(metadata.memorySize+memAlign),memAlign):0;" +
  "var tableBase=metadata.tableSize?wasmTable.length:0;";
const ALLOC_PATCHED =
  "var __rec=Module.__dsoReplay&&Module.__dsoReplay.find(r=>!r.used&&r.libName===libName);" +
  "var memoryBase=__rec?(__rec.used=true,__rec.memoryBase):(metadata.memorySize?alignMemory(getMemory(metadata.memorySize+memAlign),memAlign):0);" +
  "var tableBase=metadata.tableSize?wasmTable.length:0;" +
  "if(__rec&&metadata.tableSize){if(tableBase>__rec.tableBase)console.warn('table drift',libName,tableBase,__rec.tableBase);" +
  "while(wasmTable.length<__rec.tableBase)wasmTable.grow(1);tableBase=wasmTable.length}" +
  "(Module.__dsoLog||=[]).push({libName,handle,memoryBase,memorySize:metadata.memorySize,tableBase," +
  "global:flags.global,nodelete:flags.nodelete,allowUndefined:flags.allowUndefined});";
const SKIPS = [
  [
    'var applyRelocs=moduleExports["__wasm_apply_data_relocs"];if(applyRelocs){',
    'var applyRelocs=moduleExports["__wasm_apply_data_relocs"];if(applyRelocs&&!__rec){',
  ],
  [
    'var init=moduleExports["__wasm_call_ctors"];if(init){',
    'var init=moduleExports["__wasm_call_ctors"];if(init&&!__rec){',
  ],
];

// Pyodide's WebAssembly memory takes no maximum from us, so this caps what malloc may grow it to. A big allocation then
// fails inside Python (MemoryError) instead of the browser killing the tab, as iOS does. The restore's own growMemory()
// is not capped.
const HEAP_MAX_PATCH = ["getHeapMax=()=>4294901760", 'getHeapMax=()=>Module["dofileHeapMax"]??4294901760'] as const;

function replaceAll(src: string, pairs: readonly (readonly string[])[]): string {
  for (const [from, to] of pairs) {
    if (!src.includes(from))
      throw snapshotError("pyodide.asm.mjs is not the version the snapshot patch was written for");
    src = src.replace(from, to);
  }
  return src;
}

const snapshotError = (message: string) => Object.assign(new Error(message), { name: "SnapshotError" });
const tooLarge = (rawSize: number) =>
  snapshotError(`snapshot: the decompressed data is larger than the ${rawSize} bytes expected`);
const truncated = (at: number, rawSize: number) =>
  snapshotError(`snapshot: decompressed ${at} bytes of ${rawSize} expected (a truncated or damaged file)`);
const wrongSize = (got: number, size: number) =>
  snapshotError(`snapshot: a file is ${got} bytes, the manifest says ${size}; run \`npm run snapshot\` again`);

function writeFiles(
  fs: { mkdirTree(path: string): void; writeFile(path: string, data: Uint8Array): void },
  index: BundleIndex,
  blob: Uint8Array,
) {
  let at = 0;
  for (const { path, size } of index) {
    fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    fs.writeFile(path, blob.subarray(at, at + size));
    at += size;
  }
}

// At start Pyodide puts the address of a trampoline function into the heap, except on iOS, where it writes 0. A
// snapshot made with the address fails on an iPhone ("call_indirect to a signature that does not match"), so every
// browser is treated as iOS. The build and the restore must use the same patched loader.
const NO_TRAMPOLINE = ["let isIOS=globalThis.navigator&&(", "let isIOS=true||globalThis.navigator&&("];

// The browser will not store anything (full, blocked, private mode), and the engine can start without. Any other Cache
// error is a bug.
const STORAGE_REFUSALS = new Set([
  "QuotaExceededError",
  "SecurityError",
  "NotAllowedError",
  "NoCacheAPI",
  "UnknownError", // Chrome's damaged cache storage
]);

export interface DsoRecord {
  libName: string;
  handle: number;
  memoryBase: number;
  memorySize: number;
  tableBase: number;
  global: boolean;
  nodelete: boolean;
  allowUndefined: boolean;
}
/** Adds what Pyodide's types leave out, and the library log (`__dso...`) of the patched loader. */
export type AsmModule = PyodideModule & {
  growMemory(size: number): void;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _sbrk(increment: number): number;
  dofileHeapMax?: number;
  loadDynamicLibrary(
    name: string,
    flags: { global: boolean; nodelete: boolean; allowUndefined: boolean },
    localScope: object | null,
  ): unknown;
  LDSO: PyodideModule["LDSO"] & { loadedLibsByHandle: Record<number, unknown> };
  __dsoLog?: DsoRecord[];
  __dsoReplay?: (DsoRecord & { used?: boolean })[] | null;
};
export type SnapshotPy = PyodideAPI & { _module: AsmModule };
export type CreateModule = (
  settings: Parameters<NonNullable<PyodideConfig["createPyodideModule"]>>[0],
) => Promise<AsmModule>;
export type BundleIndex = { path: string; size: number }[];

export const patchHeapMax = (src: string): string => replaceAll(src, [HEAP_MAX_PATCH]);

export const withHeapCap =
  (create: CreateModule, bytes: number): CreateModule =>
  (cfg) =>
    create(Object.assign(cfg, { dofileHeapMax: bytes }));

export function patchAsm(src: string, { noTrampoline = false } = {}): string {
  return replaceAll(src, [[ALLOC, ALLOC_PATCHED], ...SKIPS, HEAP_MAX_PATCH, ...(noTrampoline ? [NO_TRAMPOLINE] : [])]);
}
export const isStorageRefusal = (e: any): boolean => STORAGE_REFUSALS.has(e?.name);

/** Also deletes the Caches of other builds. */
export async function openCache(caches: CacheStorage, built: number): Promise<Cache> {
  const name = `dofile-snapshot-${built}`;
  for (const other of await caches.keys())
    if (other.startsWith("dofile-snapshot-") && other !== name) await caches.delete(other);
  return caches.open(name);
}

export function writeGraphics(py: PyodideAPI, raw: Uint8Array): number {
  const n = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0, true);
  const index: BundleIndex = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + n)));
  const at = 4 + n;
  if (at + index.reduce((s, f) => s + f.size, 0) !== raw.length)
    throw snapshotError("snapshot: the graphics part's files do not add up to its size");
  writeFiles(py.FS, index, raw.subarray(at));
  py.runPython("import importlib; importlib.invalidate_caches()");
  return index.length;
}

export function restoreOptions(
  create: CreateModule,
  { heap, dso, index, blob }: { heap: Uint8Array; dso: DsoRecord[]; index: BundleIndex; blob: Uint8Array },
  lap: (name: string) => void = () => {},
): PyodideConfig {
  // a short header, then the memory image; the second word says where the image starts
  const e = new Uint32Array(heap.buffer, heap.byteOffset, 3);
  const image = heap.length - e[1];

  const createPyodideModule = async (cfg: Parameters<CreateModule>[0]) => {
    const m = await create(cfg);
    lap("start the wasm module");
    // the image is larger than the heap Pyodide starts with
    m.growMemory(image);
    writeFiles(m.FS, index, blob);
    lap("write site-packages");

    // malloc knows nothing of the recorded addresses, so the whole span is reserved before a library allocates in it
    const lo = Math.min(...dso.map((r) => r.memoryBase));
    const hi = Math.max(...dso.map((r) => r.memoryBase + r.memorySize));
    const reserved = m._malloc(hi);
    if (reserved > lo) throw snapshotError(`snapshot: cannot reserve ${lo}..${hi}, malloc returned ${reserved}`);
    m.__dsoReplay = dso.map((r) => ({ ...r }));

    // Without a scope object of its own ({}), a local library later fails with "Dynamic linking error: cannot resolve
    // symbol" (scipy's LAPACK wrapper needs dsytrf_).
    for (const r of dso)
      m.loadDynamicLibrary(
        r.libName,
        { global: r.global, nodelete: r.nodelete, allowUndefined: r.allowUndefined },
        r.global ? null : {},
      );

    // Python kept the handle of each library in its memory, and still looks symbols up through it
    for (const r of dso) if (r.handle) m.LDSO.loadedLibsByHandle[r.handle] = m.LDSO.loadedLibsByName[r.libName];

    m.__dsoReplay = null;
    m.__dsoLog = [];
    lap(`re-link ${dso.length} libraries`);
    return m;
  };
  return { _loadSnapshot: heap, createPyodideModule, _snapshotDeserializer: () => null };
}

// ---- compressed files ----

// Compressed by us and not with Content-Encoding, so that the Cache keeps 46 MB and not 229.

export function unpackWasm(
  brotli: BrotliWasmType,
  input: Uint8Array,
  rawSize: number,
  steps: { inStep?: number; outStep?: number } = {},
): Uint8Array {
  const it = unpackWasmSteps(brotli, input, rawSize, steps);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/**
 * In steps, because unpacking at once would hold the output twice, and because a run can start, or a Break be taken,
 * between two steps. Yields the bytes unpacked so far.
 */
export function* unpackWasmSteps(
  brotli: BrotliWasmType,
  input: Uint8Array,
  rawSize: number,
  { inStep = 2 << 20, outStep = 4 << 20 } = {},
): Generator<number, Uint8Array, void> {
  const out = new Uint8Array(rawSize);
  const stream = new brotli.DecompressStream();
  const Code = brotli.BrotliStreamResultCode;
  let at = 0;
  let code: number | undefined;

  for (let inAt = 0; inAt < input.length || code === undefined; inAt += inStep) {
    const chunk = input.subarray(inAt, inAt + inStep);
    let used = 0;
    do {
      const r = stream.decompress(chunk.subarray(used), outStep);
      if (at + r.buf.length > rawSize) throw tooLarge(rawSize);
      out.set(r.buf, at);
      at += r.buf.length;
      used += r.input_offset;
      code = r.code;
    } while (code === Code.NeedsMoreOutput);

    if (code !== Code.NeedsMoreInput && code !== Code.ResultSuccess)
      throw snapshotError(`snapshot: brotli decompression failed (code ${code})`);
    if (inAt + inStep < input.length) yield at;
  }

  if (code !== Code.ResultSuccess || at !== rawSize) throw truncated(at, rawSize);
  return out;
}

// worth asking: brotli-wasm took 25 s on an iPhone
export function hasNativeBrotli() {
  try {
    new DecompressionStream("brotli" as CompressionFormat);
    return true;
  } catch {
    return false;
  }
}

export async function unpackNative(input: Uint8Array<ArrayBuffer>, rawSize: number): Promise<Uint8Array> {
  const out = new Uint8Array(rawSize);
  const reader = new Blob([input])
    .stream()
    .pipeThrough(new DecompressionStream("brotli" as CompressionFormat))
    .getReader();

  let at = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    if (at + r.value.length > rawSize) throw tooLarge(rawSize);
    out.set(r.value, at);
    at += r.value.length;
  }

  if (at !== rawSize) throw truncated(at, rawSize);
  return out;
}

// `raw` bytes are unpacked already: some hosts add a Content-Encoding of their own, which the browser has undone
export function unpack(
  brotli: BrotliWasmType,
  bytes: Uint8Array,
  file: Pick<SnapshotFile, "raw" | "size">,
): Uint8Array {
  if (bytes.length === file.raw) return bytes;
  if (bytes.length !== file.size) throw wrongSize(bytes.length, file.size);
  return unpackWasm(brotli, bytes, file.raw);
}

export function* unpackSteps(
  brotli: BrotliWasmType,
  bytes: Uint8Array,
  file: Pick<SnapshotFile, "raw" | "size">,
  inStep: number,
): Generator<number, Uint8Array, void> {
  if (bytes.length === file.raw) return bytes;
  if (bytes.length !== file.size) throw wrongSize(bytes.length, file.size);
  return yield* unpackWasmSteps(brotli, bytes, file.raw, { inStep });
}

export async function unpackAsync(
  brotli: BrotliWasmType,
  bytes: Uint8Array<ArrayBuffer>,
  file: Pick<SnapshotFile, "raw" | "size">,
  native: boolean,
): Promise<[Uint8Array, "native" | "wasm" | "none"]> {
  if (native && bytes.length === file.size && bytes.length !== file.raw) {
    try {
      return [await unpackNative(bytes, file.raw), "native"];
    } catch (e: any) {
      console.warn(`[dofile] native brotli failed (${e?.message ?? e}); using brotli-wasm`);
    }
  }
  return [unpack(brotli, bytes, file), bytes.length === file.raw ? "none" : "wasm"];
}
