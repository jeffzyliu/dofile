type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Delete, and on a Mac Cmd+Backspace too, as in Finder: its keyboards may have no Delete that deletes forward. */
export function isDeleteKey(e: KeyPress, { mac }: { mac: boolean }): boolean {
  if (e.altKey || e.ctrlKey || e.shiftKey) return false;
  return e.metaKey ? mac && e.key === "Backspace" : e.key === "Delete";
}
