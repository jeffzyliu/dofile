// Cloudflare Workers refuse a static file over 25 MiB. The deploy runs this after its build, before wrangler: only that
// build has the snapshot at full compression.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { EDITOR_OUT, SITE_OUT } from "./urls.ts";

export const LIMIT_BYTES = 25 * 1024 * 1024;
export const NEAR_BYTES = 23 * 1024 * 1024;

export function bigFiles(dirs: string[]): { file: string; bytes: number; over: boolean }[] {
  return dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((file) => ({ file, bytes: statSync(file).size }))
      .filter((f) => f.bytes > NEAR_BYTES)
      .map((f) => ({ ...f, over: f.bytes > LIMIT_BYTES })),
  );
}

if (import.meta.main) {
  const ci = process.env.GITHUB_ACTIONS === "true";
  const files = bigFiles([EDITOR_OUT, SITE_OUT]);
  for (const { file, bytes, over } of files)
    console.log(
      over
        ? `${ci ? "::error::" : "error: "}${file} is ${bytes} bytes; Cloudflare Workers static assets refuse files over 25 MiB (${LIMIT_BYTES} bytes)`
        : `${ci ? "::warning::" : "warning: "}${file} is ${bytes} bytes, over 23 MiB (${NEAR_BYTES} bytes); the limit is 25 MiB`,
    );
  if (files.some((f) => f.over)) process.exit(1);
}
