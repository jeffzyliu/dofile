# R2: a ticket per run, and what is left of the Break gap

Design note for task 3 of section 8 of docs/web-audit-plan.md. Code read: `main` at efb25ebd. Nothing in the repository was
changed. Scripts: `.claude/scratch/r2/`.

## Answer

**Drop R2.** In the engine's own path I found no way to lose a Break or to have it stop the wrong run or a view's read. The
ticket would not let us remove the piece of the current fix that looks most like a patch (the 100 ms repeat).

**But there is one real bug, above the machine, that a ticket does not fix:** a Break pressed during one line of a paste into
the command line does not stop the paste when that line ends normally. I reproduced it: `sort k`, `generate y = 2`,
`drop _all`, Break during the sort. All three ran and the data was dropped, with no message. The fix is small (S).

## 1. Is there still a gap?

### How it works now

- The page writes SIGINT (2) into one shared word. `client.run()` writes 0 as it posts a run.
- The worker gives Pyodide the word only around `browser.run` (`runNow`). A SIGINT Python reads while no run is busy is put
  back (`keep_breaks`), so the run reads it again once it is busy.
- `client.interrupt()` writes again every 100 ms until that run answers, because Pyodide reads the word and then writes 0 in
  two steps, and a store between the two is lost.

### Cases in the engine's path

| Can a Break... | Sequence tried | Result | Pinned by |
|---|---|---|---|
| be lost, the run still waiting behind another op | describe queued, run posted, Break | holds: that run stops, rc 1, line 1 | engine.test "a Break pressed while the run waits behind a describe stops that run"; client.test "run() clears the buffer as it posts the run" |
| be lost at the top of `run()`, before it is busy | SIGINT read there | holds: put back, read again | test_browser.py "a_break_before_the_run_is_busy_is_put_back_and_the_run_takes_it" |
| be lost between Pyodide's read and its 0 | store in between | one store is lost; the repeat covers it | client.test "Break: a SIGINT the worker's Pyodide wrote 0 over" |
| stop the next run | Break as run A ends, then run B at once, with and without a describe between | holds | client.test "a repeat for a run that has ended does not reach the next run"; engine.test "a Break that comes after its run ended"; files.test "an interrupt asked while nothing runs"; test_browser.py "a_break_outside_a_run" |
| hit a view's read (describe, browse, ...) | the engine's Break flag left set by a run that ended first, then each call | holds: same answers, next run rc 0 | **no test**; the log had it "by reading the code" |
| reset the next run through a late 5 s timer | run A's timer, run B on the same worker | holds, by `clearTimeout`, not by the ticket | app-engine.test "the Break timer across two runs on one worker"; machine.test "every exit from breaking cancels the Break timer" |
| be mixed up with no SharedArrayBuffer | Break | cannot: the machine resets at once, nothing is asked | app-engine.test "Break on a page that cannot ask a run to stop"; machine.test, cell BREAK |

Evidence:

- **`model.mjs`: every interleaving** of page and worker over the word, for run A, its Break, a describe and run B.
  Today's protocol: 143 states, no lost Break, no wrong run. The same model finds the known faults when a part is removed:
  without the repeat a Break is lost; with the word always given to Pyodide, A's Break stops B; the code before B3 loses it.
- **`late-break.mjs`: real Pyodide in Node.** 3,000 rounds of a short run, a Break around its end, then another run at once
  (1,000 with a describe between): 0 wrong runs. A stopped in 1,368 rounds and ended first in 632; in 1,000 the Break came
  after A's answer. 1,500 endless loops: all stopped, median 0.2 ms, slowest 101 ms. Three took over 90 ms, which fits a lost
  store that the repeat made good.
- **`stale-flag.py`: CPython.** With the flag set, 9 calls over 7 functions (describe, describe_file, matrix, macros,
  browse, memory, warm_graphics) answered as before, and the next run was rc 0.

### The bug that is left: a Break during a paste

SPEC section 5's Break stops "between commands". A run of one long command has no "between": it ends by itself with rc 0, and
SPEC says such a run keeps its own rc. For one run that is right. For a paste, each line is a run of its own, and `runInTurn`
(`web/src/app/views/log/paste.ts`) goes on after rc 0:

1. Paste `sort k`, `generate y = 2`, `drop _all` (6 million observations). Line 1 runs.
2. Break during the sort. State `breaking`; the banner says "Stopping...".
3. The sort ends, rc 0. State `ready`, and the next line starts in a microtask, before any other press can get in.
4. Lines 2 and 3 run. The data is gone, and no toast says anything.

The same three lines as one selection: rc 1 at line 2, the data kept. (`paste-break.mjs`, both cases, with the real machine,
controllers, client and engine.)

SPEC section 8's rule for pasted lines ("Pasted lines", line 1287) is that they stop at "any rc but 0 (Break too)", so this is a bug, not a decision.
editor.test pins only the case where the line ends with rc 1. The window is the whole of each line, not a race: any line that
is one command and does not itself stop at a Break behaves this way.

**A run ticket does not help:** lines 2 and 3 are new runs, started on purpose, with tickets of their own.

**Fix (S):** the paste remembers that a Break was asked during the line (`breakAsked(engine.value)` in `whenEnds`,
`paste-run.ts`) and stops with "2 of 3 pasted lines not run: Break was pressed during line 1". The machine does not change.
I tried it in a copy (`paste-fix.patch`, 2 files): line 1 runs, the data stays, the toast shows, TypeScript is clean and
editor.test and app-start.test pass (40 of 40). It needs one test in app-start.test and one clause in that SPEC paragraph. The toast's
words are yours to approve.

### Seen, not a ticket matter

The 5 s start at the press, whatever the worker is doing. If the run is still queued behind a slow op, or its code has ended and
its files are being stored, the engine is still reset after 5 s and the banner says "the code did not stop at Break". Read in the
code, not reproduced; how often a store takes over 5 s is unknown.

## 2. The design, if it were done

**Where the ticket travels.**

- *A message cannot carry it.* While Python runs, the worker's thread is blocked and reads no message.
- *A second word* can: `[SIGINT, run ticket]`, the ticket stored first. Pyodide reads only word 0 (checked in 314.0.7's
  `pyodide.asm.mjs`). The `run` op carries its ticket; Python's handler asks a JS function whether word 1 is the current run's,
  and `run()` asks once more just after it is busy.
- *No SharedArrayBuffer:* nothing to carry. Break stays a reset.

**What it removes:** the clear at send, the narrow install, and the put-back. **What it does not remove:** the 100 ms repeat. The
model loses a Break with the ticket and no repeat, by the same sequence as today. Only the icebox's `Atomics.exchange` patch to
Pyodide removes that, and it works just as well without a ticket.

**What the machine does.** `run` in `ready` issues a ticket, held beside the worker's, since a crash still answers under the
worker's. `run-ended`, `run-failed` and `break-timeout` are checked against the run's ticket; `send-run` and `interrupt` carry
both. I built this part in a copy (`ticket-machine.patch`) to count:

- **SPEC section 5: 21 cells change**, all in table E, from "not valid" to `STALE`: those three events in the 7 states that
  hold a ticket but no run. No cell leads to a different state.
- **machine.test.ts: 18 of 34 tests fail** as it stands, and 17 still do after its ticket helper and 7 grid rows are updated.
  Many of the 10 property tests fail only because they replay scenarios 5, 10, 12 and 15.
- **TypeScript: 21 errors in 4 files** (controllers/engine.ts 2, machine.test 7, status.test 9, app-start.test 3).

| Item | Size |
|---|---|
| R2a. Machine, controller, machine.test.ts, SPEC section 5 | M |
| R2b. Second word: client.ts, worker.ts, worker-boot.ts, browser.py; the B3 tests rewritten; new wheel and snapshot | M |
| R2c. Docs: web/CLAUDE.md "Tickets", SPEC section 6, data-flow, test map | S |

## 3. Recommendation

**Drop R2.** The survey said to do it only if the simple fix fell short. It did not. R2 would replace one correct scheme with
another, keep the repeat, and rewrite about half of the machine's tests. Its one real gain is uniformity: a late timer or answer
would be dropped by its ticket and not only by `clearTimeout` and by a promise settling once. Tests already pin those.

Do instead:

1. **The paste fix (S).** The only case here in which a visitor loses something.
2. **One Python test (S)** for the unpinned row: with the Break flag left set, the page's reads answer as before.
3. Leave the `Atomics.exchange` patch in the icebox, and take R2 off the "after the audit" list.

Reopen R2 if a run can ever be sent before the last one has answered (a queue of runs in the worker). Today's scheme depends
on there being one run at a time.

## Verified, and not

**Verified by running:** the model; the two Node scripts against a wheel built from efb25ebd; the two CPython scripts; the paste
bug and its fix; the counts of cells, tests and type errors.

**Not verified:** any real browser (Safari, Firefox and Chromium were not run, and the paste bug was not clicked through in the
page); the snapshot start, as Node used the normal boot; the second word (R2b) in Pyodide, which is modelled only; sizes are
judgment. The model abstracts Python to a few signal checks per phase and assumes stores are seen in order.

**Side effect:** the Node runs made Pyodide download its packages into the main checkout's `web/node_modules` (ignored by git).
