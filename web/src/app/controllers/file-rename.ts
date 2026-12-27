import { signal } from "@preact/signals-core";

import { movedPath } from "#app/lib/files/paths.ts";
import { baseName, freePath, joinPath, nameProblem, newPathProblem, parentOf } from "#app/lib/files/tree.ts";

import { files } from "#app/state/files.ts";
import { cancel } from "#app/state/focus-targets.ts";
import { say, showToast } from "#app/state/notices.ts";

import { isConflict } from "#engine/store.ts";

import { tabs } from "./documents.ts";
import { openFile } from "./file-open.ts";
import { createEntry, fail, NEW_NAMES, renameEntry } from "./file-ops.ts";
import { currentDir, focusRow, focusTree, rovingPath, setCurrentDir, setRovingPath, unfold } from "./file-tree.ts";
import { lateAnswer } from "./file-turns.ts";
import { refresh } from "./files.ts";
import { store } from "./store.ts";

const progress = {
  lastFieldId: 0,
  landedAs: new Map<number, string>(), // by field id: the path a rename gave after its time limit
  ending: new Set<number>(), // ids of fields: Enter also blurs its field, which would end it twice
};

function keepOpen(field: Renaming, problem: string) {
  if (renaming.value?.id !== field.id) return showToast(problem, "error");
  renaming.value = { ...field, problem };
  say(problem);
}

function endRenamed(field: Renaming, newPath: string) {
  setCurrentDir(movedPath(currentDir.value, field.path, newPath));
  if (renaming.value?.id !== field.id) return;
  renaming.value = null;
  focusRow(newPath);
}

async function endFailedRename(field: Renaming, name: string, e: unknown) {
  const newPath = joinPath(parentOf(field.path), name);
  if (progress.landedAs.get(field.id) === newPath) return; // asked again before it landed

  const couldNot = `Couldn't rename ${baseName(field.path)}`;
  if (isConflict(e)) {
    const exists = `${name} already exists here.`;
    return keepOpen(field, renaming.value?.id === field.id ? exists : `${couldNot}: ${exists}`);
  }

  console.warn(`[dofile] rename ${field.path}: ${(e as Error)?.message ?? e}`);
  const late = lateAnswer(e);
  if (late) {
    const land = () => {
      progress.landedAs.set(field.id, newPath);
      endRenamed(field, newPath);
    };
    void late.then(land, () => {}); // refused after all: the field is still open
    return keepOpen(field, `Renaming ${baseName(field.path)} is taking too long. It may still be renamed.`);
  }
  if (store.blocked) return keepOpen(field, `${couldNot}: dofile is open in another tab.`);

  await refresh();
  if (files.value.some((f) => f.path === field.path)) return keepOpen(field, `${couldNot}. Try again.`);

  showToast(`${couldNot}: it was moved or deleted.`, "error");
  if (renaming.value?.id !== field.id) return;
  renaming.value = null;
  focusTree();
}

/** Leaving the field always makes something: a name that cannot be used gives way to the default one. */
async function endDraft(field: Renaming, name: string | null, leaving: boolean) {
  const kind = field.draft!;
  const what = kind === "file" ? "file" : "folder";

  if (name === null) {
    renaming.value = null;

    setRovingPath(field.from);
    focusTree();
    return;
  }

  const dir = parentOf(field.path);
  const askedName = name.trim() === "" || name === baseName(field.path) ? undefined : name;

  let problem = askedName === undefined ? null : newPathProblem(askedName, dir, files.value);
  if (problem && !leaving) return keepOpen(field, problem);

  if (leaving && rovingPath.value === field.path) setRovingPath(field.from);

  progress.ending.add(field.id);
  let newPath: string;
  try {
    try {
      newPath = await createEntry(kind, dir, problem ? undefined : askedName);
    } catch (e) {
      if (askedName === undefined || problem || !isConflict(e)) throw e;
      problem = `${askedName} already exists here.`;
      if (!leaving) return keepOpen(field, problem);
      newPath = await createEntry(kind, dir);
    }
    await refresh();
  } catch (e) {
    fail(`New ${what}`, `Couldn't create the ${what}`)(e);
    if (renaming.value?.id === field.id) {
      renaming.value = null;
      focusTree();
    }
    return;
  } finally {
    progress.ending.delete(field.id);
  }

  if (problem) {
    showToast(`${problem} Made ${baseName(newPath)} instead.`);
  } else if (askedName?.includes("/")) {
    unfold(parentOf(newPath));
  }

  // after leaving, the visitor's tap decides what is open and what has the focus
  if (kind === "file" && !leaving) void openFile(newPath);

  if (renaming.value?.id !== field.id) return;
  renaming.value = null;
  if (!leaving) focusRow(newPath);
}

export interface Renaming {
  // a rename can end after another field was opened, which it must leave alone
  id: number;
  path: string;
  problem: string | null;
  draft?: keyof typeof NEW_NAMES;
  from: string | null;
}
export const renaming = signal<Renaming | null>(null);

export function startRename(path: string, draft?: Renaming["draft"]) {
  renaming.value = { id: ++progress.lastFieldId, path, problem: null, draft, from: rovingPath.value };
  setRovingPath(path);
  cancel("tree");
}

/** Draws the field at once and writes nothing yet: iOS raises the keyboard only for a focus made inside the tap. */
export function startDraft(kind: keyof typeof NEW_NAMES, dir: string) {
  const what = kind === "file" ? "file" : "folder";
  if (store.blocked) {
    return fail(`New ${what}`, `Couldn't create the ${what}`)(new Error("the files are another tab's"));
  }

  unfold(dir);
  setCurrentDir(dir);
  startRename(
    freePath(
      dir,
      NEW_NAMES[kind],
      [...files.value, ...tabs.value].map((f) => f.path),
    ),
    kind,
  );
}

export async function endRename(name: string | null, leaving = false) {
  const field = renaming.value;
  if (!field || progress.ending.has(field.id)) return;
  if (field.draft) return endDraft(field, name, leaving);

  const dir = parentOf(field.path);
  const newPath = name === null ? field.path : joinPath(dir, name);
  if (newPath !== field.path) {
    const problem = nameProblem(
      name!,
      dir,
      files.value.map((f) => f.path),
      field.path,
    );
    if (problem) return keepOpen(field, problem);

    progress.ending.add(field.id);
    try {
      await renameEntry(field.path, newPath);
    } catch (e) {
      await endFailedRename(field, name!, e);
      return;
    } finally {
      progress.ending.delete(field.id);
    }
  }

  endRenamed(field, newPath);
}

export function clearProblem(field: Renaming) {
  if (field.problem) renaming.value = { ...field, problem: null };
}

export async function leaveField(field: Renaming, name: string): Promise<void> {
  if (renaming.value?.id !== field.id) return;
  if (field.draft) return endRename(name, true);

  const oldName = baseName(field.path);
  if (name === oldName || name.trim() === "") return endRename(null);

  const problem = nameProblem(
    name,
    parentOf(field.path),
    files.value.map((f) => f.path),
    field.path,
  );
  if (problem) showToast(`${problem} ${oldName} keeps its name.`);
  return endRename(problem ? null : name);
}
