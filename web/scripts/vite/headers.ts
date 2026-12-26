import type { Connect } from "vite";

// SharedArrayBuffer (the Break button) needs cross-origin isolation. The headers go on 304s too: WebKit refuses a
// worker script whose cached 304 lacks COEP.
export const isolate: Connect.NextHandleFunction = (_req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  next();
};

// As Cloudflare does (html_handling "auto-trailing-slash"): /commands, /commands.html and /commands/index.html go to
// /commands/, and the query is kept.
export const slash =
  (...folders: string[]): Connect.NextHandleFunction =>
  (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname;
    const to = p.endsWith("/index.html")
      ? p.slice(0, -"index.html".length)
      : folders
          .map((f) => f.slice(0, -1))
          .find((f) => p === f || p === `${f}.html`)
          ?.concat("/");
    if (!to) return next();
    res.writeHead(307, { Location: `${to}${url.search}` }).end();
  };

/** `_headers` is a setting for the host, which does not serve it either. */
export function hideHeadersFile(middlewares: Connect.Server): void {
  middlewares.use("/_headers", (_req, res) => {
    res.statusCode = 404;
    res.end();
  });
}
