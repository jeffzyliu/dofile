// Works one line at a time, so a quoted field that holds a line break colors its second line as a new row.

export const CSV_COLORS = 5; // app.css has .csv-c0 to .csv-c4

export function csvFields(line: string, sep: "," | "\t"): { from: number; to: number; col: number }[] {
  const out: { from: number; to: number; col: number }[] = [];
  let from = 0;
  let quoted = false;
  for (let i = 0; i <= line.length; i++) {
    const c = line[i];
    if (c === '"') {
      quoted = !quoted;
    } // "" inside quotes toggles twice: still inside
    else if (i === line.length || (c === sep && !quoted)) {
      out.push({ from, to: i, col: out.length });
      from = i + 1;
    }
  }
  return out;
}
