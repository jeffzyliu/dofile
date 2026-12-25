import type { Graph } from "#app/types.ts";

/** The card the graph is drawn on: its own background when the run drew the plot dark (the card follows the run's
 *  theme). A .png from the files has its own colors, which are not known: it is always on the light card. */
export const cardTheme = (g: Graph) => (g.from === "run" ? g.theme : "light");
