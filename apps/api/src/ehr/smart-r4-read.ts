// Public development sandbox only; never use real patient identifiers.
const base = "https://r4.smarthealthit.org";
const maxBytes = 256 * 1024;
const timeoutMs = 10000;

type ResourceType = "Patient" | "Coverage" | "Appointment";
type FailureCode =
  | "SANDBOX_NOT_CONFIRMED"
  | "INVALID_FIXTURE_ID"
  | "TRANSPORT_FAILURE"
  | "HTTP_REJECTED"
  | "INVALID_RESPONSE"
  | "RESPONSE_TOO_LARGE";

export type SandboxReadResult =
  | {
      kind: "READ";
      patient: unknown;
      coverage: unknown;
      appointment: unknown;
    }
  | { kind: "REVIEW"; reason: FailureCode };

export interface SandboxFixtureIds {
  patient: string;
  coverage: string;
  appointment: string;
}

class ReadFailure extends Error {
  constructor(readonly reason: FailureCode) {
    super(reason);
  }
}

function validId(value: unknown): value is string {
  // Dot segments must not be interpreted as URL path navigation.
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9.-]{1,64}$/.test(value) &&
    value !== "." &&
    value !== ".."
  );
}

async function readBounded(response: Response): Promise<unknown> {
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  if (type !== "application/fhir+json" && type !== "application/json") {
    throw new ReadFailure("INVALID_RESPONSE");
  }
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw new ReadFailure("RESPONSE_TOO_LARGE");
  }
  if (!response.body) throw new ReadFailure("INVALID_RESPONSE");

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  let complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new ReadFailure("RESPONSE_TOO_LARGE");
      json += decoder.decode(value, { stream: true });
    }
    complete = true;
    json += decoder.decode();
    return JSON.parse(json) as unknown;
  } catch (failure) {
    if (failure instanceof ReadFailure) throw failure;
    throw new ReadFailure("INVALID_RESPONSE");
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function readResource(
  type: ResourceType,
  id: string,
  transport: typeof fetch,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await transport(base + "/" + type + "/" + id, {
    method: "GET",
    headers: { Accept: "application/fhir+json" },
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal,
  });
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => undefined);
    throw new ReadFailure("HTTP_REJECTED");
  }
  let resource: unknown;
  try {
    resource = await readBounded(response);
  } catch (failure) {
    if (!response.body?.locked) {
      void response.body?.cancel().catch(() => undefined);
    }
    throw failure;
  }
  if (
    !resource ||
    typeof resource !== "object" ||
    !("resourceType" in resource) ||
    resource.resourceType !== type ||
    !("id" in resource) ||
    resource.id !== id
  ) {
    throw new ReadFailure("INVALID_RESPONSE");
  }
  return resource;
}

// Internal operator-only entrypoint. The IDs must be independently verified
// synthetic fixtures on this exact public development server. Never expose
// this function as an arbitrary URL fetcher or send locally stored IDs.
export async function readSmartR4Visit(
  ids: SandboxFixtureIds,
  sandboxConfirmed: boolean,
  transport: typeof fetch = fetch,
): Promise<SandboxReadResult> {
  if (sandboxConfirmed !== true) {
    return { kind: "REVIEW", reason: "SANDBOX_NOT_CONFIRMED" };
  }
  if (
    !validId(ids.patient) ||
    !validId(ids.coverage) ||
    !validId(ids.appointment)
  ) {
    return { kind: "REVIEW", reason: "INVALID_FIXTURE_ID" };
  }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const patient = await readResource(
      "Patient",
      ids.patient,
      transport,
      signal,
    );
    const coverage = await readResource(
      "Coverage",
      ids.coverage,
      transport,
      signal,
    );
    const appointment = await readResource(
      "Appointment",
      ids.appointment,
      transport,
      signal,
    );
    return { kind: "READ", patient, coverage, appointment };
  } catch (failure) {
    return {
      kind: "REVIEW",
      reason:
        failure instanceof ReadFailure ? failure.reason : "TRANSPORT_FAILURE",
    };
  }
}
