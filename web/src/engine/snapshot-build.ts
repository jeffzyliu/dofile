// The build half of the memory snapshot (scripts/make-snapshot.ts): making it, and what is saved beside it. The page
// does not import this; the restore is snapshot.ts.

import type { PyodideConfig } from "pyodide";

import type { BundleIndex, CreateModule, DsoRecord, SnapshotPy } from "./snapshot.ts";

// Making a snapshot: loadPyodide's options (makeOptions), then the snapshot itself (makeSnapshot). Two JS objects are
// still held after micropip's download of openpyxl (a fetch Response and its arrayBuffer method), and nothing uses them
// again, so the serializer stores them as null.
export const makeOptions = (create: CreateModule): PyodideConfig => ({
  _makeSnapshot: true,
  createPyodideModule: create,
});
export const makeSnapshot = (py: SnapshotPy): Uint8Array => {
  // Pyodide's check insists its loadedPackages object is still {}
  for (const k of Object.keys(py.loadedPackages)) delete py.loadedPackages[k];
  return py.makeMemorySnapshot({ serializer: () => null });
};

/**
 * Zeroes the heap copy of every library Python opened with dlopen, so it compresses to nothing (the snapshot carried
 * each twice: 30 MB, 4.4 MB compressed). Emscripten keeps the bytes in a buffer the library's handle points to (size at
 * handle+32, address at handle+28, path at handle+36); the site-packages bundle holds the same files, and the restore
 * links from the filesystem and never reads the buffers. A buffer that differs from its file is left alone. Every
 * handle is visited, not only the library log's: a library first loaded as another's dependency and then dlopened by
 * Pyodide's package loader (libopenblas) has a second handle with its own copy (6.5 MB raw, 1.3 MB compressed). Call it
 * before makeSnapshot.
 */
export function zeroLibraryCopies(py: SnapshotPy): { zeroed: number; bytes: number; kept: number } {
  const m = py._module;
  let zeroed = 0;
  let bytes = 0;
  let kept = 0;

  for (const key of Object.keys(m.LDSO.loadedLibsByHandle)) {
    const handle = Number(key); // handle 0 is the main module, which has no C struct
    if (!handle) continue;
    const ptr = m.HEAPU32[(handle + 28) >> 2];
    const size = m.HEAPU32[(handle + 32) >> 2];
    if (!ptr || !size) continue;

    const file = m.FS.readFile(m.UTF8ToString(handle + 36, 4096));
    const copy = m.HEAPU8.subarray(ptr, ptr + size);
    let same = file.length === size;
    for (let i = 0; same && i < size; i++) if (file[i] !== copy[i]) same = false;
    if (same) {
      copy.fill(0);
      zeroed++;
      bytes += size;
    } else kept++;
  }
  return { zeroed, bytes, kept };
}

/**
 * Zeroes the heap's free memory so it compresses to nothing: malloc every free block (1 MB down to 16 bytes), zero them
 * all, free them all. Safe because only free memory is written (correct C never reads it; calloc clears its own) and
 * the frees rewrite the allocator's bookkeeping. The heap must not grow, which would enlarge the image, so it runs
 * under the loader's heap cap (malloc then returns 0); the length check after it is a second guard. Call it before
 * makeSnapshot.
 */
export function zeroFreeMemory(py: SnapshotPy): { bytes: number; blocks: number } {
  const m = py._module;
  const len = m.HEAPU8.length;
  const got: [number, number][] = [];
  let bytes = 0;

  m.dofileHeapMax = len;
  try {
    for (let size = 1 << 20; size >= 16; size >>= 1)
      for (;;) {
        const before = m._sbrk(0);
        const p = m._malloc(size);
        if (!p) break;
        if (m._sbrk(0) !== before) {
          m._free(p);
          break;
        }
        got.push([p, size]);
        bytes += size;
      }

    for (const [p, size] of got) m.HEAPU8.fill(0, p, p + size);
    for (const [p] of got) m._free(p);
  } finally {
    delete m.dofileHeapMax;
  }

  if (m.HEAPU8.length !== len) throw new Error(`zeroFreeMemory grew the heap ${len} -> ${m.HEAPU8.length}`);
  return { bytes, blocks: got.length };
}

// Files the bundle leaves out (path relative to site-packages): everything under a folder named `tests` or `test`
// (6.6 MB raw, almost all scipy test data) and type stubs (`*.pyi`, `py.typed`: 1.5 MB). Nothing imports them at run
// time; the Stata cases of `npm run check-snapshot` pass without them. Whole folder names only: `testing`
// (numpy.testing), `latest` and `pytest` stay.
export function isDeadWeight(relPath: string): boolean {
  const parts = relPath.split("/");
  return parts.slice(0, -1).some((d) => d === "tests" || d === "test") || /\.pyi$|(^|\/)py\.typed$/.test(relPath);
}

/** What to save next to the snapshot: the library log and the site-packages tree (an index and one blob). */
export function bundle(
  py: SnapshotPy,
  site: string,
): { dso: DsoRecord[] | undefined; index: BundleIndex; blob: Uint8Array } {
  const files: string[] = [];

  const walk = (dir: string) => {
    for (const name of py.FS.readdir(dir)) {
      if (name === "." || name === "..") continue;
      const full = `${dir}/${name}`;
      const st = py.FS.stat(full);
      if (py.FS.isDir(st.mode)) walk(full);
      else if (py.FS.isFile(st.mode) && !isDeadWeight(full.slice(site.length + 1))) files.push(full);
    }
  };

  walk(site);
  const index: BundleIndex = [];
  const parts: Uint8Array[] = [];
  for (const path of files) {
    const data = py.FS.readFile(path);
    index.push({ path, size: data.length });
    parts.push(data);
  }

  const blob = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    blob.set(p, at);
    at += p.length;
  }
  return { dso: py._module.__dsoLog, index, blob };
}

// The graphics part of a lazy snapshot (docs/lazy-matplotlib.md), unpacked, as one file: the index's length (4
// bytes, little-endian), the index (JSON, a BundleIndex of absolute paths under site-packages), then the files in its
// order.
export function packGraphics(index: BundleIndex, blob: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(index));
  const out = new Uint8Array(4 + head.length + blob.length);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(blob, 4 + head.length);
  return out;
}
