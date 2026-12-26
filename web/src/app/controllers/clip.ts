import type { Graph } from "#app/types.ts";

import { fromBase64 } from "#app/lib/files/bytes.ts";
import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { isPhone } from "#app/state/layout.ts";
import { showToast } from "#app/state/notices.ts";

function fallbackCopy(text: string): boolean {
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.setAttribute("aria-hidden", "true");
  field.style.position = "fixed";
  field.style.opacity = "0";

  // only keyboard focus is given back: after a click, focus() would draw a focus ring the visitor never asked for
  const active = document.activeElement;
  const keep = active instanceof HTMLElement && active.matches(":focus-visible") ? active : null;

  document.body.append(field);
  field.select();

  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }

  field.remove();
  keep?.focus();
  return ok;
}

const pngName = (g: Graph) => (g.from === "file" && g.path ? baseName(g.path) : "") || `graph-${g.n}.png`;

export async function copyText(text: string, done = "Copied"): Promise<boolean> {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = fallbackCopy(text);
  }
  showToast(ok ? done : "Couldn't copy: the browser refused", ok ? undefined : "error");
  return ok;
}

/** Firefox before 127 cannot. */
export const canCopyImage = () => typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);

export async function copyImage(g: Graph): Promise<boolean> {
  try {
    const png = new Blob([fromBase64(g.png)], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    showToast("Copied");
    return true;
  } catch {
    showToast("Couldn't copy the image: the browser refused", "error");
    return false;
  }
}

export async function exportPng(g: Graph): Promise<void> {
  const file = new File([fromBase64(g.png)], pngName(g), { type: "image/png" });
  if (isPhone.value && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return; // the visitor closed the sheet
    }
  }
  saveAs(file);
}
