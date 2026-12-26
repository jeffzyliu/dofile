// Two threads share a block of memory: one writes it, the other copies it, and neither can hold the other up with a
// lock. So the writer keeps a counter, odd while it is writing. A reader notes the counter, copies what it needs, then
// looks again: if the counter has moved, the copy may be half old and half new, and it is thrown away.
//
// That is a seqlock. It works only if everyone keeps to it, so the memory can be reached only through writeSeq and
// readSeq.

declare const regionTag: unique symbol;

// makes an async callback a type error: it would go on after its read had been checked
type NotThenable<T> = T extends PromiseLike<unknown> ? never : T extends { then: unknown } ? never : T;

type Views = { words: Int32Array<SharedArrayBuffer>; bytes: Uint8Array<SharedArrayBuffer>; counter: number };

const viewsByRegion = new WeakMap<SeqRegion, Views>();

function viewsOf(region: SeqRegion): Views {
  const views = viewsByRegion.get(region);
  if (!views) throw new TypeError("not a region made by seqRegion");
  return views;
}

const isThenable = (value: unknown) =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

const closed = () => new TypeError("a SeqWriter or SeqReader is usable only during its callback");

/** Int32 words, the last of them the counter, then bytes. */
export type SeqRegion = { readonly [regionTag]: true };

export type SeqWriter = {
  setWord(at: number, value: number): undefined;
  setBytes(source: Uint8Array): undefined;
  readonly roomBytes: number;
};

export type SeqReader = {
  readWord(at: number): number;
  /** A copy. `count` is clamped to the room, as a length read in mid-write can be anything. */
  readBytes(count: number): Uint8Array<ArrayBuffer>;
};

/** When busy, `seq` is the count the last try began at: waitSeq on it returns once that write has ended. */
export type SeqRead<T> = { seq: number; value: T } | { seq: number; busy: true };

export function seqRegion(sab: SharedArrayBuffer, wordCount: number): SeqRegion {
  if (!Number.isInteger(wordCount) || wordCount < 1 || wordCount * 4 > sab.byteLength) {
    throw new RangeError(`a region of ${sab.byteLength} bytes cannot hold ${wordCount} words`);
  }
  const region = Object.freeze({}) as SeqRegion;
  viewsByRegion.set(region, {
    words: new Int32Array(sab, 0, wordCount),
    bytes: new Uint8Array(sab, wordCount * 4),
    counter: wordCount - 1,
  });
  return region;
}

/** The callback only stages its writes, so one that throws changes nothing. */
export function writeSeq(region: SeqRegion, write: (writer: SeqWriter) => undefined): void {
  const { words, bytes, counter } = viewsOf(region);
  const staged = new Map<number, number>();
  let source: Uint8Array | null = null;
  let open = true;

  const writer: SeqWriter = {
    setWord(at, value) {
      if (!open) throw closed();
      if (!Number.isInteger(at) || at < 0 || at >= counter) throw new RangeError(`no word ${at} to set`);
      staged.set(at, value);
      return undefined;
    },
    setBytes(given) {
      if (!open) throw closed();
      if (given.length > bytes.length) throw new RangeError(`${given.length} bytes, room for ${bytes.length}`);
      source = given;
      return undefined;
    },
    roomBytes: bytes.length,
  };

  let result: unknown;
  try {
    result = write(writer);
  } finally {
    open = false;
  }
  if (isThenable(result)) throw new TypeError("writeSeq's callback must be synchronous: nothing was written");

  Atomics.add(words, counter, 1);
  try {
    if (source) bytes.set(source);
    for (const [at, value] of staged) Atomics.store(words, at, value);
  } finally {
    Atomics.add(words, counter, 1);
    Atomics.notify(words, counter);
  }
}

/**
 * The callback may run more than once, so it must have no side effects. With `waitMs` 0 it never blocks, which the
 * page's main thread needs.
 */
export function readSeq<T>(region: SeqRegion, read: (reader: SeqReader) => NotThenable<T>, waitMs: number): SeqRead<T> {
  const { words, bytes, counter } = viewsOf(region);
  const deadline = performance.now() + waitMs;
  for (;;) {
    const seq = Atomics.load(words, counter);
    if (seq & 1) {
      const left = deadline - performance.now();
      if (left <= 0) return { seq, busy: true };
      Atomics.wait(words, counter, seq, left);
      continue;
    }

    let open = true;
    const reader: SeqReader = {
      readWord(at) {
        if (!open) throw closed();
        if (!Number.isInteger(at) || at < 0 || at >= counter) throw new RangeError(`no word ${at} to read`);
        return words[at];
      },
      readBytes(count) {
        if (!open) throw closed();
        return bytes.slice(0, count > 0 ? Math.min(count, bytes.length) : 0);
      },
    };

    let value: T | undefined;
    let thrown: { error: unknown } | null = null;
    try {
      value = read(reader);
    } catch (error) {
      thrown = { error };
    } finally {
      open = false;
    }

    // an add, not a load: a load could run before the copy's plain reads end (docs/design/lazy-graphics.md, section 3)
    const now = Atomics.add(words, counter, 0);
    if (now !== seq) {
      // even a throw does not count: it read torn data
      if (performance.now() >= deadline) return { seq, busy: true };
      continue;
    }

    if (thrown) throw thrown.error;
    if (isThenable(value)) throw new TypeError("readSeq's callback must be synchronous");
    return { seq, value: value as T };
  }
}

/** Blocks, so for a worker only. */
export function waitSeq(region: SeqRegion, seq: number, waitMs: number): void {
  const { words, counter } = viewsOf(region);
  Atomics.wait(words, counter, seq, waitMs);
}
