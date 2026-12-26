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
