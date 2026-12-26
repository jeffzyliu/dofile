import type { About } from "#engine/types.ts";

import { chooseCap, factsOf } from "#engine/memcap.ts";

const q = new URLSearchParams(location.search);

/** Compiled in, so the page can show it with no engine running. A test compares it with what the engine says. */
export const ABOUT: Pick<About, "dofile" | "engine_commit" | "stata_version"> = __ABOUT__;

export const snapshotStart = q.get("snapshot") !== "0";

// null: no hook; "manual": no engine until the test starts it
export const testMode = q.get("test");

export const brotli = q.get("brotli") ?? undefined;

export const memcap = chooseCap(factsOf(navigator), q.get("memcap"));

/** In dev, the pages' server at this page's own host name, so that a phone on the LAN reaches it too. */
export const LANDING_URL = __SITE_URL__ ?? `${location.protocol}//${location.hostname}:${__DEV_SITE_PORT__}/`;

export const COMMANDS_URL = `${LANDING_URL}commands/`;

export const kbLog = q.has("kblog"); // an overlay of viewport events, to measure a phone's keyboard
