const COMMUNITY = ["reghdfe", "esttab", "estout", "outreg2", "ivreg2", "xtivreg2", "ftools", "winsor2"];

/** Null: no note. A temporary name from an earlier run (r(601)) has none, as the engine's own line explains it. */
export function noteFor(rc: number, error: string | null): string | null {
  if (!error) return null;
  if (rc === 622 && /nothing to restore/.test(error)) {
    return "Nothing was preserved. A run restores its data when it ends, so put preserve and restore in the same run.";
  }
  const m = rc === 199 ? /command (\S+) is unrecognized/.exec(error) : null;
  if (m && COMMUNITY.includes(m[1])) {
    return `${m[1]} is a community command. OpenDTA, the engine behind dofile, doesn't include it.`;
  }
  return null;
}
