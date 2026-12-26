import type { ReadonlySignal } from "@preact/signals-core";
import { computed, signal } from "@preact/signals-core";

import type { FileInfo } from "#app/types.ts";

export const filesWriter = {
  files: signal<FileInfo[]>([]),
  fresh: signal<Set<string>>(new Set()), // paths the last run created or changed
  persisted: signal<boolean | null>(null), // null: not known yet
};
export const files: ReadonlySignal<FileInfo[]> = filesWriter.files;
export const hasFiles = computed(() => files.value.some((f) => !f.dir));
export const fresh: ReadonlySignal<Set<string>> = filesWriter.fresh;
export const persisted: ReadonlySignal<boolean | null> = filesWriter.persisted;
