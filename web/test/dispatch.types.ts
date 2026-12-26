// Compile-time only (`npm run check`): an @ts-expect-error fails the check if the line under it starts to compile.

import type { Op } from "#engine/types.ts";

import type { table } from "#engine/worker.ts";
import type { OpTable } from "#engine/worker-dispatch.ts";

type Same<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type TheWorkerAnswersEveryOpThroughTheTable = Expect<Same<typeof table, OpTable>>;
export type TheTableHasEveryOpAndNothingElse = Expect<Same<keyof OpTable, Op>>;

declare const full: OpTable;
const { sync: _sync, ...noSync } = full;
// @ts-expect-error an op without an entry
export const missing: OpTable = noSync;
// @ts-expect-error a result that is not the op's (startup answers a Startup)
export const wrongResult: OpTable = { ...full, startup: { queued: true, handle: () => 1 } };
export const wrongArgs: OpTable = {
  ...full,
  // @ts-expect-error arguments that are not the op's (read takes {path: string})
  read: { queued: true, handle: (_: { path: number }) => new Uint8Array() },
};
// @ts-expect-error an op that Ops does not have
export const extra: OpTable = { ...full, nope: { queued: true, handle: () => {} } };
