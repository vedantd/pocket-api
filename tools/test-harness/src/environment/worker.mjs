import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { childEnvironment } from "./command.mjs";

const entry = fileURLToPath(
  new URL("../../../../apps/api/dist/worker/main.js", import.meta.url),
);

export async function withWorkers(database, count, operation) {
  if (![1, 2, 4, 8].includes(count)) {
    throw new Error("Harness supports 1, 2, 4 or 8 synthetic workers");
  }
  const workers = [];
  let result;
  let failure;
  let failed = false;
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
      const state = { child, ended: false };
      state.done = new Promise((resolve) => {
        child.once("error", () => {
          state.ended = true;
          resolve();
        });
        child.once("exit", () => {
          state.ended = true;
          resolve();
        });
      });
      workers.push(state);
    }
    result = await operation(() => {
      if (workers.some((worker) => worker.ended)) {
        throw new Error("Harness worker exited unexpectedly");
      }
    });
    if (workers.some((worker) => worker.ended)) {
      throw new Error("Harness worker exited unexpectedly");
    }
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    await Promise.all(
      workers.map(async (state) => {
        if (!state.ended) {
          state.child.kill("SIGTERM");
          await Promise.race([
            state.done,
            delay(5000, undefined, { ref: false }),
          ]);
        }
        if (!state.ended) {
          state.child.kill("SIGKILL");
          await Promise.race([
            state.done,
            delay(3000, undefined, { ref: false }),
          ]);
        }
      }),
    );
  }
  if (workers.some((worker) => !worker.ended)) {
    const cleanup = new Error("Harness worker shutdown deadline exceeded");
    if (failed) {
      throw new AggregateError([failure, cleanup], "Worker scenario failed");
    }
    throw cleanup;
  }
  if (failed) throw failure;
  return result;
}
