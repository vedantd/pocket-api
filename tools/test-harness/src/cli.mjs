import { parseArgs } from "./config.mjs";
import { runScenarios, selectScenarios } from "./runner.mjs";
import { scenarios } from "./scenarios.mjs";

async function main() {
  const config = parseArgs(process.argv.slice(2), process.env);
  const selected = selectScenarios(scenarios, config);
  if (config.list) {
    for (const scenario of selected) {
      console.log(scenario.id, scenario.suite, scenario.title);
    }
    return;
  }
  const results = await runScenarios(selected, { origin: config.origin });
  for (const result of results) {
    console.log(result.id, result.status, result.durationMs + "ms");
  }
  if (results.some((result) => result.status === "failed")) {
    process.exitCode = 1;
  }
}

main().catch(() => {
  // CLI arguments and environment values are intentionally not echoed.
  console.error("Harness configuration or scenario selection failed.");
  process.exitCode = 1;
});
