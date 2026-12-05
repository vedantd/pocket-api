import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { childEnvironment } from "./command.mjs";

const entry = fileURLToPath(
  new URL("../../../../apps/api/dist/worker/main.js", import.meta.url),
);

export async function withWorkers(database, count, operation) {
  if (count !== 1 && count !== 2) {
    throw new Error("Harness supports one or two synthetic workers");
  }
  const workers = [];
  try {
    for (let index = 0; index < count; index++) {
      const child = spawn(process.execPath, [entry], {
        env: childEnvironment({
          NODE_ENV: "test",
          COVERAGE_PROVIDER: "mock",
          WORKER_DATABASE_URL: database.workerUrl,
        }),
        stdio: "ignore",
      });
      const state = { child, ended: false, failed: false };
      state.done = new Promise((resolve) => {
        child.once("error", () => {
          state.failed = true;
          state.ended = true;
          resolve();
        });
        child.once("exit", (code) => {
          state.failed = code !== 0;
          state.ended = true;
          resolve();
        });
      });
      workers.push(state);
    }
    const result = await operation(() => {
      if (workers.some((worker) => worker.ended)) {
        throw new Error("Harness worker exited unexpectedly");
      }
    });
    if (workers.some((worker) => worker.ended)) {
      throw new Error("Harness worker exited unexpectedly");
    }
    return result;
  } finally {
    await Promise.all(
      workers.map(async (state) => {
        if (!state.ended) {
          state.child.kill("SIGTERM");
          await Promise.race([state.done, delay(5000)]);
        }
        if (!state.ended) {
          state.child.kill("SIGKILL");
          await Promise.race([state.done, delay(3000)]);
        }
      }),
    );
    if (workers.some((worker) => !worker.ended)) {
      // The database must not outlive the callback's worker processes.
      // A failed shutdown is reported without child environment or output.
      console.error("Harness worker shutdown deadline exceeded");
    }
  }
}
