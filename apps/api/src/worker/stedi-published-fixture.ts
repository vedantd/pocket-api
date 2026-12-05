import { STEDI_ELIGIBILITY_URL } from "./stedi-coverage";
import { isStediTestKey } from "./stedi-test-key";

// Exact subscriber-only medical active fixture from Stedi's mock requests
// documentation (operator-provided expanded example, 2026-12-05).
// No service date is supplied.
const fixture = {
  payerId: "87726",
  provider: {
    name: { organization: "Provider Name" },
    npi: "1999999984",
  },
  subscriber: {
    name: { person: { firstName: "Jane", lastName: "Doe" } },
    memberId: "UHC123456",
    dateOfBirth: "1971-01-01",
  },
  encounter: { services: [{ value: "30", system: "STC" }] },
};

export type PublishedFixtureResult =
  | "FIXTURE_ACCEPTED"
  | "TEST_KEY_REQUIRED"
  | "HTTP_REJECTED"
  | "PROVIDER_ISSUES"
  | "RESPONSE_MISMATCH"
  | "UNCERTAIN";

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// This is a fixture acceptance diagnostic, not eligibility evidence.
// No dated verification, worker dispatch, or clinical record is created.
export async function checkStediPublishedFixture(
  key: string,
  transport: typeof fetch = fetch,
): Promise<PublishedFixtureResult> {
  // Stedi's official SDK example explicitly requires the test_ prefix.
  if (!isStediTestKey(key)) {
    return "TEST_KEY_REQUIRED";
  }
  const signal = AbortSignal.timeout(12_000);
  try {
    const response = await transport(STEDI_ELIGIBILITY_URL, {
      method: "POST",
      headers: {
        Authorization: key,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(fixture),
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return "HTTP_REJECTED";
    }
    if (
      response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/json" ||
      !response.body
    ) {
      await response.body?.cancel();
      return "UNCERTAIN";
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
        if (bytes > 1024 * 1024 || signal.aborted) {
          await reader.cancel();
          return "UNCERTAIN";
        }
        raw += decoder.decode(value, { stream: true });
      }
      if (signal.aborted) return "UNCERTAIN";
      const response = object(JSON.parse(raw + decoder.decode()));
      if (!response) return "UNCERTAIN";
      if (
        (response.errors !== undefined &&
          (!Array.isArray(response.errors) || response.errors.length !== 0)) ||
        (response.warnings !== undefined &&
          (!Array.isArray(response.warnings) || response.warnings.length !== 0))
      ) {
        return "PROVIDER_ISSUES";
      }
      const subscriber = object(response.subscriber);
      const person = object(object(subscriber?.name)?.person);
      if (
        typeof response.id !== "string" ||
        !/^ec_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          response.id,
        ) ||
        response.payerId !== fixture.payerId ||
        response.dependent != null ||
        subscriber?.memberId !== fixture.subscriber.memberId ||
        subscriber.dateOfBirth !== fixture.subscriber.dateOfBirth ||
        typeof person?.firstName !== "string" ||
        person.firstName.trim().toUpperCase() !== "JANE" ||
        typeof person.lastName !== "string" ||
        person.lastName.trim().toUpperCase() !== "DOE" ||
        !Array.isArray(response.plans) ||
        response.plans.length === 0
      ) {
        return "RESPONSE_MISMATCH";
      }
      return "FIXTURE_ACCEPTED";
    } finally {
      reader.releaseLock();
    }
  } catch {
    return "UNCERTAIN";
  }
}
