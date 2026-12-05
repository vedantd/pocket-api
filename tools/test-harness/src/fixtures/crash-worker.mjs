import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Database } = require("../../../../apps/api/dist/database/database.js");
const {
  processNextCoverage,
} = require("../../../../apps/api/dist/worker/process-next-coverage.js");

// This subprocess is a harness fixture, not a production worker entrypoint.
// It cannot invoke a real provider and only accepts the disposable DB URL.
async function main() {
  const url = new URL(process.env.WORKER_DATABASE_URL ?? "");
  if (
    process.env.NODE_ENV !== "test" ||
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "harness_worker" ||
    url.pathname !== "/clearcheck_harness" ||
    !process.send
  ) {
    throw new Error("Invalid crash fixture environment");
  }
  const db = new Database(url.href);
  try {
    await processNextCoverage(db, {
      name: "MOCK",
      async verify({ signal }) {
        // processNextCoverage calls verify only after committed dispatch.
        process.send("provider-entered");
        return new Promise((resolve) => {
          if (signal.aborted) resolve({ kind: "UNCERTAIN" });
          else
            signal.addEventListener(
              "abort",
              () => resolve({ kind: "UNCERTAIN" }),
              { once: true },
            );
        });
      },
    });
  } finally {
    await db.onApplicationShutdown();
  }
}

main().then(
  () => {
    process.disconnect?.();
  },
  () => {
    process.exitCode = 1;
    process.disconnect?.();
  },
);
