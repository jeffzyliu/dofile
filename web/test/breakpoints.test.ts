import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const widthsIn = (text: string) =>
  [...text.matchAll(/(?:@media|matchMedia\()[^{;]*?-width:\s*([\d.]+)px/g)].map((m) => m[1]);

test("the page's script and its stylesheets change to the phone layout at one width", () => {
  const [phone, ...others] = widthsIn(read("main.tsx"));
  assert.ok(phone);
  assert.deepEqual(others, []);

  const inStyles = readdirSync(new URL("../src/styles/", import.meta.url))
    .filter((name) => name.endsWith(".css"))
    .flatMap((name) => widthsIn(read(`styles/${name}`)));
  const NARROW_DESKTOP = "1199.98";
  assert.deepEqual([...new Set(inStyles)].sort(), [NARROW_DESKTOP, phone].sort());
});
