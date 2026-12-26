// What the page and the worker decide about the snapshot's graphics part (GraphicsPart in client.ts), as pure
// functions, and the shared region it is handed over in. `read` is a callback, called only when needed: it may copy 33
// MB.

import type { SeqRead, SeqReader, SeqRegion } from "./seqlock.ts";
import { readSeq, seqRegion, writeSeq } from "./seqlock.ts";

declare const partReasonTag: unique symbol;

function nativeFits(w: PartWork, now: SeqRead<PartRead>): now is { seq: number; value: LandedPart } {
  if (!("value" in now) || now.value.state !== "landed" || !w.useNative(now.value.copy)) return false;
  const { bytes } = now.value;
  // null: a read without the bytes, only to decide whether to copy them
  return bytes === null || (bytes.length === w.file.size && bytes.length !== w.file.raw);
}

type WaitStep = "break" | "write" | "unpack-more" | "unpack" | "say" | "ask-again" | "wait" | { giveUp: PartReason };

type IdleStep = "run" | "later" | "write" | "unpack-more" | "warm" | "native" | "unpack" | "none";

// The region: four Int32 words (the seqlock's counter is the last), then the compressed part, or the reason it failed
// as UTF-8.
export const PART_PENDING = 0,
  PART_LANDED = 1,
  PART_FAILED = 2;

// HDR_COPY numbers the fetches of the part, so that a message about an older copy can be told apart
export const HDR_STATE = 0,
  HDR_LENGTH = 1,
  HDR_COPY = 2,
  HDR_SEQ = 3;

export const PART_HEADER = 16; // bytes

export const partRegion = (sab: SharedArrayBuffer) => seqRegion(sab, HDR_SEQ + 1);
// Never empty: waitGraphics answers "" for "written". The brand makes sure it came through partReason.
export type PartReason = string & { readonly [partReasonTag]: true };

export function partReason(text: string): PartReason {
  return (text || "the graphics files could not be downloaded (no reason was given)") as PartReason;
}

export type PartRead =
  | { state: "pending"; copy: number }
  | { state: "landed"; copy: number; bytes: Uint8Array<ArrayBuffer> | null }
  | { state: "failed"; copy: number; reason: PartReason };

export function landPart(part: SeqRegion, bytes: Uint8Array): void {
  writeSeq(part, (writer) => {
    writer.setBytes(bytes);
    writer.setWord(HDR_LENGTH, bytes.length);
    writer.setWord(HDR_STATE, PART_LANDED);
  });
}

export function failPart(part: SeqRegion, reason: PartReason): void {
  writeSeq(part, (writer) => {
    const text = new TextEncoder().encode(reason).subarray(0, writer.roomBytes);
    writer.setBytes(text);
    writer.setWord(HDR_LENGTH, text.length);
    writer.setWord(HDR_STATE, PART_FAILED);
  });
}

export function retryPart(part: SeqRegion): void {
  const { copy } = readOwnPart(part);
  writeSeq(part, (writer) => {
    writer.setWord(HDR_LENGTH, 0);
    writer.setWord(HDR_COPY, copy + 1);
    writer.setWord(HDR_STATE, PART_PENDING);
  });
}

export function partSnapshot(reader: SeqReader, { withBytes = false } = {}): PartRead {
  const copy = reader.readWord(HDR_COPY);
  const length = reader.readWord(HDR_LENGTH);
  switch (reader.readWord(HDR_STATE)) {
    case PART_LANDED:
      return { state: "landed", copy, bytes: withBytes ? reader.readBytes(length) : null };
    case PART_FAILED:
      return { state: "failed", copy, reason: partReason(new TextDecoder().decode(reader.readBytes(length))) };
    default:
      return { state: "pending", copy };
  }
}

export function readPart(part: SeqRegion, waitMs: number, options: { withBytes?: boolean } = {}): SeqRead<PartRead> {
  return readSeq(part, (reader) => partSnapshot(reader, options), waitMs);
}

export function readOwnPart(part: SeqRegion): PartRead {
  const now = readPart(part, 0);
  if (!("value" in now)) throw new Error("the graphics part's region is being written by another thread");
  return now.value;
}

export type PartFetch = { copy: number; downloading: boolean; received: number };

/**
 * `fresh`: fetch past the HTTP cache, which may hold the damaged bytes, until a copy lands. `damagedCopy` is null at
 * first and not -1, which would read as the copy before copy 0.
 */
export type PartFacts = { fetch: PartFetch | null; fresh: boolean; damagedCopy: number | null; listening: boolean };

export type PartEvent =
  | { type: "want" | "online" }
  | { type: "fetched"; copy: number; bytes: Uint8Array }
  | { type: "fetch-failed"; copy: number; why: string }
  | { type: "again" | "damaged"; copy: number };

export type PartStep = { effect: "none" | "fetch" | "land" | "fail" | "retry" | "fail-damaged"; facts: PartFacts };

export function partStep(now: Pick<PartRead, "state" | "copy">, facts: PartFacts, event: PartEvent): PartStep {
  const none: PartStep = { effect: "none", facts };
  const fetchOf = (copy: number): PartFetch => ({ copy, downloading: false, received: 0 });

  switch (event.type) {
    case "want":
      if (now.state !== "pending" || facts.fetch) return none;
      return { effect: "fetch", facts: { ...facts, fetch: fetchOf(now.copy) } };
    case "fetched":
    case "fetch-failed": {
      if (facts.fetch?.copy !== event.copy) return none;
      const ended = { ...facts, fetch: null };
      if (now.state !== "pending" || now.copy !== event.copy) return { effect: "none", facts: ended };
      if (event.type === "fetched") return { effect: "land", facts: { ...ended, fresh: false } };
      return { effect: "fail", facts: { ...ended, listening: true } };
    }
    case "online":
    case "again": {
      const heard = event.type === "online" ? { ...facts, listening: false } : facts;
      if (now.state !== "failed" || (event.type === "again" && event.copy !== now.copy))
        return { ...none, facts: heard };
      return { effect: "retry", facts: { ...heard, fetch: fetchOf(now.copy + 1) } };
    }
    case "damaged": {
      if (now.state !== "landed" || event.copy !== now.copy) return none;
      const marked = { ...facts, fresh: true, damagedCopy: now.copy };
      // two damaged copies in a row: stop, or the part would be fetched and unpacked again without end
      if (facts.damagedCopy === now.copy - 1) return { effect: "fail-damaged", facts: { ...marked, listening: true } };
      return { effect: "retry", facts: { ...marked, fetch: fetchOf(now.copy + 1) } };
    }
  }
}

export function waitStep(
  w: {
    interrupted: boolean;
    unpacked: boolean;
    unpacking: boolean;
    askedOn: number | null;
    damage: { copy: number; said: boolean } | null; // one graph reports it; the next ones wait for a fresh copy
  },
  read: () => SeqRead<PartRead>,
): WaitStep {
  if (w.interrupted) return "break";
  if (w.unpacked) return "write";
  if (w.unpacking) return "unpack-more";

  const now = read();
  if (!("value" in now)) return "wait";
  const part = now.value;
  const damaged = w.damage?.copy === part.copy;
  if (damaged && !w.damage?.said) return "say";

  if (part.state === "landed") return damaged ? "wait" : "unpack";
  if (part.state === "failed") {
    // a run asks for one more fetch; if that fails too, it gives up
    if (w.askedOn === null) return "ask-again";
    if (part.copy !== w.askedOn) return { giveUp: part.reason };
  }
  return "wait";
}

// native: the browser's decoder, off this thread; unpacking: brotli-wasm, in steps; warming: importing its modules
export type UnpackPhase = "none" | "native" | "unpacking" | "unpacked" | "written" | "warming" | "warmed";

export type PartWork = {
  started: boolean;
  phase: UnpackPhase;
  nativeRunning: boolean; // still true when a graph has taken the unpack over from it
  damagedOn: number | null;
  useNative: (copy: number) => boolean;
  file: { size: number; raw: number };
};

export type LandedPart = Extract<PartRead, { state: "landed" }>;

export function nativeGate(w: PartWork, read: () => SeqRead<PartRead>): LandedPart | null {
  if (!w.started || w.phase !== "none" || w.nativeRunning) return null;
  const now = read();
  return nativeFits(w, now) && now.value.copy !== w.damagedOn ? now.value : null;
}

// Not 1000: a graph sent 0.5-1.1 s after the start was then 0.2-0.5 s slower, and a run that meets a step waits as
// long.
export const IDLE_MS = 250;

export function idleStep(
  w: PartWork & { runsInFlight: number; idleFor: number },
  read: () => SeqRead<PartRead>,
): IdleStep {
  if (w.runsInFlight > 0) return "run";
  if (w.idleFor < IDLE_MS) return "later";

  switch (w.phase) {
    case "unpacked":
      return "write";
    case "unpacking":
      return "unpack-more";
    case "written":
    case "warming":
      return "warm";
    case "native": // its end starts the next step
    case "warmed":
      return "none";
  }

  const now = read();
  if (!("value" in now) || now.value.state !== "landed" || now.value.copy === w.damagedOn) return "none";
  return nativeFits(w, now) ? "native" : "unpack";
}

// a copy the native decoder failed on goes to brotli-wasm, which can say whether it is damaged
export function useNative(mode: string | undefined, hasNative: boolean, failedOn: number | null, copy: number) {
  return hasNative && mode !== "wasm" && failedOn !== copy;
}
