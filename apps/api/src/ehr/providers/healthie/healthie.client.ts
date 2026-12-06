import { canonicalSourceRevision } from "../../domain/source-revision";

// Healthie-specific transport. No persistence, tenant lookup, or eligibility logic.
export const HEALTHIE_SANDBOX_URL =
  "https://staging-api.gethealthie.com/graphql";
export const HEALTHIE_API_VERSION = "2025-11-30";
const maxBytes = 64 * 1024;
const probeQuery =
  "query ClearCheckConnection { currentUser { id organization_id } }";

export interface HealthieSandboxConfig {
  apiKey: string;
  shard?: string;
}

type HealthieFailure = {
  kind: "REVIEW";
  reason:
    | "AUTH_REJECTED"
    | "RATE_LIMITED"
    | "HTTP_REJECTED"
    | "GRAPHQL_REJECTED"
    | "INVALID_RESPONSE"
    | "TRANSPORT_FAILURE";
};

export type HealthieProbeResult =
  | { kind: "CONNECTED"; userId: string; organizationId: string }
  | HealthieFailure;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(value);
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

// Private transport; callers cannot supply arbitrary GraphQL documents.
async function executeRead(
  config: HealthieSandboxConfig,
  query: string,
  variables: Record<string, unknown>,
  transport: typeof fetch,
  signal?: AbortSignal,
): Promise<{ kind: "DATA"; data: Record<string, unknown> } | HealthieFailure> {
  if (
    !credential(config.apiKey) ||
    (config.shard !== undefined && !credential(config.shard))
  ) {
    return { kind: "REVIEW", reason: "AUTH_REJECTED" };
  }
  const deadline = AbortSignal.timeout(10000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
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
      body: JSON.stringify({ query, variables }),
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
    const data = object(envelope.data);
    if (!data) return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    return { kind: "DATA", data };
  } catch {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
}

export async function probeHealthieSandbox(
  config: HealthieSandboxConfig,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HealthieProbeResult> {
  const result = await executeRead(config, probeQuery, {}, transport, signal);
  if (result.kind !== "DATA") return result;
  const user = object(result.data.currentUser);
  if (!identifier(user?.id) || !identifier(user?.organization_id)) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
  return {
    kind: "CONNECTED",
    userId: user.id,
    organizationId: user.organization_id,
  };
}

const appointmentsQuery = `query ClearCheckAppointmentPage(
  $organization: ID!, $patient: ID!, $start: ISO8601DateTime!,
  $end: ISO8601DateTime!, $after: String
) {
  currentUser { id organization_id }
  appointments(
    organization_id: $organization, user_id: $patient, is_org: true,
    startDate: $start, endDate: $end, first: 25, after: $after,
    with_all_statuses: true, exclude_group_appointments: true,
    include_suborganizations: false, sort_by: "date_asc"
  ) {
    nodes {
      id organization_id appointment_category appointment_type_id is_group
      user_id date updated_at deleted_at confirmed client_confirmed
      pm_status(check_for_client_cancel: true)
    }
    page_info { has_next_page end_cursor }
  }
}`;

export interface HealthieAppointmentPageInput {
  expectedOrganizationId: string;
  syntheticPatientId: string;
  expectedGroupId?: string;
  start: string;
  end: string;
  after: string | null;
}

export interface HealthieAppointmentRecord {
  externalId: string;
  externalPatientId: string;
  externalTypeId: string;
  scheduledAt: string;
  sourceUpdatedAt: string;
  sourceStatus: string | null;
  providerConfirmed: boolean | null;
  clientConfirmed: boolean | null;
}

export type HealthieAppointmentPage =
  | {
      kind: "PAGE";
      appointments: HealthieAppointmentRecord[];
      nextCursor: string | null;
    }
  | HealthieFailure
  | { kind: "REVIEW"; reason: "INVALID_INPUT" | "SCOPE_MISMATCH" };

function validInstant(value: unknown): value is string {
  return typeof value === "string" && canonicalSourceRevision(value) !== null;
}

function cursor(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]{1,2048}$/.test(value);
}

// Operator-provisioned synthetic connection and patient only. No HTTP route.
export async function readHealthieAppointmentPage(
  config: HealthieSandboxConfig,
  input: HealthieAppointmentPageInput,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HealthieAppointmentPage> {
  if (
    !identifier(input.expectedOrganizationId) ||
    !identifier(input.syntheticPatientId) ||
    !validInstant(input.start) ||
    !validInstant(input.end) ||
    Date.parse(input.end) <= Date.parse(input.start) ||
    Date.parse(input.end) - Date.parse(input.start) > 31 * 86400000 ||
    (input.after !== null && !cursor(input.after))
  ) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const identity = await probeHealthieSandbox(config, transport, signal);
  if (identity.kind !== "CONNECTED") return identity;
  if (identity.organizationId !== input.expectedOrganizationId) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  const result = await executeRead(
    config,
    appointmentsQuery,
    {
      organization: input.expectedOrganizationId,
      patient: input.syntheticPatientId,
      start: input.start,
      end: input.end,
      after: input.after,
    },
    transport,
    signal,
  );
  if (result.kind !== "DATA") return result;
  const user = object(result.data.currentUser);
  if (
    user?.organization_id !== input.expectedOrganizationId ||
    user.id !== identity.userId
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  const page = object(result.data.appointments);
  const info = object(page?.page_info);
  if (
    !Array.isArray(page?.nodes) ||
    page.nodes.length > 25 ||
    typeof info?.has_next_page !== "boolean" ||
    (info.has_next_page &&
      (!cursor(info.end_cursor) ||
        info.end_cursor === input.after ||
        page.nodes.length === 0))
  ) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
  const parsed = parseAppointmentNodes(page.nodes, input, false);
  if (parsed.kind !== "PAGE") return parsed;
  return {
    kind: "PAGE",
    appointments: parsed.appointments,
    nextCursor:
      info.has_next_page && cursor(info.end_cursor) ? info.end_cursor : null,
  };
}

// Both readers enforce the same scope, revision and status contract.
function parseAppointmentNodes(
  nodes: unknown[],
  input: HealthieAppointmentPageInput,
  filterWindow: boolean,
): HealthieAppointmentPage {
  const appointments: HealthieAppointmentRecord[] = [];
  const seen = new Set<string>();
  for (const value of nodes) {
    const node = object(value);
    if (
      node?.organization_id !== input.expectedOrganizationId ||
      !Number.isSafeInteger(node.user_id) ||
      String(node.user_id) !== input.syntheticPatientId
    ) {
      return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
    }
    if (!identifier(node.id) || seen.has(node.id) || !validInstant(node.date)) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    seen.add(node.id);
    const outsideWindow =
      Date.parse(node.date) < Date.parse(input.start) ||
      Date.parse(node.date) > Date.parse(input.end);
    if (outsideWindow && filterWindow) continue;
    if (
      outsideWindow ||
      !(
        (node.appointment_category === "Individual" &&
          (node.is_group === false || node.is_group === null)) ||
        (node.appointment_category === null && node.is_group === false)
      ) ||
      typeof node.appointment_type_id !== "number" ||
      !Number.isSafeInteger(node.appointment_type_id) ||
      node.appointment_type_id <= 0 ||
      !validInstant(node.updated_at) ||
      node.deleted_at !== null ||
      (node.confirmed !== null && typeof node.confirmed !== "boolean") ||
      (node.client_confirmed !== null &&
        typeof node.client_confirmed !== "boolean") ||
      (node.pm_status !== null &&
        (typeof node.pm_status !== "string" || node.pm_status.length > 80))
    ) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    appointments.push({
      externalId: node.id,
      externalPatientId: input.syntheticPatientId,
      externalTypeId: String(node.appointment_type_id),
      scheduledAt: node.date,
      sourceUpdatedAt: node.updated_at,
      sourceStatus: node.pm_status,
      providerConfirmed: node.confirmed,
      clientConfirmed: node.client_confirmed,
    });
  }
  return { kind: "PAGE", appointments, nextCursor: null };
}

const patientAppointmentsQuery = `query ClearCheckPatientAppointments($patient: ID!) {
  currentUser { id organization_id }
  user(id: $patient, or_current_user: false, clear_notifs: false) {
    id organization_id is_patient user_group_id
    appointments {
      id organization_id appointment_category appointment_type_id is_group
      user_id date updated_at deleted_at confirmed client_confirmed
      pm_status(check_for_client_cancel: true)
    }
  }
}`;

// The pinned Healthie schema exposes a patient-scoped appointment array.
// Its server-side date filtering/pagination is not available. Restrict this
// to the approved single synthetic patient, reject oversized responses and
// filter the approved window locally. Never infer deletion from absence.
export async function readHealthiePatientAppointmentPage(
  config: HealthieSandboxConfig,
  input: HealthieAppointmentPageInput,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HealthieAppointmentPage> {
  if (
    !identifier(input.expectedOrganizationId) ||
    !identifier(input.syntheticPatientId) ||
    !validInstant(input.start) ||
    !validInstant(input.end) ||
    Date.parse(input.end) <= Date.parse(input.start) ||
    Date.parse(input.end) - Date.parse(input.start) > 31 * 86400000 ||
    input.after !== null
  ) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const identity = await probeHealthieSandbox(config, transport, signal);
  if (identity.kind !== "CONNECTED") return identity;
  if (identity.organizationId !== input.expectedOrganizationId) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  const result = await executeRead(
    config,
    patientAppointmentsQuery,
    { patient: input.syntheticPatientId },
    transport,
    signal,
  );
  if (result.kind !== "DATA") return result;
  const account = object(result.data.currentUser);
  const patient = object(result.data.user);
  if (
    account?.id !== identity.userId ||
    account.organization_id !== input.expectedOrganizationId ||
    patient?.id !== input.syntheticPatientId ||
    patient.organization_id !== input.expectedOrganizationId ||
    patient.is_patient !== true ||
    (input.expectedGroupId !== undefined &&
      patient.user_group_id !== input.expectedGroupId)
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  if (
    !Array.isArray(patient.appointments) ||
    patient.appointments.length > 100
  ) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
  return parseAppointmentNodes(patient.appointments, input, true);
}

const patientQuery = `query ClearCheckPatientPolicies($patient: ID!) {
  currentUser { id organization_id }
  user(id: $patient, or_current_user: false, clear_notifs: false) {
    id organization_id is_patient active first_name last_name dob user_group_id
    policies(active: false) {
      id user_id num group_num holder_relationship holder_first holder_last
      dob_to_use priority_type effective_start effective_end updated_at
      insurance_plan_id insurance_plan { id payer_id payer_name }
    }
  }
}`;

export interface HealthiePolicyRecord {
  externalId: string;
  externalPatientId: string;
  externalPlanId: string | null;
  sourcePayerId: string | null;
  sourcePayerName: string | null;
  memberId: string | null;
  groupNumber: string | null;
  sourceRelationship: string | null;
  subscriberFirstName: string | null;
  subscriberLastName: string | null;
  subscriberDateOfBirth: string | null;
  sourcePriority: string | null;
  effectiveStart: string | null;
  effectiveEnd: string | null;
  sourceUpdatedAt: string | null;
}

export interface HealthiePatientRecord {
  externalId: string;
  active: boolean;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

export type HealthiePatientPolicies =
  | {
      kind: "READ";
      patient: HealthiePatientRecord;
      policies: HealthiePolicyRecord[];
    }
  | HealthieFailure
  | { kind: "REVIEW"; reason: "INVALID_INPUT" | "SCOPE_MISMATCH" };

function validDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "9998-12-31"
  ) {
    return false;
  }
  const date = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function boundedText(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    value.trim().length > 0 &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}

function nullableText(value: unknown, max: number): value is string | null {
  return value === null || boundedText(value, max) || value === "";
}

function nullableInstant(value: unknown): value is string | null {
  return value === null || validInstant(value);
}

function parsePolicy(
  value: unknown,
  patientId: string,
): HealthiePolicyRecord | undefined {
  const policy = object(value);
  if (
    !policy ||
    policy.user_id !== patientId ||
    !identifier(policy.id) ||
    !nullableText(policy.num, 100) ||
    !nullableText(policy.group_num, 100) ||
    !nullableText(policy.holder_relationship, 80) ||
    !nullableText(policy.holder_first, 100) ||
    !nullableText(policy.holder_last, 100) ||
    !(policy.dob_to_use === null || validDate(policy.dob_to_use)) ||
    !nullableText(policy.priority_type, 80) ||
    !nullableInstant(policy.effective_start) ||
    !nullableInstant(policy.effective_end) ||
    !nullableInstant(policy.updated_at) ||
    !(policy.insurance_plan_id === null || identifier(policy.insurance_plan_id))
  ) {
    return undefined;
  }
  if (
    policy.effective_start &&
    policy.effective_end &&
    Date.parse(policy.effective_start) > Date.parse(policy.effective_end)
  ) {
    return undefined;
  }
  const plan = object(policy.insurance_plan);
  if (
    policy.insurance_plan !== null &&
    (!plan ||
      !identifier(plan.id) ||
      plan.id !== policy.insurance_plan_id ||
      !nullableText(plan.payer_id, 128) ||
      !nullableText(plan.payer_name, 160))
  ) {
    return undefined;
  }
  return {
    externalId: policy.id,
    externalPatientId: patientId,
    externalPlanId: policy.insurance_plan_id,
    sourcePayerId:
      plan && nullableText(plan.payer_id, 128) ? plan.payer_id : null,
    sourcePayerName:
      plan && nullableText(plan.payer_name, 160) ? plan.payer_name : null,
    memberId: policy.num,
    groupNumber: policy.group_num,
    sourceRelationship: policy.holder_relationship,
    subscriberFirstName: policy.holder_first,
    subscriberLastName: policy.holder_last,
    subscriberDateOfBirth: policy.dob_to_use,
    sourcePriority: policy.priority_type,
    effectiveStart: policy.effective_start,
    effectiveEnd: policy.effective_end,
    sourceUpdatedAt: policy.updated_at,
  };
}

// This is a bounded read of a single preselected synthetic patient.
// Inactive policies and missing identifiers remain explicit for reconciliation.
export async function readHealthiePatientPolicies(
  config: HealthieSandboxConfig,
  input: {
    expectedOrganizationId: string;
    syntheticPatientId: string;
    expectedGroupId?: string;
  },
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HealthiePatientPolicies> {
  if (
    !identifier(input.expectedOrganizationId) ||
    !identifier(input.syntheticPatientId)
  ) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const identity = await probeHealthieSandbox(config, transport, signal);
  if (identity.kind !== "CONNECTED") return identity;
  if (identity.organizationId !== input.expectedOrganizationId) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  const result = await executeRead(
    config,
    patientQuery,
    { patient: input.syntheticPatientId },
    transport,
    signal,
  );
  if (result.kind !== "DATA") return result;
  const account = object(result.data.currentUser);
  const patient = object(result.data.user);
  if (
    account?.id !== identity.userId ||
    account.organization_id !== input.expectedOrganizationId ||
    patient?.id !== input.syntheticPatientId ||
    patient.organization_id !== input.expectedOrganizationId ||
    (input.expectedGroupId !== undefined &&
      patient.user_group_id !== input.expectedGroupId)
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  if (
    patient.is_patient !== true ||
    typeof patient.active !== "boolean" ||
    !boundedText(patient.first_name, 100) ||
    !boundedText(patient.last_name, 100) ||
    !validDate(patient.dob) ||
    patient.dob > new Date().toISOString().slice(0, 10) ||
    !Array.isArray(patient.policies) ||
    patient.policies.length > 25
  ) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
  }
  const policies: HealthiePolicyRecord[] = [];
  const seen = new Set<string>();
  for (const value of patient.policies) {
    if (object(value)?.user_id !== input.syntheticPatientId) {
      return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
    }
    const policy = parsePolicy(value, input.syntheticPatientId);
    if (!policy || seen.has(policy.externalId)) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    seen.add(policy.externalId);
    policies.push(policy);
  }
  return {
    kind: "READ",
    patient: {
      externalId: input.syntheticPatientId,
      active: patient.active,
      firstName: patient.first_name,
      lastName: patient.last_name,
      dateOfBirth: patient.dob,
    },
    policies,
  };
}

const demoRosterQuery = `query ClearCheckDemoRoster($group: String!, $after: String) {
  currentUser { organization_id }
  users(group_id: $group, active_status: "active", include_suborg_patients: false,
    show_all_by_default: true, first: 10, after: $after) {
    nodes { id organization_id is_patient active user_group_id }
    page_info { has_next_page end_cursor }
  }
}`;

export type HealthieDemoRoster =
  | { kind: "ROSTER"; patientIds: string[] }
  | HealthieFailure
  | { kind: "REVIEW"; reason: "SCOPE_MISMATCH" | "ROSTER_LIMIT" };

// Discover only a deliberately provisioned synthetic group. No demographics,
// free-text search, arbitrary query or org-wide clinical data are requested.
// Return a complete, deduplicated roster or nothing; never truncate silently.
export async function readHealthieDemoRoster(
  config: HealthieSandboxConfig,
  input: { expectedOrganizationId: string; groupId: string },
  transport: typeof fetch = fetch,
  signal = AbortSignal.timeout(45000),
): Promise<HealthieDemoRoster> {
  if (!identifier(input.expectedOrganizationId) || !identifier(input.groupId)) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
  }
  let after: string | null = null;
  const ids = new Set<string>();
  const cursors = new Set<string>();
  for (let page = 0; page < 3; page++) {
    const result = await executeRead(
      config,
      demoRosterQuery,
      { group: input.groupId, after },
      transport,
      signal,
    );
    if (result.kind !== "DATA") return result;
    const current = object(result.data.currentUser);
    if (current?.organization_id !== input.expectedOrganizationId) {
      return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
    }
    const users = object(result.data.users);
    const info = object(users?.page_info);
    if (
      !Array.isArray(users?.nodes) ||
      users.nodes.length > 10 ||
      typeof info?.has_next_page !== "boolean"
    ) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    for (const raw of users.nodes) {
      const user = object(raw);
      if (
        !identifier(user?.id) ||
        user.organization_id !== input.expectedOrganizationId ||
        user.user_group_id !== input.groupId ||
        user.is_patient !== true ||
        user.active !== true
      ) {
        return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
      }
      if (ids.has(user.id)) {
        return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
      }
      ids.add(user.id);
    }
    if (!info.has_next_page) {
      return { kind: "ROSTER", patientIds: [...ids].sort() };
    }
    if (
      users.nodes.length === 0 ||
      !cursor(info.end_cursor) ||
      cursors.has(info.end_cursor)
    ) {
      return { kind: "REVIEW", reason: "INVALID_RESPONSE" };
    }
    cursors.add(info.end_cursor);
    after = info.end_cursor;
  }
  return { kind: "REVIEW", reason: "ROSTER_LIMIT" };
}

const seedGroupDiscoveryQuery = `query ClearCheckSeedGroupDiscovery {
  currentUser { id organization_id }
  userGroups(keywords: "ClearCheck Synthetic Demo", first: 10) {
    nodes { id name users_count onboarding_flow_id recurring_forms_count
      user { id organization_id } }
    page_info { has_next_page }
  }
}`;

// Discover only the dedicated group name, without patient demographics or
// arbitrary search terms. Treat ambiguity or pagination as a hard stop.
export async function discoverHealthieSeedGroup(
  config: HealthieSandboxConfig,
  expectedOrganizationId: string,
  transport: typeof fetch = fetch,
) {
  if (!identifier(expectedOrganizationId)) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" } as const;
  }
  const result = await executeRead(
    config,
    seedGroupDiscoveryQuery,
    {},
    transport,
  );
  if (result.kind !== "DATA") return result;
  const current = object(result.data.currentUser);
  const groups = object(result.data.userGroups);
  const page = object(groups?.page_info);
  if (
    current?.organization_id !== expectedOrganizationId ||
    !identifier(current.id) ||
    !Array.isArray(groups?.nodes) ||
    groups.nodes.length > 10 ||
    page?.has_next_page !== false
  ) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" } as const;
  }
  const matching = groups.nodes
    .map(object)
    .filter((group) => group?.name === "ClearCheck Synthetic Demo");
  if (matching.length === 0) {
    return { kind: "GROUP_MISSING" } as const;
  }
  const group = matching[0];
  const owner = object(group?.user);
  if (
    matching.length !== 1 ||
    !identifier(group?.id) ||
    owner?.id !== current.id ||
    owner.organization_id !== expectedOrganizationId ||
    typeof group.users_count !== "number" ||
    !Number.isSafeInteger(group.users_count) ||
    group.users_count < 0
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" } as const;
  }
  return {
    kind: "GROUP_FOUND",
    groupId: group.id,
    providerId: current.id,
    empty: group.users_count === 0,
    onboardingDisabled: group.onboarding_flow_id === null,
    recurringFormsDisabled: group.recurring_forms_count === 0,
  } as const;
}

const createDemoGroupMutation = `mutation ClearCheckCreateDemoGroup($name: String) {
  createGroup(input: {name: $name}) {
    user_group { id name }
    messages { field }
  }
}`;

// Only the approved staging organization may create this one dedicated
// empty group. Existing groups are never updated or deleted.
export async function ensureHealthieDemoGroup(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  if (
    env.HEALTHIE_DEMO_CREATE_GROUP !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== "451652"
  ) {
    throw new Error("Explicit approved synthetic group creation required");
  }
  const config = readHealthieSandboxConfig(env);
  const organizationId = env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID;
  const existing = await discoverHealthieSeedGroup(
    config,
    organizationId,
    transport,
  );
  if (existing.kind === "GROUP_FOUND") {
    if (!existing.onboardingDisabled || !existing.recurringFormsDisabled) {
      throw new Error("Existing group has automation configuration");
    }
    return { kind: "EXISTS", empty: existing.empty } as const;
  }
  if (existing.kind !== "GROUP_MISSING") {
    throw new Error("Group discovery not confirmed");
  }
  const identity = await probeHealthieSandbox(config, transport);
  if (
    identity.kind !== "CONNECTED" ||
    identity.organizationId !== organizationId
  ) {
    throw new Error("Sandbox scope not confirmed");
  }
  const response = await executeRead(
    config,
    createDemoGroupMutation,
    { name: "ClearCheck Synthetic Demo" },
    transport,
  );
  const payload =
    response.kind === "DATA" ? object(response.data.createGroup) : undefined;
  const group = object(payload?.user_group);
  const accepted =
    !!payload &&
    (payload.messages === null ||
      (Array.isArray(payload.messages) && payload.messages.length === 0)) &&
    identifier(group?.id) &&
    group.name === "ClearCheck Synthetic Demo";

  // A mutation can commit even when its response is incomplete. Always
  // reconcile using the independent bounded read; do not retry the write.
  const verified = await discoverHealthieSeedGroup(
    config,
    organizationId,
    transport,
  );
  if (
    verified.kind === "GROUP_FOUND" &&
    verified.providerId === identity.userId &&
    verified.empty &&
    verified.onboardingDisabled &&
    verified.recurringFormsDisabled &&
    (!identifier(group?.id) || verified.groupId === group.id)
  ) {
    return {
      kind: accepted ? "CREATED" : "RECONCILED",
      empty: true,
    } as const;
  }
  const mutationStatus =
    response.kind === "REVIEW"
      ? response.reason
      : accepted
        ? "ACKNOWLEDGED"
        : "PAYLOAD_UNCONFIRMED";
  // Enumerated statuses only: no provider error text, IDs or raw payloads.
  return {
    kind: "REVIEW",
    mutationStatus,
    readBack: verified.kind,
  } as const;
}
