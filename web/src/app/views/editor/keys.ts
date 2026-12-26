type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/**
 * Without Alt: AltGr sends Ctrl+Alt on Windows, and types letters. S is the key that types "s", or on a layout with no
 * Latin letters the key in its place.
 */
export function isSaveKey(e: KeyPress): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
  const k = e.key.toLowerCase();
  return k === "s" || (!/^[a-z]$/.test(k) && e.code === "KeyS");
}

export function isRunKey(e: KeyPress): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === "Enter";
}
