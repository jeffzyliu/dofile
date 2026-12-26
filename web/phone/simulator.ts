// An iPhone simulator of the phone check's own, and the UI test that drives Safari in it (driver/Driver.swift).
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { waitFor } from "./wait.ts";

const DEVICE = "com.apple.CoreSimulator.SimDeviceType.iPhone-16"; // 393 px wide
const NAME = "dofile-phone-check-"; // then the process id of the check that made it

const simctl = (...args: string[]) =>
  execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8", stdio: "pipe" }).trim();

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Delete the simulators of checks that were killed before they could. */
function sweep() {
  const { devices } = JSON.parse(simctl("list", "devices", "--json")) as {
    devices: Record<string, { name: string; udid: string }[]>;
  };

  for (const { name, udid } of Object.values(devices).flat())
    if (name.startsWith(NAME) && !alive(Number(name.slice(NAME.length)))) simctl("delete", udid);
}

/** The newest iOS runtime installed. */
function newestRuntime() {
  const { runtimes } = JSON.parse(simctl("list", "runtimes", "--json")) as {
    runtimes: { platform: string; version: string; identifier: string; isAvailable: boolean }[];
  };

  const ios = runtimes
    .filter((r) => r.platform === "iOS" && r.isAvailable)
    .sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true }));
  const newest = ios.at(-1);
  if (!newest) throw new Error("no iOS simulator runtime is installed (Xcode, Settings, Components)");
  return newest;
}

/** Make the simulator, boot it and start the driver in it. `folder` takes the log, the driver's files and its build. */
export async function startPhone(folder: string) {
  sweep();
  const runtime = newestRuntime();
  const udid = simctl("create", `${NAME}${process.pid}`, DEVICE, runtime.identifier);

  let driver: ChildProcess | undefined;
  const remove = () => {
    if (driver?.exitCode === null) driver.kill("SIGKILL");
    simctl("delete", udid); // shuts it down first
  };

  try {
    simctl("boot", udid);
    simctl("bootstatus", udid);

    // a new phone's first keyboard shows a lesson on sliding over the keys, in place of the keys
    simctl(
      ...["spawn", udid, "defaults", "write", "com.apple.keyboard.preferences"],
      ...["DidShowContinuousPathIntroduction", "-bool", "true"],
    );

    const logFile = resolve(folder, "xcodebuild.log");
    const log = openSync(logFile, "w");
    const commandFile = resolve(folder, "command.json");
    rmSync(commandFile, { force: true });
    rmSync(resolve(folder, "answer-0.txt"), { force: true });

    driver = spawn(
      "xcodebuild",
      [
        ...["test", "-project", resolve(import.meta.dirname, "Phone.xcodeproj"), "-scheme", "driver"],
        ...["-destination", `id=${udid}`, "-derivedDataPath", resolve(folder, "build")],
      ],
      { stdio: ["ignore", log, log], env: { ...process.env, TEST_RUNNER_PHONE_DIR: folder } },
    );

    closeSync(log);
    const running = driver;

    const answered = async (id: number, timeout: number) => {
      const file = resolve(folder, `answer-${id}.txt`);
      await waitFor(
        "the driver's answer",
        () => {
          if (existsSync(file)) return true;
          if (running.exitCode !== null) throw new Error(`the UI test ended: see ${logFile}`);
          return false;
        },
        timeout,
      );
      const text = readFileSync(file, "utf8");
      rmSync(file);
      return text;
    };

    let sent = 0;
    const send = (command: { do: string; x?: number; y?: number; text?: string }) => {
      const id = ++sent;
      writeFileSync(`${commandFile}.new`, JSON.stringify({ id, ...command }));

      // whole or not there: the driver reads it at any moment
      renameSync(`${commandFile}.new`, commandFile);
      return answered(id, 60_000);
    };

    await answered(0, 300_000); // the driver's build is in it

    return {
      ios: runtime.version,
      /** Open an address in Safari. */
      open(url: string) {
        simctl("openurl", udid, url);
      },
      activate: () => send({ do: "activate" }),
      tap: (x: number, y: number) => send({ do: "tap", x, y }),
      type: (text: string) => send({ do: "type", text }),
      /** The on-screen keyboard's top edge on the screen, or null with none. */
      async keyboardTop() {
        const top = await send({ do: "keyboard" });
        return top === "none" ? null : Number(top);
      },
      screenshot(file: string) {
        simctl("io", udid, "screenshot", file);
      },
      remove,
    };
  } catch (e) {
    remove();
    throw e;
  }
}

export type Phone = Awaited<ReturnType<typeof startPhone>>;
