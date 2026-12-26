// A child is the calling script, run again with `--child ...`.
import { spawn } from "node:child_process";

export async function runShards<T>(items: T[], shards: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: shards }, async () => {
      for (;;) {
        const item = queue.shift();
        if (item === undefined) break;
        await run(item);
      }
    }),
  );
}

type ChildExit = { code: number | null; timedOut: boolean };

/** `limitS` in seconds; undefined: no limit. Without `onLine`, the child's output is dropped. */
export const runChild = (
  script: string,
  childArgs: string[],
  { limitS, onLine }: { limitS?: number; onLine?: (line: string) => void } = {},
) =>
  new Promise<ChildExit>((resolve) => {
    const child = spawn(process.execPath, [script, ...childArgs], {
      stdio: onLine ? ["ignore", "pipe", "inherit"] : "ignore",
    });

    let pending = "";
    let timedOut = false;
    const timer =
      limitS !== undefined
        ? setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
          }, limitS * 1000)
        : null;

    child.stdout?.on("data", (d) => {
      pending += d;
      for (;;) {
        const i = pending.indexOf("\n");
        if (i < 0) break;
        const line = pending.slice(0, i);
        pending = pending.slice(i + 1);
        onLine?.(line);
      }
    });

    child.on("exit", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, timedOut });
    });
  });
