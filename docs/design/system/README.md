# Design system

Deliverable 5 of the design step (`../README.md`). **The sheet and the mockups are frozen** (2026-12-26): they load
`../frozen/`, a copy of the live page's `tokens.css` and `ui.css`, so they keep working and no longer follow the page.
Only the fonts are shared.

| What | Where |
|---|---|
| Tokens: colors (light and dark), type, weights, spacing, radius, shadows | `../frozen/tokens.css`; the live page's, `web/src/styles/tokens.css` (fonts and their license in `web/src/styles/fonts/`) |
| Components | `../frozen/ui.css`; the live page's, `web/src/styles/ui.css` |
| The component sheet: every token and component in its states, with the rules for each | `index.html` |
| The crit of the design system: what was fixed and what is open | `critique.md` |

The sheet follows the system's light or dark setting; `?theme=light` or `?theme=dark` forces one. Renders are not
committed. Rebuild (from `docs/design/`):

```bash
for m in light dark; do f=$([ $m = dark ] && echo --dark)
  node shot.mjs system/index.html system/system-$m.png --width 1440 --full $f
done
node shot.mjs system/index.html system/system-forced.png --width 1440 --full --forced   # Windows High Contrast
```

**Checks.** Both read the live page; nothing checks the frozen pages.

- `npm run contrast [-- --matrix]` (from `web/`; exits 1 on a failure): the live page's tokens as the browser resolves them
  in four modes (system light and dark, `[data-theme]` forcing each). A forced theme must equal the system one, and every
  foreground/background pair the components use must reach 4.5:1 (text) or 3:1 (edges, bars, the focus ring). Add a pair to
  the list in `contrast.mjs` when a component uses a new one. `--matrix` prints every token on every background.
- `web/e2e/design.spec.ts` (with the e2e tests): axe, the fonts' weights, and the stops of the Tab key.

When adding a component to the live page: use tokens, not literals (icon sizes and one-off sizes excepted); bold is
`var(--w-bold-ui)` in Sans and `var(--w-bold-mono)` in Mono; run `npm run contrast`; a new state goes in the
list of `design.spec.ts`. Don't draw it here.
