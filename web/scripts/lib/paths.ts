// without a trailing slash
import { fileURLToPath } from "node:url";

export const repo = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
export const web = `${repo}/web`;
