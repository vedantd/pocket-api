import { probeStediSandbox } from "./stedi-sandbox-probe";

export function readSandboxKey(env: NodeJS.ProcessEnv): string {
  if (env.NODE_ENV !== "development") {
    throw new Error("Stedi probe requires explicit development mode");
  }
  if (env.STEDI_SANDBOX_CONFIRMED !== "true") {
    throw new Error("Confirm the key belongs to a Stedi sandbox account");
  }
  const key = env.STEDI_API_KEY;
  if (!key || !/^[A-Za-z0-9._-]{1,256}$/.test(key)) {
    throw new Error("A valid Stedi test API key is required");
  }
  return key;
}

async function main() {
  const key = readSandboxKey(process.env);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const result = await probeStediSandbox(key, fetch, controller.signal);
    console.log("Stedi sandbox probe: " + result);
    if (result !== "RESPONSE_RECEIVED") process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error(
      "Stedi sandbox probe refused or failed. Check development mode and test-key configuration.",
    );
    process.exitCode = 1;
  });
}
