import type { Graph } from "#app/types.ts";
import type { Macros, Matrix, Results, Value } from "#engine/types.ts";

const TITLE_MAX = 1000;

// ---- numbers ----

const dropZero = (s: string) => s.replace(/^(-?)0\./, "$1.");

// beyond these a number is shown in exponent form, as %9.0g would
const BIG = 1e8;
const SMALL = 1e-5;
/** null is a missing value (or an infinity); the extended missings, .a to .z, come as text. */
export function shortValue(v: Value): string {
  if (v === null) return ".";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return ".";
  if (v === 0) return "0";

  const abs = Math.abs(v);

  // 99999999.6 rounds up to exponent form
  const plain = abs >= BIG || abs < SMALL ? "e" : v.toPrecision(8);
  if (plain.includes("e")) {
    const [mantissa, exp] = v.toExponential(7).split("e");
    const m = mantissa.includes(".") ? mantissa.replace(/\.?0+$/, "") : mantissa;
    return `${m}e${exp[0] === "-" ? "-" : "+"}${exp.replace(/^[+-]/, "").padStart(2, "0")}`;
  }
  return dropZero(plain.includes(".") ? plain.replace(/\.?0+$/, "") : plain);
}

export function full(v: Value): string {
  if (v === null) return ".";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return ".";
  return dropZero(String(v));
}

export const sizeLabel = (size: string) => size.replace(/^(\d+)x(\d+)$/, "$1 x $2");

export function matrixTsv(m: { rows: string[]; cols: string[]; data: Value[][] }): string {
  const body = m.rows.map((name, i) => [name, ...m.data[i].map(full)].join("\t"));
  return [["", ...m.cols].join("\t"), ...body].join("\n");
}

export const hasValues = (m: Matrix): m is Exclude<Matrix, { error: string }> => !("error" in m);

// ---- sizes and counts ----

export const count = (n: number) => n.toLocaleString("en-US");

// ---- Browse: a long cell ----

export const CELL_MAX = 60;

/** A strL can be thousands of characters, with line breaks. */
export function cutCell(value: string): { text: string; cut: boolean; title: string } {
  const lines = value.includes("\n") || value.includes("\r");
  const flat = lines ? value.replace(/\r\n|\r|\n/g, "↵ ") : value;
  const long = flat.length > CELL_MAX;
  return {
    text: long ? `${flat.slice(0, CELL_MAX - 1)}…` : flat,
    cut: long || lines,
    title: value.length > TITLE_MAX ? `${value.slice(0, TITLE_MAX)}…` : value,
  };
}

// ---- graphs ----

export const graphSubject = (g: Graph) => g.command || g.path || null;

export function graphCounter(g: Graph, all: Graph[]) {
  // of the newest graph's number, not of the count: old graphs are dropped
  return `graph ${g.n} of ${Math.max(g.n, ...all.map((x) => x.n))}`;
}

export function graphTitle(g: Graph, all: Graph[]) {
  const subject = graphSubject(g);
  return subject ? `${graphCounter(g, all)} · ${subject}` : graphCounter(g, all);
}

/** A loop draws several graphs from one command, so then each says its number. */
export function graphAlt(g: Graph, all: Graph[]): string {
  const subject = graphSubject(g);
  if (!subject) return `Graph ${g.n}`;
  const shared = all.some((x) => x.n !== g.n && graphSubject(x) === subject);
  return shared ? `Graph ${g.n}: ${subject}` : `Graph: ${subject}`;
}

export function graphOpenName(g: Graph, all: Graph[]): string {
  const subject = graphSubject(g);
  if (!subject) return `Open graph ${g.n} full size`;
  const shared = all.some((x) => x.n !== g.n && graphSubject(x) === subject);
  return `Open graph${shared ? ` ${g.n}` : ""} full size: ${subject}`;
}

// ---- Results: sections and groups ----

export interface ResultRow {
  key: string;
  name: string;
  value: Value; // for a matrix, its size: "1x3"
  matrix?: string; // the name to ask the engine for: e(b)
}
export interface ResultGroup {
  id: string;
  title: string;
  note: string;
  open: boolean; // until the visitor folds or unfolds it
  rows: ResultRow[];
}
export interface ResultSection {
  id: "e" | "r" | "m";
  title: string;
  changed: boolean;
  groups: ResultGroup[];
}

export function sections(results: Results | null, macros: Macros | null): ResultSection[] {
  const out: ResultSection[] = [];
  const eScalars = results ? Object.keys(results.e.scalars).length : 0;
  for (const id of ["e", "r"] as const) {
    const set = results?.[id];
    if (!results || !set) continue;

    const groups: ResultGroup[] = [];

    const add = (kind: "scalars" | "macros" | "matrices", title: string, open: boolean) => {
      const names = Object.keys(set[kind]);
      if (!names.length) return;
      const rows = names.map((n): ResultRow => {
        const name = `${id}(${n})`;
        const value = kind === "matrices" ? set.matrices[n] : kind === "macros" ? set.macros[n] : set.scalars[n];
        return { key: name, name, value, ...(kind === "matrices" ? { matrix: name } : {}) };
      });
      groups.push({ id: `${id}.${kind}`, title, note: String(rows.length), open, rows });
    };

    // r()'s start open only when e() has none, so that `summarize` alone shows its numbers
    add("scalars", "Scalars", id === "e" || eScalars === 0);
    add("macros", "Macros", false);
    add("matrices", "Matrices", false);
    if (!groups.length) continue;

    const cmd = id === "e" ? set.macros.cmd : undefined;
    out.push({
      id,
      title: cmd ? `e() · ${cmd}` : `${id}()`,
      changed: id === "e" ? results.e_changed : results.r_changed,
      groups,
    });
  }

  if (macros) {
    const locals = Object.entries(macros.locals);
    // globals the engine presets, which still have their preset value
    const system = new Set(macros.system_globals);
    const globals = Object.entries(macros.globals)
      .filter(([n]) => !system.has(n))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    if (out.length || locals.length || globals.length) {
      const groups: ResultGroup[] = [];

      if (locals.length)
        groups.push({
          id: "m.locals",
          title: "Locals",
          note: String(locals.length),
          open: true,
          rows: locals.map(([n, v]) => ({ key: `local ${n}`, name: `\`${n}'`, value: v })),
        });

      if (globals.length)
        groups.push({
          id: "m.globals",
          title: "Globals",
          note: String(globals.length),
          open: false,
          rows: globals.map(([n, v]) => ({ key: `global ${n}`, name: `$${n}`, value: v })),
        });

      if (groups.length) out.push({ id: "m", title: "Locals and globals", changed: false, groups });
    }
  }
  return out;
}

export const copiedNote = (row: ResultRow) => `Copied ${row.name}`;
