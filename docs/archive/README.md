# Archive

Records of finished work. The files here are kept for their history and are not kept current: the code, `web/CLAUDE.md`
and `docs/web-engine-data-flow.md` say how things are today.

- [lazy-graphics-experiments.md](lazy-graphics-experiments.md): the results of the experiments run while building the lazy
  graphics part (phone captures, timing against main, the eager import, the page-side unpack, compression, the first experiment's write-up), 2026-11.
- [web-audit-plan.md](web-audit-plan.md) and [web-audit-proposal.md](web-audit-proposal.md): how the full-web-code audit was run and why, 2026-11 to
  2026-12. The record is `docs/web-audit-log.md`; what it left for later is `docs/web-audit-redesigns.md`.
- [web-audit-surveys/](web-audit-surveys/): the ten read-only survey reports behind `docs/archive/web-audit-proposal.md` (01
  engine protocol, 02 worker and storage, 03 controllers and state, 04 census, 05 and 06 views, 07 unit tests, 08 e2e,
  09 CSS, 10 build and scripts), 11, the review of the proposal's first draft, and 12, the review of the execution plan
  (`docs/archive/web-audit-plan.md`) as first written. They read `main` at 145a557, and their
  line numbers are that commit's. Every finding was read from the code, not reproduced. The proposal cites them by
  finding id (`03-F1`). Also there: `00-survey-brief.md`, what every survey was told to look for, and `census/`, the
  scripts and knip config behind report 04. 2026-11-16. From the audit's end: 13 and 14, the whole-diff review, 15, the
  census afterwards, and 16, the final checks for lost work and against the audit's goals. 17 to 20, the studies
  behind `docs/web-audit-redesigns.md`: a ticket per run, a DOM test library, CSS by component, the e2e hook. 2026-12-26.
