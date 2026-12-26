export function filterNames(names: string[], typed: string): string[] {
  const q = typed.trim().toLowerCase();
  if (!q) return names;
  return names.filter((n) => n.toLowerCase().includes(q));
}

export function countText(typed: string, commands: number, total: number, prefixes: number): string {
  if (!typed.trim()) return "";
  const p = prefixes ? `, ${prefixes} ${prefixes === 1 ? "prefix" : "prefixes"}` : "";
  return `${commands} of ${total} commands${p}`;
}
