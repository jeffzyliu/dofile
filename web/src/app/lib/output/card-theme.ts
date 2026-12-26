import type { Graph } from "#app/types.ts";

// the colors of a .png opened from the files are not known, so it gets the light card
export const cardTheme = (g: Graph) => (g.from === "run" ? g.theme : "light");
