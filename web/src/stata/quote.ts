// biome-ignore lint/suspicious/noControlCharactersInRegex: finding control characters is this pattern's purpose
export const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The engine expands macros in the text it runs. `$` is safe after a backslash, but a backquote is not, and a line
 * break would start another command. A name with a double quote goes in compound quotes, which `"'` would end.
 */
export function fileCommand(verb: "use" | "import delimited", path: string): { command: string } | { problem: string } {
  if (path.includes("`") || CONTROL.test(path) || path.includes(`"'`)) {
    return { problem: "Its name has a character a command can't use: rename the file." };
  }
  const text = path.replace(/\$/g, () => "\\$");
  return { command: `${verb} ${path.includes('"') ? `\`"${text}"'` : `"${text}"`}, clear` };
}
