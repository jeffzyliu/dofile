// A .dta file's tab (docs/design/SPEC.md, section 3.11): two bars (the file's facts; the `use` command with Load and
// Copy) and the variables table. The table comes from call("describe_file", { path }): the file is read apart, so the
// data in memory, r() and the log stay untouched until Load. What was read stays in state/output.ts `dtaInfo`, since this view
// is unmounted when another tab is made active.

import { useEffect } from "preact/hooks";

import { workerReachable } from "#app/lib/engine/predicates.ts";
import { formatSize } from "#app/lib/files/bytes.ts";
import { baseName } from "#app/lib/files/tree.ts";
import { count } from "#app/lib/output/format.ts";
import { fileCommand } from "#stata/quote.ts";

import { engine } from "#app/state/engine.ts";
import { files } from "#app/state/files.ts";
import { showToast } from "#app/state/notices.ts";
import { dtaInfo } from "#app/state/output.ts";

import { readDta } from "#app/controllers/dta.ts";
import { runCommand } from "#app/controllers/run.ts";

import { CommandBar } from "#app/ui/controls/CommandBar.tsx";
import { Icon } from "#app/ui/controls/Icon.tsx";
import { VarTable } from "#app/ui/controls/VarTable.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

const NOTE = " the data in memory is untouched until you press Load.";

export function DtaView({ path }: { path: string }) {
  const file = files.value.find((f) => f.path === path);
  const key = file ? `${file.size}:${file.mtime}` : "none";
  const up = workerReachable(engine.value);
  const root = useFocusTarget<HTMLDivElement>("dta-load", {
    get: (own) => own?.querySelector<HTMLElement>("button:not([disabled])") ?? null,
  });
  useEffect(() => {
    if (!up || dtaInfo.value[path]?.key === key) return;
    readDta(path, key);
  }, [path, key, up]);

  const info = dtaInfo.value[path]?.result;
  const summary = info && !("error" in info) ? info : null;
  const made = fileCommand("use", path);
  const name = baseName(path);
  const load = async (command: string) => {
    const requested = runCommand(command);
    if (requested.how !== "started") return; // it did not run: refused
    const r = await requested.done;
    showToast(r.rc === 0 ? `Loaded ${name}` : `Couldn't load ${name}: r(${r.rc})`, r.rc === 0 ? undefined : "error");
  };
  return (
    <div class="dta-view" ref={root}>
      <div class="bar">
        <Icon name="file" />
        <b>{path}</b>
        {summary && ` · ${count(summary.nobs)} obs · ${count(summary.nvars)} vars`}
        {file && ` · ${formatSize(file.size)}`}
      </div>
      <CommandBar
        made={made}
        row="bar"
        code="cmd"
        button="btn primary"
        verb="Load"
        copyLabel="Copy the use command"
        what={`load ${name}`}
        run={load}
      />
      {info && "error" in info && <p class="note">Couldn't read this file: {info.error}</p>}
      {summary && (
        <div class="dta-body">
          <VarTable variables={summary.variables} />
          <p class="note">
            Read with <code>describe using</code>;{NOTE}
          </p>
        </div>
      )}
    </div>
  );
}
