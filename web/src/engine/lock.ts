const asked = new WeakSet();

const LOCK = "dofile-engine";

/**
 * The tab that holds the Web Lock owns the engine and the files. With no Web Locks (plain HTTP on a LAN), or when the
 * browser refuses, there is nothing to hold and every tab counts as the owner.
 */
export function engineLock({
  locks = globalThis.navigator?.locks,
  name = LOCK,
  onLost = () => {},
}: {
  locks?: Pick<LockManager, "request"> | null;
  name?: string;
  onLost?: (e: unknown) => void;
} = {}) {
  const take = ({ steal = false } = {}) =>
    new Promise<boolean>((resolve) => {
      if (!locks) return resolve(true);

      let held = false;

      const refused = (e: any) => {
        console.warn(`[dofile] no engine lock: ${e?.message ?? e}`);
        resolve(true);
      };

      try {
        locks
          .request(name, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
            if (!lock) return resolve(false);
            held = true;
            resolve(true);
            return new Promise(() => {}); // held until the tab closes, or another steals it
          })
          // a stolen lock rejects the holder's request
          .catch((e) => (held ? onLost(e) : refused(e)));
      } catch (e) {
        refused(e);
      }
    });
  return { take };
}
/**
 * Asks the browser, once, not to clear the files. It may ask the visitor (Firefox does) and answer late or never, so
 * `onAnswer` hears what is known now, and again after an answer. null: not known.
 */
export async function keepFiles(
  storage: Pick<StorageManager, "persist" | "persisted"> | null | undefined = globalThis.navigator?.storage,
  onAnswer: (kept: boolean | null) => void = () => {},
): Promise<boolean | null> {
  if (!storage?.persist) {
    onAnswer(null);
    return null;
  }

  const state = () =>
    Promise.resolve()
      .then(() => storage.persisted())
      .then(Boolean, () => null);

  const now = await state();
  onAnswer(now);

  if (!asked.has(storage)) {
    asked.add(storage);
    Promise.resolve()
      .then(() => storage.persist())
      .catch(() => {})
      .then(state)
      .then(onAnswer, () => {});
  }
  return now;
}
