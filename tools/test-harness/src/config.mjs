// The first slice intentionally accepts only loopback targets. Later suites
// can provision their own disposable services without touching a running app.
const suites = new Set([
  "smoke",
  "browser",
  "api",
  "database",
  "concurrency",
  "resilience",
  "sandbox",
]);

export function loopbackOrigin(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.origin !== value ||
    !url.port
  ) {
    throw new Error("Harness target must be an explicit loopback HTTP origin");
  }
  return url.origin;
}

export function parseArgs(args, env = {}) {
  const config = {
    suite: null,
    scenario: null,
    provider: "mock",
    list: false,
    origin: loopbackOrigin(
      env.HARNESS_WEB_ORIGIN ?? "http://127.0.0.1:3000",
    ),
  };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (seen.has(flag)) throw new Error("Duplicate harness option");
    seen.add(flag);
    if (flag === "--list") {
      config.list = true;
      continue;
    }
    if (!["--suite", "--scenario", "--provider"].includes(flag)) {
      throw new Error("Unknown harness option");
    }
    const value = args[++index];
    if (!value || value.startsWith("--")) {
      throw new Error("Harness option requires a value");
    }
    if (flag === "--suite") {
      if (!suites.has(value)) throw new Error("Unknown harness suite");
      config.suite = value;
    } else if (flag === "--scenario") {
      if (!/^CC-[A-Z]+-[0-9]{3}$/.test(value)) {
        throw new Error("Invalid scenario identifier");
      }
      config.scenario = value;
    } else {
      if (!["mock", "stedi-sandbox"].includes(value)) {
        throw new Error("Unknown provider profile");
      }
      config.provider = value;
    }
  }

  // External provider tests must never be selected implicitly, including
  // when a developer happens to have a provider key in their environment.
  if (config.provider === "stedi-sandbox") {
    if (config.suite !== "sandbox" || env.CI) {
      throw new Error("Sandbox requires an explicit local sandbox suite");
    }
    if (env.HARNESS_ALLOW_STEDI_SANDBOX !== "yes") {
      throw new Error("Sandbox requires explicit local opt-in");
    }
  } else if (config.suite === "sandbox") {
    throw new Error("Sandbox requires the stedi-sandbox provider profile");
  }
  return Object.freeze(config);
}
