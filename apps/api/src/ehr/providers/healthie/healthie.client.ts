// Healthie-specific transport. No persistence, tenant lookup, or eligibility logic.
export const HEALTHIE_SANDBOX_URL = "https://staging-api.gethealthie.com/graphql";
export const HEALTHIE_API_VERSION = "2025-11-30";
const maxBytes = 64 * 1024;
const probeQuery = "query ClearCheckConnection { currentUser { id organization_id } }";

export interface HealthieSandboxConfig {
  apiKey: string;
  shard?: string;
}

export type HealthieProbeResult =
  | { kind: "CONNECTED"; userId: string; organizationId: string }
  | {
      kind: "REVIEW";
      reason:
        | "AUTH_REJECTED"
        | "RATE_LIMITED"
        | "HTTP_REJECTED"
        | "GRAPHQL_REJECTED"
        | "INVALID_RESPONSE"
        | "TRANSPORT_FAILURE";
    };

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9._-]{1,128}$/.test(value)
  );
}

function credential(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]{1,512}$/.test(value);
}

export function readHealthieSandboxConfig(
  env: NodeJS.ProcessEnv,
): HealthieSandboxConfig {
  if (
    env.NODE_ENV !== "development" ||
    env.HEALTHIE_SANDBOX_CONFIRMED !== "true" ||
    !credential(env.HEALTHIE_API_KEY)
  ) {
    throw new Error("Explicit Healthie sandbox configuration required");
  }
  const shard = env.HEALTHIE_AUTHORIZATION_SHARD;
  if (shard !== undefined && !credential(shard)) {
    throw new Error("Invalid Healthie shard configuration");
  }
  return {
    apiKey: env.HEALTHIE_API_KEY,
    ...(shard !== undefined ? { shard } : {}),
  };
}

async function boundedJson(response: Response): Promise<unknown> {
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  if (
    (type !== "application/json" &&
      type !== "application/graphql-response+json") ||
    Number(response.headers.get("content-length")) > maxBytes ||
    !response.body
  ) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("Invalid response");
  }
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
      if (size > maxBytes) throw new Error("Invalid response");
      json += decoder.decode(value, { stream: true });
    }
    complete = true;
    json += decoder.decode();
    return JSON.parse(json) as unknown;
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

// The public API surface only permits this fixed read-only operation.
// Never use an externally supplied GraphQL document or destination.
export async function probeHealthieSandbox(
  config: HealthieSandboxConfig,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HealthieProbeResult> {
  if (
    !credential(config.apiKey) ||
    (config.shard !== undefined && !credential(config.shard))
  ) {
    return { kind: "REVIEW", reason: "AUTH_REJECTED" };
  }
  const deadline = AbortSignal.timeout(10000);
  const requestSignal = signal
    ? AbortSignal.any([signal, deadline])
    : deadline;
  if (requestSignal.aborted) {
    return { kind: "REVIEW", reason: "TRANSPORT_FAILURE" };
  }
  let response: Response;
  try {
    response = await transport(HEALTHIE_SANDBOX_URL, {
      method: "POST",
      headers: {
        Authorization: "Basic " + config.apiKey,
        AuthorizationSource: "API",
        "Healthie-GraphQL-API-Version": HEALTHIE_API_VERSION,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(config.shard ? { AuthorizationShard: config.shard } : {}),
      },
      body: JSON.stringify({ query: probeQuery }),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: requestSignal,
    });
  } catch {
    return { kind: "REVIEW", reason: "TRANSPORT_FAILURE" };
  }
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => undefined);
    return {
      kind: "REVIEW",
      reason:
        response.status === 401 || response.status === 403
          ? "AUTH_REJECTED"
          : response.status === 429
            ? "RATE_LIMITED"
            : "HTTP_REJECTED",
    };
  }
  try {
    const envelope = object(await boundedJson(response));
    if (!envelope) return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    if (
      envelope.errors !== undefined &&
      (!Array.isArray(envelope.errors) || envelope.errors.length !== 0)
    ) {
      return { kind: "REVIEW", reason: "GRAPHQL_REJECTED" };
    }
    const user = object(object(envelope.data)?.currentUser);
    if (!identifier(user?.id) || !identifier(user?.organization_id)) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    return {
      kind: "CONNECTED",
      userId: user.id,
      organizationId: user.organization_id,
    };
  } catch {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
}
