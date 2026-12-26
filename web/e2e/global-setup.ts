// The servers must serve this folder's build, made for the local origins. `reuseExistingServer` takes whatever listens
// on the port, which can be another checkout's build, and a build with the production addresses would lead the tests to
// the live site.
import { readdirSync, readFileSync } from "node:fs";

import { EDITOR_OUT, LOCAL_EDITOR_URL, LOCAL_SITE_URL, SITE_OUT } from "../scripts/urls.ts";

const get = (url: string) =>
  fetch(url).then(
    (r) => (r.ok ? r.text() : `status ${r.status}`),
    (e) => String(e),
  );
const folder = (name: string) => new URL(`../${name}/`, import.meta.url);

export default async function globalSetup() {
  const stale = (url: string, name: string) =>
    new Error(
      `${url} does not serve this folder's build (web/${name}): another preview server is on that port, or it serves an ` +
        "older build. Stop the other server (or run `npm run e2e`), or set E2E_PORT to a free port, then try again.",
    );

  const wrongAddresses = (what: string) =>
    new Error(
      `${what}: the build was made for other addresses than the local ones (${LOCAL_SITE_URL}, ${LOCAL_EDITOR_URL}). Run ` +
        "`npm run e2e`, which builds with DOFILE_URLS=local, or `DOFILE_URLS=local npm run build` first.",
    );

  const startFiles = new URL("start-files.json", LOCAL_EDITOR_URL).href;
  if ((await get(startFiles)) !== readFileSync(new URL("start-files.json", folder(EDITOR_OUT)), "utf8")) {
    throw stale(startFiles, EDITOR_OUT);
  }

  const landing = await get(LOCAL_SITE_URL);
  if (landing !== readFileSync(new URL("index.html", folder(SITE_OUT)), "utf8")) throw stale(LOCAL_SITE_URL, SITE_OUT);
  if (!landing.includes(`href="${LOCAL_EDITOR_URL}"`)) throw wrongAddresses(`web/${SITE_OUT}/index.html`);

  const assets = new URL("assets/", folder(EDITOR_OUT));
  const scripts = readdirSync(assets).filter((f) => f.endsWith(".js"));
  if (!scripts.some((f) => readFileSync(new URL(f, assets), "utf8").includes(LOCAL_SITE_URL))) {
    throw wrongAddresses(`web/${EDITOR_OUT}/assets`);
  }
}
