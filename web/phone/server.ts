// The phone check's server: passes every request on to the build's own `vite preview` (so the page has the headers it
// is served with), puts the agent (agent.ts) first in the page, and carries check.ts's questions to it.
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import { agent } from "./agent.ts";

/** A page with nothing on it: check.ts taps it once to learn where the page starts on the screen. */
export const BLANK = "/__phone/blank";

/** How long the page may take to answer one question. */
const ANSWER_MS = 30_000;

export async function serve(upstream: number) {
  let asked = 0;
  const queue: { id: number; code: string }[] = [];
  const waiting = new Map<number, (answer: { value?: unknown; error?: string }) => void>();
  let poll: ((next: object) => void) | null = null;

  const next = () => {
    if (poll && queue.length) poll(queue.shift()!);
  };

  const server = createServer(async (req, res) => {
    if (req.url === "/__phone/next") {
      poll?.({}); // an earlier page's

      const mine = (body: object) => {
        if (poll === mine) poll = null;
        clearTimeout(idle);
        res.setHeader("cache-control", "no-store");
        res.end(JSON.stringify(body));
      };

      const idle = setTimeout(() => mine({}), 10_000);
      res.on("close", () => {
        if (poll === mine) poll = null; // the page left: a question must not go to it
        clearTimeout(idle);
      });

      poll = mine;
      return next();
    }

    if (req.url === "/__phone/answer") {
      let body = "";
      for await (const part of req) body += part;
      const { id, ...answer } = JSON.parse(body);
      waiting.get(id)?.(answer);
      return res.end();
    }

    const script = `<script>(${agent})()</script>`;
    if (req.url === BLANK) {
      res.setHeader("content-type", "text/html");
      return res.end(
        `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">${script}<body style="height:100vh;margin:0">`,
      );
    }

    const headers = { ...req.headers, host: `localhost:${upstream}`, "accept-encoding": "identity" };

    const up = request(
      { port: upstream, host: "localhost", path: req.url, method: req.method, headers },
      async (from) => {
        if (!from.headers["content-type"]?.includes("text/html")) {
          res.writeHead(from.statusCode!, from.headers);
          return from.pipe(res);
        }
        let html = "";
        for await (const part of from.setEncoding("utf8")) html += part;
        const { "content-length": _, etag: __, ...kept } = from.headers;
        res.writeHead(from.statusCode!, kept);
        res.end(html.replace("<head>", () => `<head>${script}`));
      },
    );

    up.on("error", (e) => res.writeHead(502).end(String(e)));
    req.pipe(up);
  });

  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));

  return {
    port: (server.address() as AddressInfo).port,
    /** Run `fn` in the page. Its source is sent, so it may use nothing but its arguments and the page. */
    async ask<A extends unknown[], R>(fn: (...args: A) => R | Promise<R>, ...args: A): Promise<R> {
      const id = ++asked;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          const at = queue.findIndex((q) => q.id === id);
          if (at >= 0) queue.splice(at, 1);
          reject(new Error("the page did not answer"));
        }, ANSWER_MS);

        waiting.set(id, ({ value, error }) => {
          clearTimeout(timer);
          waiting.delete(id);
          if (error === undefined) resolve(value as R);
          else reject(new Error(`in the page: ${error}`));
        });

        queue.push({ id, code: `(${fn})(${args.map((a) => JSON.stringify(a) ?? "undefined").join()})` });
        next();
      });
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

export type Server = Awaited<ReturnType<typeof serve>>;
