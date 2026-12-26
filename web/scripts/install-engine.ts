// `pandas`: only for checking `export sasxport`, which the page cannot run. `mock`: names micropip treats as installed,
// so that neither they nor their libraries are loaded.
import { readFileSync } from "node:fs";

import type { PyodideAPI } from "pyodide";

import { extraWheelsDir, wheelDir, wheels } from "./lib/wheels.ts";

export async function installEngine(py: PyodideAPI, { pandas = false, mock = [] as string[] } = {}): Promise<string> {
  await py.loadPackage(pandas ? ["micropip", "pandas"] : "micropip", { messageCallback: () => {} });

  const names: string[] = [];
  const put = (dir: string, name: string) => {
    py.FS.writeFile(`/tmp/${name}`, readFileSync(`${dir}/${name}`));
    names.push(name);
  };

  const { dofile: wheel, extras } = wheels();
  put(wheelDir, wheel);
  for (const f of extras) put(extraWheelsDir, f);

  await py.runPythonAsync(
    `import micropip
for n in ${JSON.stringify(mock)}: micropip.add_mock_package(n, "999")
await micropip.install(${JSON.stringify(names.map((n) => `emfs:/tmp/${n}`))})`,
  );
  return wheel;
}
