export type ClinicRole = "owner" | "administrator" | "staff" | "viewer";

export interface Clinic {
  id: string;
  name: string;
  npi: string;
  createdAt: string;
  role: ClinicRole;
}

export interface Actor {
  userId: string;
  email: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("API request failed");
    this.name = "ApiError";
    this.status = status;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

// Relative same-origin paths only. Never accept an absolute URL or forward
// a browser credential to another origin. Errors do not retain response data.
export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
  transport: typeof fetch = fetch,
): Promise<T> {
  if (!/^\/v1\/[a-zA-Z0-9/_-]+(?:\?[^#]*)?$/.test(path)) {
    throw new Error("Invalid API path");
  }
  const method = options.method ?? "GET";
  if (method === "GET" && options.body !== undefined) {
    throw new Error("GET cannot include a body");
  }
  const headers = new Headers({ Accept: "application/json" });
  const init: RequestInit = {
    method,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers,
  };
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  if (options.idempotencyKey) {
    headers.set("Idempotency-Key", options.idempotencyKey);
  }
  const result = await transport(path, init);
  if (!result.ok) throw new ApiError(result.status);
  if (result.status === 204) return undefined as T;
  if (!result.headers.get("content-type")?.includes("application/json")) {
    throw new ApiError(502);
  }
  return (await result.json()) as T;
}

export function getActor(signal?: AbortSignal): Promise<Actor> {
  return apiRequest<Actor>("/v1/auth/me", signal ? { signal } : {});
}

export function login(email: string, password: string) {
  return apiRequest<{ authenticated: true }>("/v1/auth/login", {
    method: "POST",
    body: { email, password },
  });
}

export function logout() {
  return apiRequest<void>("/v1/auth/logout", { method: "POST" });
}

export function listClinics(signal?: AbortSignal): Promise<Clinic[]> {
  return apiRequest<Clinic[]>("/v1/organizations", signal ? { signal } : {});
}

export function createClinic(name: string, npi: string) {
  return apiRequest<Clinic>("/v1/organizations", {
    method: "POST",
    body: { name, npi },
  });
}

export function clinicPath(clinicId: string, suffix: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      clinicId,
    ) ||
    !/^\/[a-zA-Z0-9/_-]+$/.test(suffix)
  ) {
    throw new Error("Invalid clinic resource");
  }
  return "/v1/organizations/" + clinicId + suffix;
}

export function startRegistration(email: string) {
  return apiRequest<{ accepted: true }>("/v1/auth/register", {
    method: "POST",
    body: { email },
  });
}

export function completeRegistration(token: string, password: string) {
  return apiRequest<void>("/v1/auth/register/complete", {
    method: "POST",
    body: { token, password },
  });
}

export async function googleSignInConfiguration(signal?: AbortSignal) {
  const result = await apiRequest<{ enabled: boolean; reviewerMode?: boolean }>(
    "/v1/auth/google/status",
    signal ? { signal } : {},
  );
  return {
    enabled: result.enabled === true,
    reviewerMode: result.enabled === true && result.reviewerMode === true,
  };
}

export async function googleSignInEnabled(signal?: AbortSignal) {
  return (await googleSignInConfiguration(signal)).enabled;
}

export async function startGoogleSignIn(transport: typeof fetch = fetch) {
  const result = await apiRequest<{ authorizationUrl: string }>(
    "/v1/auth/google/start",
    { method: "POST" },
    transport,
  );
  return googleAuthorizationDestination(result.authorizationUrl);
}

function googleAuthorizationDestination(value: string) {
  const url = new URL(value);
  if (
    url.origin !== "https://accounts.google.com" ||
    url.pathname !== "/o/oauth2/v2/auth" ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error("Invalid Google authorization destination");
  }
  return url.href;
}

export interface SignInMethods {
  password: boolean;
  google: boolean;
}

export function getSignInMethods(signal?: AbortSignal) {
  return apiRequest<SignInMethods>(
    "/v1/auth/google/methods",
    signal ? { signal } : {},
  );
}

export async function startGoogleLink(password: string) {
  const result = await apiRequest<{ authorizationUrl: string }>(
    "/v1/auth/google/link/start",
    { method: "POST", body: { password } },
  );
  return googleAuthorizationDestination(result.authorizationUrl);
}

export function confirmGoogleLink() {
  return apiRequest<void>("/v1/auth/google/link/confirm", { method: "POST" });
}

export interface ActiveSession {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export function listActiveSessions(signal?: AbortSignal) {
  return apiRequest<{ sessions: ActiveSession[]; truncated: boolean }>(
    "/v1/auth/sessions",
    signal ? { signal } : {},
  );
}

export function revokeSession(id: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  ) {
    throw new Error("Invalid session identifier");
  }
  return apiRequest<void>("/v1/auth/sessions/" + id, { method: "DELETE" });
}

export function revokeOtherSessions() {
  return apiRequest<void>("/v1/auth/sessions/revoke-others", {
    method: "POST",
  });
}
