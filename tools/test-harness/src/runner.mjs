// Scenarios own their setup and cleanup. The runner provides selection,
// deterministic ordering and sanitized failure summaries, not app internals.
export function selectScenarios(registry, config) {
  const ids = new Set();
  for (const scenario of registry) {
    if (!/^CC-[A-Z]+-[0-9]{3}$/.test(scenario.id) || ids.has(scenario.id)) {
      throw new Error("Invalid or duplicate registered scenario");
    }
    ids.add(scenario.id);
  }
  const selected = registry.filter(
    (scenario) =>
      scenario.provider === config.provider &&
      (!config.suite || scenario.suite === config.suite) &&
      (!config.scenario || scenario.id === config.scenario),
  );
  if (selected.length === 0) {
    throw new Error("No matching scenarios are implemented");
  }
  return selected;
}

export async function runScenarios(scenarios, context) {
  const results = [];
  for (const scenario of scenarios) {
    const started = performance.now();
    let status = "passed";
    try {
      // Each scenario must implement bounded I/O and await its own cleanup.
      // Promise.race alone would abandon live mutations after a timeout.
      await scenario.run(context);
    } catch {
      // Do not emit arbitrary exception text: HTTP errors can include tokens,
      // member identifiers, or an upstream response body.
      status = "failed";
    }
    results.push({
      id: scenario.id,
      suite: scenario.suite,
      status,
      durationMs: Math.round(performance.now() - started),
    });
  }
  return results;
}
