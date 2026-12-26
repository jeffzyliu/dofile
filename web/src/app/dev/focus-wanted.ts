// The file tree's waiting focus request, as the tests read it.

import { computed } from "@preact/signals-core";

import { focusRequest, fromAnywhere } from "#app/state/focus-targets.ts";

export const focusWanted = computed<{ path: string | null; anywhere?: boolean } | null>(() => {
  const request = focusRequest.value;
  if (request?.name !== "tree") return null;
  return request.key !== undefined ? { path: request.key } : { path: null, anywhere: request.from === fromAnywhere };
});
