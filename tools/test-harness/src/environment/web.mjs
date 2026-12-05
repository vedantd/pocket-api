import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { childEnvironment } from "./command.mjs";

const require = createRequire(import.meta.url);
const webDirectory = fileURLToPath(
  new URL("../../../../apps/web/", import.meta.url),
);
export const webOrigin = "http://127.0.0.1:3000";

export async function withWeb(operation) {
  // The production build embeds a fixed upstream. Run only on an isolated
  // CI runner, never against a developer's persistent stack.
  if (
    process.env.CI !== "true" ||
    process.env.CLEARCHECK_BROWSER !== "disposable-ci-only"
  ) {
    throw new Error("Browser harness requires a disposable CI runner");
  }
  const child = spawn(
    process.execPath,
    [
      require.resolve("next/dist/bin/next"),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3000",
    ],
    {
      cwd: webDirectory,
      env: childEnvironment({
        NODE_ENV: "production",
        API_INTERNAL_ORIGIN: "http://127.0.0.1:3001",
        NEXT_TELEMETRY_DISABLED: "1",
      }),
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  let ended = false;
  let ready = false;
  let failure;
  let failed = false;
  const done = new Promise((resolve) => {
    child.once("error", () => {
      ended = true;
      resolve();
    });
    child.once("exit", () => {
      ended = true;
      resolve();
    });
  });
  child.stdout.on("data", (chunk) => {
    if (chunk.toString().includes("Ready in")) ready = true;
  });
  try {
    const deadline = performance.now() + 30000;
    while (!ready && !ended && performance.now() < deadline) {
      await delay(100);
    }
    if (!ready || ended) throw new Error("Owned web process did not start");
    const health = await fetch(webOrigin + "/v1/health/live", {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!health.ok || (await health.json()).status !== "ok") {
      throw new Error("Web proxy liveness failed");
    }
    await operation(webOrigin);
    if (ended) throw new Error("Web process exited during browser test");
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    if (!ended) {
      child.kill("SIGTERM");
      await Promise.race([done, delay(5000, undefined, { ref: false })]);
    }
    if (!ended) {
      child.kill("SIGKILL");
      await Promise.race([done, delay(3000, undefined, { ref: false })]);
    }
  }
  if (!ended) {
    const cleanup = new Error("Owned web process failed to terminate");
    if (failed) {
      throw new AggregateError([failure, cleanup], "Browser scenario failed");
    }
    throw cleanup;
  }
  if (failed) throw failure;
}
