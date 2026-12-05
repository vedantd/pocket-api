import type {
  CoverageProvider,
  CoverageProviderRequest,
  CoverageProviderResult,
} from "./coverage-provider";
import {
  buildStediCoverageRequest,
  normalizeStediCoverage,
  STEDI_ELIGIBILITY_URL,
} from "./stedi-coverage";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const uncertain = { kind: "UNCERTAIN" } as const;

// No default transport or environment lookup. The worker entrypoint does
// not activate this adapter until sandbox fixtures are verified. Tests inject
// a transport that never sends requests to Stedi.
export class StediCoverageProvider implements CoverageProvider {
  readonly name = "STEDI" as const;

  constructor(
    private readonly apiKey: string,
    private readonly transport: typeof fetch,
  ) {
    if (!/^[A-Za-z0-9._-]{1,256}$/.test(apiKey)) {
      throw new Error("Invalid Stedi configuration");
    }
  }

  async verify(
    request: CoverageProviderRequest,
  ): Promise<CoverageProviderResult> {
    const { snapshot, signal } = request;
    if (signal.aborted) return uncertain;
    const body = buildStediCoverageRequest(snapshot);
    if (!body) return { kind: "REJECTED" };
    const combined = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    try {
      const response = await this.transport(STEDI_ELIGIBILITY_URL, {
        method: "POST",
        headers: {
          Authorization: this.apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        cache: "no-store",
        signal: combined,
      });
      // No automatic retry once dispatch starts. Even a non-success HTTP
      // response is not proof that the payer did not receive a transaction.
      if (
        !response.ok ||
        !response.body ||
        response.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() !== "application/json"
      ) {
        await response.body?.cancel();
        return uncertain;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let bytes = 0;
      let raw = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_RESPONSE_BYTES || combined.aborted) {
            await reader.cancel();
            return uncertain;
          }
          raw += decoder.decode(value, { stream: true });
        }
        if (combined.aborted) return uncertain;
        raw += decoder.decode();
        return normalizeStediCoverage(JSON.parse(raw), snapshot);
      } finally {
        reader.releaseLock();
      }
    } catch {
      // No identifiers, API keys, payer response bodies or transport errors
      // leave the provider boundary.
      return uncertain;
    }
  }
}
