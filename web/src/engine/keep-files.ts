const asked = new WeakSet();

/**
 * Asks the browser not to clear the files. It may ask the visitor (Firefox does) and answer late or never, so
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
