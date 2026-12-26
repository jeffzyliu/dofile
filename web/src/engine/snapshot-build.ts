import type { PyodideConfig } from "pyodide";

import type { BundleIndex, CreateModule, DsoRecord, SnapshotPy } from "./snapshot.ts";

export const makeOptions = (create: CreateModule): PyodideConfig => ({
  _makeSnapshot: true,
  createPyodideModule: create,
});
export const makeSnapshot = (py: SnapshotPy): Uint8Array => {
  // Pyodide refuses to make a snapshot unless this object is empty
  for (const k of Object.keys(py.loadedPackages)) delete py.loadedPackages[k];
  // Python still holds two JS objects of its openpyxl download, which nothing uses again
  return py.makeMemorySnapshot({ serializer: () => null });
};

/**
 * Emscripten keeps a copy of each library's file in the heap, which the restore never reads. Zeroed, the copies
 * compress to nothing (they were 4.4 MB). It goes through the handles, not the library log: a library opened twice
 * (libopenblas) has a second handle, with a copy of its own.
 */
export function zeroLibraryCopies(py: SnapshotPy): { zeroed: number; bytes: number; kept: number } {
  const m = py._module;
  let zeroed = 0;
  let bytes = 0;
  let kept = 0;

  for (const key of Object.keys(m.LDSO.loadedLibsByHandle)) {
    const handle = Number(key); // 0 is the main module
    if (!handle) continue;
    // a C struct: the copy's address, its size (+32) and its path (+36)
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
    } else {
      kept++;
    }
  }
  return { zeroed, bytes, kept };
}

/**
 * Takes every free block with malloc, zeroes it and gives it back, so that free memory compresses to nothing. The heap
 * is capped meanwhile, as growing it would make the snapshot bigger.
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
        // not a free block: malloc took new memory at the end of the heap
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

// test data and type stubs (8 MB), which nothing imports; whole folder names only, as numpy.testing must stay
export function isDeadWeight(relPath: string): boolean {
  const parts = relPath.split("/");
  return parts.slice(0, -1).some((d) => d === "tests" || d === "test") || /\.pyi$|(^|\/)py\.typed$/.test(relPath);
}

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
      if (py.FS.isDir(st.mode)) {
        walk(full);
      } else if (py.FS.isFile(st.mode) && !isDeadWeight(full.slice(site.length + 1))) {
        files.push(full);
      }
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

// the length of the index (4 bytes), the index as JSON, then the files in its order
export function packGraphics(index: BundleIndex, blob: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(index));
  const out = new Uint8Array(4 + head.length + blob.length);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(blob, 4 + head.length);
  return out;
}
