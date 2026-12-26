// Blocked until the engine lock answers (own() in files.ts): a tab that turns out not to own the files must not have
// written to them.

import { openStore } from "#engine/store.ts";

const store = openStore();
store.blocked = true;

export { store };
