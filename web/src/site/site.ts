// What the landing and commands pages share. It must import nothing of the editor: reading the landing page must not
// touch the editor's files or its lock.
import "../styles/ui.css";
import "./site.css";
import type { Theme } from "./theme.ts";
import { ARIA, KEY, NEXT, WORD } from "./theme.ts";

// between emptying the live region and filling it, or a second "Copied" is not read out
const ANNOUNCE_DELAY_MS = 50;
const COPIED_MS = 2000;

function stored(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function themeButton() {
  const button = document.getElementById("theme") as HTMLButtonElement | null;
  if (!button) return;

  let theme = stored();

  const apply = () => {
    if (theme === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = theme;
    }

    button.setAttribute("aria-label", ARIA[theme]);
    const word = button.querySelector(".label-text");
    if (word) word.textContent = WORD[theme];

    try {
      if (theme === "system") {
        localStorage.removeItem(KEY);
      } else {
        localStorage.setItem(KEY, theme);
      }
    } catch {
      /* storage refused: the choice lasts until the page closes */
    }
  };

  button.hidden = false;
  button.addEventListener("click", () => {
    theme = NEXT[theme];
    apply();
  });
  apply();
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.style.cssText = "position:fixed;opacity:0";

    // only a keyboard's focus is given back: after a click, focus() could draw a focus ring
    const active = document.activeElement;
    const keep = active instanceof HTMLElement && active.matches(":focus-visible") ? active : null;

    document.body.append(field);
    field.select();
    const ok = document.execCommand("copy");
    field.remove();
    keep?.focus();
    return ok;
  }
}

function copyButtons() {
  const status = document.getElementById("copy-status");
  for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
    b.hidden = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    b.addEventListener("click", async () => {
      if (!(await copyText(b.dataset.copy ?? ""))) {
        if (status) status.textContent = "Couldn't copy: select the text and copy it by hand";
        return;
      }

      b.classList.add("done");
      if (status) status.textContent = "";
      setTimeout(() => {
        if (status) status.textContent = "Copied to the clipboard";
      }, ANNOUNCE_DELAY_MS);

      clearTimeout(timer);
      timer = setTimeout(() => b.classList.remove("done"), COPIED_MS);
    });
  }
}

themeButton();
copyButtons();
