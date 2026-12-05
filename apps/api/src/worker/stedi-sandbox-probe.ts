// Standalone sandbox smoke-test transport. Deliberately not a worker
// provider: no database input, arbitrary patient fields, or production mode.
// Stedi chooses the environment by API key type, not the hostname.
const URL = "https://healthcare.us.stedi.com/2026-06-01/eligibility-check";
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 15_000;

// Published example from Stedi's redesigned eligibility API announcement.
// Never derive this request from application records.
function requestBody(): string {
  return JSON.stringify({
    encounter: { services: [{ system: "STC", value: "30" }] },
    payerId: "87726",
    provider: { npi: "1999999984" },
    subscriber: {
      dateOfBirth: "1970-01-01",
      memberId: "UHC202649",
      name: { person: { firstName: "John", lastName: "Doe" } },
    },
  });
}

export type SandboxProbeResult =
  | "RESPONSE_RECEIVED"
  | "NOT_ACCEPTED"
  | "UNCERTAIN";

// Explicit transport dependency; no default fetch, CLI, environment loader,
// or activation from the application. A future sandbox-only launcher must
// establish key provenance independently before granting outbound access.
export async function probeStediSandbox(
  testKey: string,
  transport: typeof fetch,
  signal: AbortSignal,
): Promise<SandboxProbeResult> {
  if (signal.aborted || !/^[A-Za-z0-9._-]{1,256}$/.test(testKey)) {
    return "NOT_ACCEPTED";
  }

  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const combined = AbortSignal.any([signal, deadline]);
  try {
    const response = await transport(URL, {
      method: "POST",
      headers: {
        Authorization: testKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      redirect: "error",
      signal: combined,
      body: requestBody(),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return "NOT_ACCEPTED";
    }
    if (
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json") ||
      !response.body
    ) {
      await response.body?.cancel();
      return "UNCERTAIN";
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let body = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) {
          await reader.cancel();
          return "UNCERTAIN";
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
      const parsed: unknown = JSON.parse(body);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        return "UNCERTAIN";
      }
      // No raw response, member identity, key or payer status is returned.
      return "RESPONSE_RECEIVED";
    } finally {
      reader.releaseLock();
    }
  } catch {
    // Never log transport errors, which can contain request details.
    return "UNCERTAIN";
  }
}
