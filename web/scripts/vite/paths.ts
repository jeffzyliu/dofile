import { resolve } from "node:path";

export const outDirOf = (config: { root: string; build: { outDir: string } }) =>
  resolve(config.root, config.build.outDir);
