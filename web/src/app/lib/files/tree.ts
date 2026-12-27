import type { FileInfo } from "#app/types.ts";

import { count } from "#app/lib/output/format.ts";
import { CONTROL } from "#stata/quote.ts";

const byName = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) || (a < b ? -1 : 1);

export interface Row {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  size: number;
  expanded?: boolean; // folders only
  isEmpty: boolean; // a folder with nothing in it
  position: number; // among its siblings, 1-based
  siblingCount: number; // itself too
}

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
export function folderOrAbove(dir: string, files: readonly FileInfo[]): string {
  // a folder may have no record of its own, only files under it
  const isFolder = (d: string) => files.some((f) => f.path.startsWith(`${d}/`) || (f.path === d && f.dir));
  for (let d = dir; d; d = parentOf(d)) if (isFolder(d)) return d;
  return "";
}
export const extOf = (path: string) => {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
};
export const isDoFile = (path: string) => [".do", ".ado"].includes(extOf(path));

export function treeRows(files: FileInfo[], folded: ReadonlySet<string> = new Set()): Row[] {
  const infos = new Map<string, FileInfo>();
  for (const f of files) {
    infos.set(f.path, f);
    for (let p = parentOf(f.path); p && !infos.has(p); p = parentOf(p))
      infos.set(p, { path: p, dir: true, size: 0, mtime: 0 });
  }

  const children = new Map<string, FileInfo[]>();
  for (const f of infos.values()) {
    const parent = parentOf(f.path);
    children.set(parent, [...(children.get(parent) ?? []), f]);
  }

  const rows: Row[] = [];

  const walk = (dir: string, depth: number) => {
    const here = (children.get(dir) ?? []).sort(
      (a, b) => Number(b.dir) - Number(a.dir) || byName(baseName(a.path), baseName(b.path)),
    );
    for (const [i, f] of here.entries()) {
      const row: Row = {
        path: f.path,
        name: baseName(f.path),
        depth,
        dir: f.dir,
        size: f.size,
        isEmpty: f.dir && !children.has(f.path),
        position: i + 1,
        siblingCount: here.length,
      };
      if (f.dir) row.expanded = !folded.has(f.path);
      rows.push(row);
      if (f.dir && row.expanded) walk(f.path, depth + 1);
    }
  };

  walk("", 0);
  return rows;
}

export function freePath(dir: string, name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; ; n++) {
    const candidate = joinPath(dir, n === 1 ? name : `${stem}-${n}${ext}`);
    if (!used.has(candidate)) return candidate;
  }
}

/** `self`: the path being renamed, which may keep its name. */
export function nameProblem(name: string, dir: string, taken: Iterable<string>, self?: string): string | null {
  if (name.trim() === "") return "Enter a name.";
  if (name.includes("/") || name.includes("\\")) return "A name can't contain / or \\.";
  if (CONTROL.test(name)) return "A name can't contain a line break.";
  if (name === "." || name === "..") return "That name isn't allowed.";
  if (!dir && name === ".dofile") return "That name is dofile's own.";
  const path = joinPath(dir, name);
  for (const t of taken) if (t === path && t !== self) return `${name} already exists here.`;
  return null;
}

/** `name` may be a path ("sub/x.do"): the store makes the folders. */
export function newPathProblem(name: string, dir: string, files: readonly FileInfo[]): string | null {
  const parts = name.split("/");
  let folder = dir;
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    const problem =
      part === ".."
        ? "A name can't go up a folder (..)."
        : part === "."
          ? "A name can't be a dot (.)."
          : nameProblem(part, folder, last ? files.map((f) => f.path) : []);
    if (problem) return problem;
    folder = joinPath(folder, part);
    if (!last && files.some((f) => f.path === folder && !f.dir)) return `${part} is a file, not a folder.`;
  }
  return null;
}

export function tabLabels(paths: string[]): string[] {
  const uses = new Map<string, number>();
  for (const p of paths) uses.set(baseName(p), (uses.get(baseName(p)) ?? 0) + 1);
  return paths.map((p) => {
    const name = baseName(p);
    return (uses.get(name) ?? 0) > 1 && parentOf(p) ? `${name} · ${parentOf(p)}` : name;
  });
}

export function rowCountText(text: string): string {
  const n = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== "").length;
  return `${count(n)} ${n === 1 ? "row" : "rows"}`;
}

export const shortDate = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
