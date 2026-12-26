import { dtaInfo } from "#app/state/output.ts";

import { call } from "./engine.ts";

const asking = new Map<string, string>(); // path to the key being asked about

export function readDta(path: string, key: string) {
  // the tab may be unmounted and mounted again while the first answer is awaited
  if (dtaInfo.peek()[path]?.key === key || asking.get(path) === key) return;

  asking.set(path, key);
  call("describe_file", { path })
    .then(
      (result) => {
        dtaInfo.value = { ...dtaInfo.value, [path]: { key, result } };
      },
      () => {},
    )
    .finally(() => {
      if (asking.get(path) === key) asking.delete(path);
    });
}
