import { joinPath } from "#app/lib/files/tree.ts";

import type { Incoming } from "#app/controllers/file-upload.ts";

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?(ok: (f: File) => void, no: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (es: Entry[]) => void, no: (e: unknown) => void): void };
}

export async function fromFileList(list: Iterable<File>): Promise<Incoming[]> {
  return Promise.all(
    [...list].map(async (f) => ({
      path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      data: new Uint8Array(await f.arrayBuffer()),
    })),
  );
}

/** Call it in the drop handler, before any await: the items are gone after it. */
export function entriesOf(dt: DataTransfer): (Entry | File)[] {
  const out: (Entry | File)[] = [];
  for (const item of dt.items ?? []) {
    if (item.kind !== "file") continue;
    // only a folder goes through its entry: in WebKit the entry of a drop made by script gives no file
    const entry = (item as DataTransferItem & { webkitGetAsEntry?(): Entry | null }).webkitGetAsEntry?.();
    const file = entry?.isDirectory ? null : item.getAsFile();
    if (file) {
      out.push(file);
    } else if (entry) {
      out.push(entry);
    }
  }
  if (!out.length) out.push(...(dt.files ?? []));
  return out;
}

export async function fromDrop(entries: (Entry | File)[]): Promise<Incoming[]> {
  const out: Incoming[] = [];

  const walk = async (e: Entry, dir: string): Promise<void> => {
    const path = joinPath(dir, e.name);
    if (e.isFile && e.file) {
      const f = await new Promise<File>((resolve, reject) => e.file!(resolve, reject));
      out.push({ path, data: new Uint8Array(await f.arrayBuffer()) });
    } else if (e.isDirectory && e.createReader) {
      const reader = e.createReader();
      for (;;) {
        // gives at most 100 at a time
        const batch = await new Promise<Entry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child, path);
      }
    }
  };

  for (const e of entries) {
    if (e instanceof File) {
      out.push(...(await fromFileList([e])));
    } else {
      await walk(e, "");
    }
  }
  return out;
}
