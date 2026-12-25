import type { StatusPart } from "#app/lib/engine/status.ts";

/** "Graphs loading" and a ring of its percent while the graphics part downloads after the start. Not a live region. */
export function GraphsLoading({ g }: { g: Extract<StatusPart, { t: "graphs" }> }) {
  return (
    <span
      class="graphs-loading"
      data-graphics="fetching"
      role="progressbar"
      aria-label={g.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(g.percent)}
      title={g.title}
    >
      <svg class="ring" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6" pathLength="100" />
        <circle cx="8" cy="8" r="6" pathLength="100" stroke-dasharray={`${g.percent} 100`} />
      </svg>
      <span class="graphs-loading-words" aria-hidden="true">
        Graphs loading
      </span>
    </span>
  );
}
