import type { FromWorker, Op, Ops, PageError, SavedRun, ToWorker } from "./types.ts";

function asJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "an error that cannot be shown"; // cyclic
  }
}

// An op's name picks its entry, so the arguments always fit, but TypeScript cannot follow that.
type Loose = Omit<OpEntry<Op>, "handle"> & { handle: (args: unknown, id: number) => unknown };

export interface OpEntry<K extends Op> {
  handle: (args: Ops[K]["args"], id: number) => Ops[K]["result"] | Promise<Ops[K]["result"]>;
  /** true: one at a time, in the order they came. false: answered at once, beside the queue. */
  queued: boolean;
  /** When the message comes, before its turn in the queue. */
  arrived?: () => void;
  answered?: (failed: boolean, error?: unknown) => void;
}
export type OpTable = { [K in Op]: OpEntry<K> };

export interface DispatchHooks {
  post(message: FromWorker, transfer: Transferable[]): void;
  errorOf(e: unknown): PageError;
  afterResult?(): void;
  afterError?(error: unknown): void;
}

// Emscripten's file system errors carry only a number; errnoCodes has the names.
export function errorForPage(e: any, errnoCodes?: Record<string, number>): PageError {
  if (e?.errno != null) {
    const code = Object.keys(errnoCodes ?? {}).find((k) => errnoCodes![k] === e.errno);
    return { message: `file system error ${code ?? e.errno}`, name: "ErrnoError" };
  }
  const message = e?.message ?? (typeof e === "object" ? asJson(e) : e);
  const name = String(e?.name ?? "Error"); // text, or postMessage may refuse to send it
  return { message: String(message), name, ...(name === "PythonError" && { type: e?.type }) };
}

export function dispatcher(table: OpTable, { post, errorOf, afterResult, afterError }: DispatchHooks) {
  let queue = Promise.resolve();

  const answer = async ({ id, op, args }: ToWorker, entry: Loose | undefined) => {
    let failed = false;
    let error: unknown;

    try {
      if (!entry) throw new Error(`unknown op ${op}`);
      const result = await entry.handle(args ?? {}, id);

      // a file is moved, not copied
      post({ id, result } as FromWorker, result instanceof Uint8Array ? [result.buffer] : []);
    } catch (e) {
      failed = true;
      error = e;

      const saved = (e as { saved?: SavedRun } | null)?.saved;
      const say = ({ message, name, type }: PageError) =>
        post({ id, error: message, name, type, ...(saved && { saved }) }, []);
      try {
        say(errorOf(e));
      } catch {
        say(errorForPage(e)); // errorOf itself failed
      }
    }

    // outside the try above: a hook that throws must not send a second answer or stop the queue
    for (const hook of [failed ? () => afterError?.(error) : afterResult, () => entry?.answered?.(failed, error)]) {
      try {
        hook?.();
      } catch (e) {
        console.error("[dofile] dispatch hook threw", e);
      }
    }
  };

  return (data: ToWorker) => {
    const entry = Object.hasOwn(table, data.op) ? (table[data.op] as Loose) : undefined;
    entry?.arrived?.();
    if (entry && !entry.queued) void answer(data, entry);
    else {
      queue = queue
        .then(() => answer(data, entry))
        .catch((e) => console.error(`[dofile] the op ${data.op} was not answered`, e));
    }
  };
}
