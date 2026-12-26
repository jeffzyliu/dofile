/** `commands`: each name with the length of its shortest form. `denied`: those the page turns off. */
export type CommandData = { commands: Record<string, number>; prefixes: string[]; denied: string[] };

/** The interpreter handles these itself, so the registry lacks them; src/stata/language.ts has the same six. */
export const OWN_PREFIXES = ["quietly", "noisily", "capture", "by", "bysort", "version"];

export const engineMB = (bytes: number) => String(Math.round(bytes / 1e6));

export const SITE_FILES: Record<string, string> = {
  "landing.html": "index.html",
  "commands.html": "commands/index.html",
};

export function sitePageFor(path: string): string | null {
  for (const [source, served] of Object.entries(SITE_FILES))
    if (path === `/${served}` || path === `/${served.replace(/index\.html$/, "")}`) return source;
  return null;
}

export function fillTokens(html: string, tokens: { version?: string; engineMB?: string; editorURL?: string }): string {
  let out = html;
  if (tokens.version !== undefined) out = out.replaceAll("{{version}}", tokens.version);
  if (tokens.engineMB !== undefined) out = out.replaceAll("{{engine-mb}}", tokens.engineMB);
  if (tokens.editorURL !== undefined) out = out.replaceAll("{{editor-url}}", tokens.editorURL);
  return out;
}

/**
 * Cloudflare's `_headers` format. `editorBase`: the path to isolate, which Break needs; null for a folder without the
 * editor.
 */
export function headersFile(editorBase: string | null, noindex = false): string {
  const rules = new Map<string, string[]>();
  if (editorBase !== null)
    rules.set(`${editorBase}*`, [
      "Cross-Origin-Opener-Policy: same-origin",
      "Cross-Origin-Embedder-Policy: require-corp",
    ]);
  if (noindex) rules.set("/*", [...(rules.get("/*") ?? []), "X-Robots-Tag: noindex"]);

  if (!rules.size) return "";

  const what = [
    editorBase === null ? "" : `the editor (${editorBase}) is cross-origin isolated`,
    noindex ? "a build that is not production's is not indexed" : "",
  ].filter(Boolean);
  let text = `# Made by the build (scripts/site-pages.ts, headersFile): ${what.join("; ")}.\n`;
  for (const [path, headers] of rules) text += `${path}\n${headers.map((h) => `  ${h}\n`).join("")}`;
  return text;
}

export function canonicalURL(source: string, siteURL: string, editorURL: string): string {
  const served = SITE_FILES[source];
  return served === undefined ? editorURL : `${siteURL}${served.replace(/index\.html$/, "")}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function nameHtml(name: string, min: number): string {
  return min > 0 && min < name.length ? `<b>${esc(name.slice(0, min))}</b>${esc(name.slice(min))}` : esc(name);
}

export function commandsHtml(data: CommandData, denied: string[]): { list: string; prefixes: string; count: number } {
  const names = Object.keys(data.commands);
  const list = names
    .map((n) => {
      const off = denied.includes(n);
      return `<li data-name="${esc(n)}"${off ? ' class="off"' : ""}><code>${nameHtml(n, data.commands[n])}</code>${off ? ' <span class="note">off in the browser</span>' : ""}</li>`;
    })
    .join("\n");
  const prefixes = [...OWN_PREFIXES, ...data.prefixes.filter((p) => !OWN_PREFIXES.includes(p))]
    .map((p) => `<li data-name="${esc(p)}"><code>${esc(p)}</code></li>`)
    .join("\n");
  return { list, prefixes, count: names.length };
}

export function fillCommands(html: string, data: CommandData, denied: string[]): string {
  const { list, prefixes, count } = commandsHtml(data, denied);
  const off = denied.map((d) => `<code>${esc(d)}</code>`).join(" and ");
  return html
    .replace("<!--COMMANDS-->", list)
    .replace("<!--PREFIXES-->", prefixes)
    .replaceAll("{{command-count}}", String(count))
    .replaceAll("{{denied}}", off);
}
