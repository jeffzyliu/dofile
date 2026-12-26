// Needs the network: micropip fetches openpyxl from PyPI. The SNAPSHOT_ settings are in build-id.ts, knobs().
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";

import { loadPyodide } from "pyodide";

import type { BundleIndex, SnapshotPy } from "#engine/snapshot.ts";
import { patchAsm, unpackWasm } from "#engine/snapshot.ts";
import {
  bundle,
  makeOptions,
  makeSnapshot,
  packGraphics,
  zeroFreeMemory,
  zeroLibraryCopies,
} from "#engine/snapshot-build.ts";

import { inputs, knobs } from "./build-id.ts";
import { installEngine } from "./install-engine.ts";

const here = new URL("..", import.meta.url);
const OUT = process.env.SNAPSHOT_OUT
  ? `${process.env.SNAPSHOT_OUT.replace(/\/*$/, "")}/`
  : fileURLToPath(new URL("public/snapshot/", here));

// PYTHONOPTIMIZE=2: a smaller heap, with no docstrings or asserts. It is part of the heap, so it also holds after the
// restore.
const settings = knobs();
const stripDocs = settings.optimize === 2;

const record = inputs();

// Matplotlib and what only it needs stay out of the heap, in a third file that the page fetches after the start files
// (docs/lazy-matplotlib.md).
const noMpl = settings.noMpl;
const pyodideDir = new URL("node_modules/pyodide/", here);

const t0 = performance.now();
const lap = (what: string) => console.log(`${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${what}`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const patched = `${OUT}pyodide.asm.patched.mjs`;
writeFileSync(
  patched,
  patchAsm(readFileSync(new URL("pyodide.asm.mjs", pyodideDir), "utf8"), {
    noTrampoline: !settings.trampoline,
  }),
);
const create = (await import(patched)).default;

const py = (await loadPyodide({
  ...makeOptions(create),
  ...(stripDocs ? { env: { PYTHONOPTIMIZE: "2" } } : {}),
})) as SnapshotPy;
lap(
  `Pyodide started${stripDocs ? ` (docstrings and asserts stripped: sys.flags.optimize = ${py.runPython("import sys; sys.flags.optimize")})` : ""}`,
);
const mplParts = [
  "matplotlib",
  "pillow",
  "kiwisolver",
  "fonttools",
  "contourpy",
  "cycler",
  "pyparsing",
  "python-dateutil",
  "pytz",
  "six",
];

await installEngine(py, { mock: noMpl ? mplParts : [] });
lap("dofile and its dependencies installed");

if (noMpl) {
  // the distributions that only matplotlib needs, removed before the imports, because openpyxl imports pillow when it
  // finds it (browser.py, _keep_pictures, gives it back later)
  const dropped = py.runPython(`
import sys, os, shutil, json, importlib.metadata as md, re
drop = ${JSON.stringify(mplParts)}
norm = lambda n: re.sub(r"[-_.]+", "-", n).lower()
dists = {norm(d.metadata["Name"]): d for d in md.distributions()}
needed_by = {}
for name, d in dists.items():
    if name in drop: continue
    for r in d.requires or []:
        r = norm(re.split(r"[ ;<>=!~\\[(]", r.strip())[0])
        if r in drop and ";" not in r: needed_by.setdefault(r, []).append(name)
site = "/lib/python3.14/site-packages"
removed = {}
for name in drop:
    d = dists.get(name)
    if d is None: continue
    size = 0
    tops = set()
    for f in d.files or []:
        p = str(d.locate_file(f))
        if os.path.isfile(p): size += os.path.getsize(p); os.remove(p)
        tops.add(str(f).split("/")[0])
    for t in tops:
        shutil.rmtree(f"{site}/{t}", ignore_errors=True)
        if os.path.isfile(f"{site}/{t}"): os.remove(f"{site}/{t}")
    removed[name] = size
json.dumps({"removed": removed, "needed_by_others": needed_by})
`);
  console.log(dropped);
}

// A program is run too, in a throwaway engine, to load the modules that are imported lazily: one imported after the
// restore has to be linked again.
await py.runPythonAsync(`
import numpy, scipy.stats, scipy.optimize, scipy.linalg, openpyxl, xlrd, xlwt, pyreadstat
${noMpl ? "" : 'import matplotlib; matplotlib.use("agg"); import matplotlib.pyplot'}
import os
os.makedirs("/work", exist_ok=True)
from dofile.engine import Engine
e = Engine("/work")
e.run("clear\\nset obs 60\\ngen x = _n\\ngen y = 3*x + mod(_n, 7)\\nregress y x, robust${noMpl ? "" : "\\nscatter y x"}", images=True)
del e
import dofile.browser
# matplotlib keeps drawn-with fonts open (an FT2Font reads its file through a file descriptor); descriptors are not part
# of a snapshot, so a restored font would fail to read ("Bad file descriptor") and its text would be missing. Drop them.
${
  noMpl
    ? ""
    : `import matplotlib.pyplot as plt
plt.close("all")
from matplotlib import font_manager
font_manager._get_font.cache_clear()   # the lru_cache under get_font (matplotlib 3.10)
`
}# micropip keeps a fetch Response alive, which a snapshot can't hold
import sys, gc
for m in [m for m in sys.modules if m == "micropip" or m.startswith("micropip.")]: del sys.modules[m]${
  noMpl
    ? `
# the mock packages' import finder (micropip.add_mock_package) would otherwise stay in the heap and answer "import matplotlib"
# with an empty stand-in module, hiding the real files that the graphics part writes later
sys.meta_path[:] = [f for f in sys.meta_path if not type(f).__module__.startswith("micropip")]
if [p for p in sys.path if "micropip" in p]: raise AssertionError(sys.path)  # not assert: PYTHONOPTIMIZE=2 drops it`
    : ""
}
del micropip
gc.collect()
`);
lap("imports done, program run");
if (noMpl) {
  // loadPackage may have linked libraries before the removal, and their files are gone
  const log = py._module.__dsoLog!;
  const gone = log.filter((r) => !py._module.FS.analyzePath(r.libName).exists);
  console.log(
    `dso log: ${gone.length} of ${log.length} entries point at removed files: ${gone.map((r) => r.libName).join(", ")}`,
  );
  py._module.__dsoLog = log.filter((r) => !gone.includes(r));

  const bad = py
    .runPython(`
import sys
[m for m in sys.modules if m.split(".")[0] in {"matplotlib", "PIL", "kiwisolver", "fontTools", "contourpy", "cycler", "pyparsing", "dateutil", "pytz", "six", "mpl_toolkits", "pylab"}]
`)
    .toJs();
  if (bad.length) throw new Error(`a matplotlib part is in the heap: ${bad.slice(0, 5)}`);
}

const saved = bundle(py, "/lib/python3.14/site-packages");

const copies = zeroLibraryCopies(py);
lap(
  `zeroed ${copies.zeroed} copies of native libraries in the heap (${(copies.bytes / 1e6).toFixed(1)} MB; ${copies.kept} left as they were)`,
);

const free = zeroFreeMemory(py);
lap(`zeroed ${(free.bytes / 1e6).toFixed(1)} MB of free memory in the heap (${free.blocks} blocks)`);

const heap = makeSnapshot(py);
lap(
  `snapshot ${(heap.length / 1e6).toFixed(0)} MB, ${saved.index.length} files ${(saved.blob.length / 1e6).toFixed(0)} MB, ${saved.dso!.length} libraries`,
);

// The files end in .bin, not .br: servers send a .br file with Content-Encoding: br, so the browser would decode it and
// the cache would hold 229 MB. Quality 11 takes about 3 minutes; 5 takes seconds, and is about 25% bigger.
const quality = settings.quality;
const brotliCompress = promisify(zlib.brotliCompress);
const compress = (data: Uint8Array) =>
  brotliCompress(data, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });
const [heapBr, bundleBr] = await Promise.all([compress(heap), compress(saved.blob)]);
lap(
  `compressed with brotli quality ${quality}: snapshot ${(heapBr.length / 1e6).toFixed(1)} MB, bundle ${(bundleBr.length / 1e6).toFixed(1)} MB`,
);

// decoded with the page's own decoder, so that a bad build fails here and not in a visitor's browser
const brotli = createRequire(import.meta.url)("brotli-wasm");
const unpacked: [string, Uint8Array, Uint8Array][] = [
  ["snapshot", heapBr, heap],
  ["bundle", bundleBr, saved.blob],
];
for (const [name, packed, original] of unpacked) {
  const back = unpackWasm(brotli, new Uint8Array(packed), original.length);
  if (
    Buffer.compare(
      Buffer.from(back.buffer, back.byteOffset, back.length),
      Buffer.from(original.buffer, original.byteOffset, original.length),
    ) !== 0
  ) {
    throw new Error(`the decoded ${name} differs from the original`);
  }
}
lap("decoded again with brotli-wasm: identical");

// A second, fresh Pyodide, with matplotlib. The modules that a few graphs import are compiled here, because compiling
// was 2/3 of a first plot. The .pyc files are unchecked-hash, and opt-2 when docstrings are stripped: the names the
// page's Python looks for.
let graphics = null;
if (noMpl) {
  const py2 = await loadPyodide({ ...(stripDocs ? { env: { PYTHONOPTIMIZE: "2" } } : {}) });
  await installEngine(py2);
  const listed = JSON.parse(
    py2.runPython(`
import importlib.metadata as md, os, re, json, py_compile, sys
norm = lambda n: re.sub(r"[-_.]+", "-", n).lower()
# packaging too: matplotlib imports it, and with matplotlib mocked the core never installed it
drop = ${JSON.stringify([...mplParts, "packaging"])}
os.makedirs("/work", exist_ok=True)
from dofile.engine import Engine
r = Engine("/work").run("clear\\nset obs 60\\ngen x = _n\\ngen y = 3*x + mod(_n, 7)\\nscatter y x, title(t)\\nhistogram y\\ntwoway line y x\\ngraph bar y, over(x)\\ngraph export /work/g.png, replace", images=True)
if not (r.rc == 0 and len(r.images) == 4): raise AssertionError((r.rc, len(r.images), r.log[-500:]))  # not assert: PYTHONOPTIMIZE=2 drops it
used = {os.path.normpath(m.__file__) for m in list(sys.modules.values()) if getattr(m, "__file__", None)}
files, pyc = set(), 0
for d in md.distributions():
    if norm(d.metadata["Name"]) not in drop: continue
    for f in d.files or []:
        p = os.path.normpath(str(d.locate_file(f)))
        if os.path.isfile(p) and "/__pycache__/" not in p: files.add(p)
for p in sorted(files):
    if not p.endswith(".py") or p not in used: continue
    try:
        c = py_compile.compile(p, doraise=True, invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
    except py_compile.PyCompileError:
        continue
    files.add(c); pyc += os.path.getsize(c)
# what the page's worker imports once the part is written and the engine is idle (browser.py, warm_graphics), in the order
# these graphs imported it: the part's modules and the engine's graphics modules that the core heap does not hold
tops = {"matplotlib", "mpl_toolkits", "PIL", "kiwisolver", "fontTools", "contourpy", "cycler", "pyparsing", "dateutil", "pytz", "six", "packaging"}
warm = [n for n in list(sys.modules) if n.split(".")[0] in tops or n.startswith("dofile._vendor.opendta.graphics.render")]
site = "/lib/python3.14/site-packages"
with open(f"{site}/_dofile_graphics_warm.txt", "w") as fh: fh.write("\\n".join(warm))
files.add(f"{site}/_dofile_graphics_warm.txt")
# (no font list file: Pyodide's matplotlib writes none and builds its list at import, which the warm-up does in the background)
json.dumps({"files": sorted(files), "pyc": pyc, "warm": len(warm)})
`),
  );

  const index: BundleIndex = listed.files.map((path: string) => ({ path, size: py2.FS.stat(path).size }));
  const blob = new Uint8Array(index.reduce((n, f) => n + f.size, 0));
  let at = 0;
  for (const { path } of index) {
    const data = py2.FS.readFile(path);
    blob.set(data, at);
    at += data.length;
  }

  const raw = packGraphics(index, blob);
  const packed = await compress(raw);
  const back = unpackWasm(brotli, new Uint8Array(packed), raw.length);
  if (Buffer.compare(Buffer.from(back), Buffer.from(raw)) !== 0) throw new Error("the decoded graphics part differs");

  graphics = { name: "graphics.brotli.bin", raw: raw.length, size: packed.length, packed };
  lap(
    `graphics part: ${index.length} files (${(listed.pyc / 1e6).toFixed(1)} MB of .pyc, ${listed.warm} modules to warm), ${(raw.length / 1e6).toFixed(1)} MB, ` +
      `${(packed.length / 1e6).toFixed(2)} MB compressed`,
  );
}

writeFileSync(`${OUT}heap.brotli.bin`, heapBr);
if (graphics) writeFileSync(`${OUT}${graphics.name}`, graphics.packed);
writeFileSync(`${OUT}site-packages.brotli.bin`, bundleBr);
writeFileSync(`${OUT}dso.json`, JSON.stringify(saved.dso));
writeFileSync(`${OUT}files.json`, JSON.stringify(saved.index));
writeFileSync(
  `${OUT}manifest.json`,
  JSON.stringify({
    ...record,
    built: Date.now(),
    ...settings,
    files: {
      snapshot: { name: "heap.brotli.bin", raw: heap.length, size: heapBr.length },
      bundle: { name: "site-packages.brotli.bin", raw: saved.blob.length, size: bundleBr.length },
      ...(graphics && { graphics: { name: graphics.name, raw: graphics.raw, size: graphics.size } }),
    },
  }),
);
lap(`written to ${OUT} (${((heapBr.length + bundleBr.length) / 1e6).toFixed(1)} MB compressed)`);
