import { defineConfig, devices } from "@playwright/test";

import { LOCAL_EDITOR_URL, LOCAL_SITE_URL } from "./scripts/urls.ts";

const sitePort = Number(new URL(LOCAL_SITE_URL).port);
const editorPort = Number(new URL(LOCAL_EDITOR_URL).port);

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts", // refuses a server that serves another folder's build
  // a whole test; the engine-ready waits inside it are 300 s each, and some tests start the engine twice
  timeout: 600_000,
  reporter: "list",
  // A relative URL is the editor's. The landing and commands pages are another origin, which the tests spell.
  use: { baseURL: LOCAL_EDITOR_URL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: [
    {
      command: `npx vite preview --mode site --port ${sitePort} --strictPort`,
      port: sitePort,
      reuseExistingServer: true,
    },
    { command: `npx vite preview --port ${editorPort} --strictPort`, port: editorPort, reuseExistingServer: true },
  ],
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    // On Linux, WebKit now and then cancels the first navigation to a page with Cross-Origin-Opener-Policy (WebKit bug
    // 325840, Playwright issue 42957), and page.goto then waits out the whole test timeout. The test still fails, but
    // after a minute, not ten.
    { name: "webkit", use: { ...devices["Desktop Safari"], navigationTimeout: 60_000 } },
    // emulation: viewport and touch, not a real phone keyboard
    { name: "iphone", use: { ...devices["iPhone 15"], navigationTimeout: 60_000 } },
  ],
});
