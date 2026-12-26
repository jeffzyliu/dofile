// The site is two origins (docs/design/SPEC.md, section 8, "URLs"). A build has no default addresses, so that none is
// made for production by accident. It needs one of:
//   DOFILE_URLS=production
//   DOFILE_URLS=local
//   DOFILE_SITE_URL=<URL> DOFILE_EDITOR_URL=<URL>    a preview deployment

export const PRODUCTION_SITE_URL = "https://dofile.dev/";
export const PRODUCTION_EDITOR_URL = "https://app.dofile.dev/";

// The editor's preview takes the next port. Another E2E_PORT lets two worktrees run the e2e tests at once.
const localPort = Number(process.env.E2E_PORT) || 4173;
export const LOCAL_SITE_URL = `http://localhost:${localPort}/`;
export const LOCAL_EDITOR_URL = `http://localhost:${localPort + 1}/`;

export const DEV_EDITOR_PORT = 5173;
export const DEV_SITE_PORT = 5174;
/**
 * The host name the request came to, so that a phone on the LAN is sent to the computer and not to its own localhost.
 */
export function devURL(host: string, port: number): string {
  const url = new URL(`http://${host}`);
  url.port = String(port);
  return `${url.origin}/`;
}

/** The Wrangler configs spell these too; a test compares. */
export const SITE_OUT = "dist/site";
export const EDITOR_OUT = "dist/app";

const env = (name: string) => process.env[name] || undefined; // empty: unset
const urls = env("DOFILE_URLS");
const siteGiven = env("DOFILE_SITE_URL");
const editorGiven = env("DOFILE_EDITOR_URL");
// The links are joined to these: without its slash, one would become "https://x.workers.devcommands/". Without
// "https://" it would be a relative link, and the build would take the site and the editor for one origin.
for (const [name, url] of [
  ["DOFILE_EDITOR_URL", editorGiven],
  ["DOFILE_SITE_URL", siteGiven],
] as const) {
  if (url === undefined) continue;
  if (!/^https?:\/\/[^/]+/.test(url)) throw new Error(`${name} must be a whole http(s) URL: ${url}`);
  if (!url.endsWith("/")) throw new Error(`${name} must end with "/": ${url}`);
}
if (urls !== undefined && urls !== "production" && urls !== "local")
  throw new Error(`DOFILE_URLS must be "production" or "local": ${urls}`);
if (urls !== undefined && (siteGiven || editorGiven))
  throw new Error(`DOFILE_URLS=${urls} and DOFILE_SITE_URL or DOFILE_EDITOR_URL: give one or the other`);
if (!siteGiven !== !editorGiven)
  throw new Error("DOFILE_SITE_URL and DOFILE_EDITOR_URL go together: give both (or DOFILE_URLS=production or local)");

/** Undefined in a dev or preview server; a build refuses to start without it. */
export const EDITOR_URL =
  urls === "production" ? PRODUCTION_EDITOR_URL : urls === "local" ? LOCAL_EDITOR_URL : editorGiven;
export const SITE_URL = urls === "production" ? PRODUCTION_SITE_URL : urls === "local" ? LOCAL_SITE_URL : siteGiven;
export const PRODUCTION = SITE_URL === PRODUCTION_SITE_URL && EDITOR_URL === PRODUCTION_EDITOR_URL;
export const URLS_MISSING =
  "Say which addresses the two builds link each other by: DOFILE_URLS=production (" +
  `${PRODUCTION_SITE_URL} and ${PRODUCTION_EDITOR_URL}), DOFILE_URLS=local (localhost: \`npm run build:local\`), or both ` +
  "DOFILE_SITE_URL and DOFILE_EDITOR_URL (whole URLs ending in /). See web/scripts/urls.ts.";
