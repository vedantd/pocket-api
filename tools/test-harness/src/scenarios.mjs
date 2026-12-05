// This read-only first scenario proves the configured web origin reaches
// the API. It never seeds, mutates or assumes ownership of a live database.
export const scenarios = [
  {
    id: "CC-SMOKE-001",
    suite: "smoke",
    provider: "mock",
    title: "Web proxy liveness",
    async run({ origin, fetcher = fetch }) {
      const response = await fetcher(origin + "/v1/health/live", {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status !== 200) throw new Error("Liveness failed");
      const body = await response.json();
      if (body.status !== "ok") throw new Error("Liveness contract failed");
    },
  },
];
