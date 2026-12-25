// The theme follows the system's (src/app/state/theme.ts). The module reads matchMedia as it loads, so the stub comes
// first and the import is dynamic.

import assert from "node:assert/strict";
import { test } from "node:test";

const query = Object.assign(new EventTarget(), { matches: false });
const systemTurns = (dark: boolean) => {
  query.matches = dark;
  query.dispatchEvent(new Event("change"));
};
Object.assign(globalThis, { matchMedia: () => query });
const { resolvedTheme, setTheme, startTheme } = await import("#app/state/theme.ts");

test("System follows the system's theme from startTheme() to its stop; a chosen theme does not", () => {
  const root = { dataset: {} as DOMStringMap } as HTMLElement;
  const stop = startTheme(root);
  assert.equal(resolvedTheme.value, "light");
  systemTurns(true);
  assert.equal(resolvedTheme.value, "dark");

  setTheme("light");
  assert.equal(resolvedTheme.value, "light");
  assert.equal(root.dataset.theme, "light");
  setTheme("system");
  assert.equal(resolvedTheme.value, "dark");
  assert.equal(root.dataset.theme, undefined);

  stop();
  systemTurns(false);
  assert.equal(resolvedTheme.value, "dark");
});
