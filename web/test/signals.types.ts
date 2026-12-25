// Compile-time only (npm run check): the writable signals the state modules and the controllers export are the views' own
// state, or shared by views and controllers. A signal with an
// owner is exported as ReadonlySignal, so a view that assigns it fails to compile; a new writable export fails here
// until it is named below, on purpose.
import type { S as AllState } from "./state-all.ts";

type S = typeof AllState;

type Same<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type OnlyValue<T> = { [K in keyof T as K extends "value" ? K : never]: T[K] };
type Writable<T> = Same<OnlyValue<T>, { -readonly [K in keyof OnlyValue<T>]: OnlyValue<T>[K] }>;
type Flags = { [K in keyof S]: "value" extends keyof S[K] ? Writable<S[K]> : false };
type WritableSignals = { [K in keyof Flags]: Flags[K] extends true ? K : never }[keyof Flags];

type LayoutSignals = "split" | "outputTab" | "wrap";
type OutputSignals =
  | "filterText"
  | "focusVar"
  | "openCells"
  | "loadingRows"
  | "folds"
  | "copiedRow"
  | "openMatrices"
  | "dtaInfo";
// what a view and a controller both write
type ControllerSignals =
  | "editorAsked"
  | "filesOpen"
  | "renaming"
  | "currentDir"
  | "folded"
  | "rovingPath"
  | "findAt"
  | "findOpen"
  | "findText";

export type OnlyTheViewsOwnSignalsAreWritable = Expect<
  Same<WritableSignals, LayoutSignals | OutputSignals | ControllerSignals>
>;
