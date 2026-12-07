import {
  allowIntakeStediSandbox,
  approvedIntakeIdentity,
  approvedIntakePolicy,
  intakeLastName,
  isIntakeStediIdentity,
} from "./healthie-intake-fixture";
import { canonicalSourceRevision } from "../../domain/source-revision";
import { healthieDemoSeedPlan } from "./healthie-demo-seed-plan";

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
async function executeDocument(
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
  const result = await executeDocument(
    config,
    probeQuery,
    {},
    transport,
    signal,
  );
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
  const result = await executeDocument(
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
  const result = await executeDocument(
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
  const result = await executeDocument(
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
    const result = await executeDocument(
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
  const result = await executeDocument(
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
  const response = await executeDocument(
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

const emptySeedGroupQuery = `query ClearCheckSeedGroup($id: ID!) {
  currentUser { id organization_id }
  userGroup(id: $id) {
    id name user_ids users_count onboarding_flow_id recurring_forms_count
    user { id organization_id }
  }
}`;

// The operator must create a dedicated group with no onboarding, courses,
// reminders or automations. This check never reads other clinical records.
export async function verifyEmptyHealthieDemoGroup(
  config: HealthieSandboxConfig,
  scope: { organizationId: string; groupId: string; providerId: string },
  transport: typeof fetch = fetch,
): Promise<boolean> {
  if (!Object.values(scope).every(identifier)) return false;
  const result = await executeDocument(
    config,
    emptySeedGroupQuery,
    { id: scope.groupId },
    transport,
  );
  if (result.kind !== "DATA") return false;
  const current = object(result.data.currentUser);
  const group = object(result.data.userGroup);
  const owner = object(group?.user);
  return (
    current?.id === scope.providerId &&
    current.organization_id === scope.organizationId &&
    group?.id === scope.groupId &&
    group.name === "ClearCheck Synthetic Demo" &&
    owner?.id === scope.providerId &&
    owner.organization_id === scope.organizationId &&
    Array.isArray(group.user_ids) &&
    group.user_ids.length === 0 &&
    group.users_count === 0 &&
    group.onboarding_flow_id === null &&
    group.recurring_forms_count === 0
  );
}

const seedPatientFields = `
  id organization_id user_group_id record_identifier skipped_email
  is_patient active first_name last_name dob
`;
const createSeedPatient = `mutation ClearCheckCreateSeedPatient($input: createClientInput!) {
  createClient(input: $input) {
    user { ${seedPatientFields} }
    messages { field }
  }
}`;
const addSeedPolicy = `mutation ClearCheckAddSeedPolicy($input: updateClientInput!) {
  updateClient(input: $input) {
    user { ${seedPatientFields} }
    messages { field }
  }
}`;
const seedAppointmentFields = `
  id organization_id user_id appointment_type_id is_group confirmed client_confirmed
`;
const createSeedVisit = `mutation ClearCheckCreateSeedVisit($input: createAppointmentInput!) {
  createAppointment(input: $input) {
    appointment { ${seedAppointmentFields} }
    messages { field }
  }
}`;
const confirmSeedVisit = `mutation ClearCheckConfirmSeedVisit($input: updateAppointmentInput!) {
  updateAppointment(input: $input) {
    appointment { ${seedAppointmentFields} }
    messages { field }
  }
}`;

type SeedScope = {
  organizationId: string;
  providerId: string;
  groupId: string;
};

// No public route, arbitrary documents, caller-provided records or retries.
// A partially committed run requires operator reconciliation; the empty-group
// gate makes an accidental full replay impossible.
export async function executeHealthieDemoSeed(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
): Promise<{ patients: number; policies: number; appointments: number }> {
  if (
    env.HEALTHIE_DEMO_SEED_EXECUTE !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_DEMO_COHORT_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED !== "false" ||
    env.COVERAGE_PROVIDER !== "mock"
  ) {
    throw new Error("Explicit isolated synthetic seed execution required");
  }
  const config = readHealthieSandboxConfig(env);
  const scope: SeedScope = {
    organizationId: env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "",
    providerId: env.HEALTHIE_DEMO_SEED_PROVIDER_ID ?? "",
    groupId: env.HEALTHIE_DEMO_GROUP_ID ?? "",
  };
  const start = env.HEALTHIE_DEMO_SEED_START_DAY ?? "";
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  if (start <= today || Date.parse(start) > Date.now() + 21 * 86400000) {
    throw new Error("Seed dates must be within the upcoming three weeks");
  }
  const plan = healthieDemoSeedPlan(
    scope.groupId,
    scope.providerId,
    env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID ?? "",
    start,
    [env.HEALTHIE_DEMO_SEED_PLAN_A ?? "", env.HEALTHIE_DEMO_SEED_PLAN_B ?? ""],
  );
  if (!(await verifyEmptyHealthieDemoGroup(config, scope, transport))) {
    throw new Error("Empty demo group required");
  }

  async function mutate(
    query: string,
    input: Record<string, unknown>,
    operation: string,
    entity: string,
  ) {
    const identity = await probeHealthieSandbox(config, transport);
    if (
      identity.kind !== "CONNECTED" ||
      identity.organizationId !== scope.organizationId ||
      identity.userId !== scope.providerId
    ) {
      throw new Error("Seed credential scope changed");
    }
    const response = await executeDocument(config, query, { input }, transport);
    const payload =
      response.kind === "DATA" ? object(response.data[operation]) : undefined;
    const value = object(payload?.[entity]);
    if (
      !payload ||
      (payload.messages !== null &&
        (!Array.isArray(payload.messages) || payload.messages.length !== 0)) ||
      !value
    ) {
      throw new Error("Unconfirmed seed mutation; reconcile before retry");
    }
    return value;
  }

  const counts = { patients: 0, policies: 0, appointments: 0 };
  const ids = new Set<string>();
  for (const item of plan) {
    // Confirm the group still consists only of patients created in this run.
    const roster = await readHealthieDemoRoster(
      config,
      { expectedOrganizationId: scope.organizationId, groupId: scope.groupId },
      transport,
    );
    if (
      roster.kind !== "ROSTER" ||
      roster.patientIds.length !== ids.size ||
      roster.patientIds.some((id) => !ids.has(id))
    ) {
      throw new Error("Seed group membership changed");
    }
    const patient = await mutate(
      createSeedPatient,
      item.patient,
      "createClient",
      "user",
    );
    const patientId = patient.id;
    const matchesPatient = (value: Record<string, unknown>) =>
      identifier(patientId) &&
      value.id === patientId &&
      value.organization_id === scope.organizationId &&
      value.user_group_id === scope.groupId &&
      value.record_identifier === item.patient.record_identifier &&
      value.skipped_email === true &&
      value.is_patient === true &&
      value.active === true &&
      value.first_name === item.patient.first_name &&
      value.last_name === item.patient.last_name &&
      value.dob === item.patient.dob;
    if (
      !identifier(patientId) ||
      ids.has(patientId) ||
      !matchesPatient(patient)
    ) {
      throw new Error("Created patient scope not confirmed");
    }
    ids.add(patientId);
    counts.patients++;
    const clinical = {
      expectedOrganizationId: scope.organizationId,
      expectedGroupId: scope.groupId,
      syntheticPatientId: patientId,
    };
    const before = await readHealthiePatientPolicies(
      config,
      clinical,
      transport,
    );
    if (before.kind !== "READ" || before.policies.length !== 0) {
      throw new Error("New patient policy state not empty");
    }
    const updated = await mutate(
      addSeedPolicy,
      { id: patientId, policies: [item.policy] },
      "updateClient",
      "user",
    );
    if (!matchesPatient(updated))
      throw new Error("Updated patient not confirmed");
    const after = await readHealthiePatientPolicies(
      config,
      clinical,
      transport,
    );
    if (
      after.kind !== "READ" ||
      after.policies.length !== 1 ||
      after.policies[0]?.externalPlanId !== item.policy.insurance_plan_id ||
      after.policies[0]?.memberId !== item.policy.num ||
      after.policies[0]?.sourcePriority !== "primary"
    ) {
      throw new Error("Seed policy not confirmed");
    }
    counts.policies++;
    const visitIds = new Set<string>();
    for (const visit of item.appointments) {
      const appointment = await mutate(
        createSeedVisit,
        {
          user_id: patientId,
          appointment_type_id: visit.appointment_type_id,
          other_party_id: scope.providerId,
          datetime: visit.datetime,
          timezone: visit.timezone,
          contact_type: "In Person",
          insurance_billing_enabled: false,
          price: "0",
          suppress_webhook_notifications: true,
          notes: visit.marker,
        },
        "createAppointment",
        "appointment",
      );
      const appointmentId = appointment.id;
      const matchesVisit = (value: Record<string, unknown>) =>
        identifier(appointmentId) &&
        value.id === appointmentId &&
        value.organization_id === scope.organizationId &&
        Number.isSafeInteger(value.user_id) &&
        String(value.user_id) === patientId &&
        Number.isSafeInteger(value.appointment_type_id) &&
        String(value.appointment_type_id) === visit.appointment_type_id &&
        value.is_group === false;
      if (!matchesVisit(appointment))
        throw new Error("Visit scope not confirmed");
      if (
        appointment.confirmed !== true ||
        appointment.client_confirmed !== true
      ) {
        const confirmed = await mutate(
          confirmSeedVisit,
          {
            id: appointmentId,
            confirmed: true,
            client_confirmed: true,
            suppress_webhook_notifications: true,
            skip_notification_email: true,
          },
          "updateAppointment",
          "appointment",
        );
        if (
          !matchesVisit(confirmed) ||
          confirmed.confirmed !== true ||
          confirmed.client_confirmed !== true
        ) {
          throw new Error("Visit confirmation not verified");
        }
      }
      if (!identifier(appointmentId) || visitIds.has(appointmentId)) {
        throw new Error("Duplicate or invalid appointment identity");
      }
      visitIds.add(appointmentId);
    }
    const end = new Date(Date.parse(start) + 7 * 86400000)
      .toISOString()
      .replace(".000Z", "Z");
    const visits = await readHealthiePatientAppointmentPage(
      config,
      { ...clinical, start: start + "T00:00:00Z", end, after: null },
      transport,
    );
    if (
      visits.kind !== "PAGE" ||
      visits.appointments.length !== visitIds.size ||
      visits.appointments.some(
        (visit) =>
          !visitIds.has(visit.externalId) ||
          visit.providerConfirmed !== true ||
          visit.clientConfirmed !== true ||
          visit.externalTypeId !== env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID,
      )
    ) {
      throw new Error("Seed appointment read-back failed; reconcile");
    }
    counts.appointments += visits.appointments.length;
  }
  const finalRoster = await readHealthieDemoRoster(
    config,
    { expectedOrganizationId: scope.organizationId, groupId: scope.groupId },
    transport,
  );
  if (
    finalRoster.kind !== "ROSTER" ||
    finalRoster.patientIds.length !== ids.size ||
    finalRoster.patientIds.some((id) => !ids.has(id))
  ) {
    throw new Error("Final seed roster not confirmed");
  }
  return counts;
}

const seedReadinessQuery = `query ClearCheckSeedReadiness($type: ID!) {
  currentUser {
    id organization_id
    notification_setting {
      send_email_on_appointment_book
      send_email_on_client_has_been_assigned_to_you
      send_email_before_appointment
    }
    appointment_setting {
      always_send_confirm_notification
      send_booking_notice
      send_reminder_one_day_before
      send_reminder_four_days_before
    }
    appointment_types(appointment_type_ids: [$type]) {
      id is_group available_contact_types insurance_billing_enabled
    }
  }
}`;

// Read-only provider configuration diagnostics. These settings are useful
// evidence, not proof that every external notification route is disabled.
export async function inspectHealthieSeedReadiness(
  config: HealthieSandboxConfig,
  scope: { organizationId: string; providerId: string; typeId: string },
  transport: typeof fetch = fetch,
) {
  const result = await executeDocument(
    config,
    seedReadinessQuery,
    { type: scope.typeId },
    transport,
  );
  if (result.kind !== "DATA") return result;
  const current = object(result.data.currentUser);
  if (
    current?.id !== scope.providerId ||
    current.organization_id !== scope.organizationId
  ) {
    return { kind: "REVIEW", reason: "SCOPE_MISMATCH" } as const;
  }
  const notification = object(current.notification_setting);
  const settings = object(current.appointment_setting);
  const types = current.appointment_types;
  const type =
    Array.isArray(types) && types.length === 1 ? object(types[0]) : undefined;
  if (!notification || !settings || type?.id !== scope.typeId) {
    return { kind: "REVIEW", reason: "INVALID_RESPONSE" } as const;
  }
  return {
    kind: "READINESS",
    providerBookingEmailDisabled:
      notification.send_email_on_appointment_book === false,
    assignmentEmailDisabled:
      notification.send_email_on_client_has_been_assigned_to_you === false,
    providerReminderDisabled:
      notification.send_email_before_appointment === false,
    providerConfirmationDisabled:
      settings.always_send_confirm_notification === false,
    patientBookingEmailDisabled: settings.send_booking_notice === false,
    patientRemindersDisabled:
      settings.send_reminder_one_day_before === false &&
      settings.send_reminder_four_days_before === false,
    individualType: type.is_group === false,
    billingDisabled: type.insurance_billing_enabled === false,
    supportsInPerson:
      Array.isArray(type.available_contact_types) &&
      type.available_contact_types.includes("In Person"),
  } as const;
}

const demoTypeName = "ClearCheck Synthetic PT";
const demoTypeSettings = {
  appointment_type_reminder_override: true,
  send_booking_notice: false,
  send_reminder_four_days_before: false,
  send_reminder_three_days_before: false,
  send_reminder_two_days_before: false,
  send_reminder_one_day_before: false,
  send_reminder_two_hours_before: false,
  send_reminder_one_hour_before: false,
  send_text_reminder_four_days_before: false,
  send_text_reminder_three_days_before: false,
  send_text_reminder_two_days_before: false,
  send_text_reminder_one_day_before: false,
  send_text_reminder_two_hours_before: false,
  send_text_reminder_one_hour_before: false,
  send_appointment_update_email: false,
  send_appointment_cancellation_email: false,
  send_embeddable_appt_creator_email: false,
  charge_for_occurred_appts: false,
  invoice_clients_without_payment_method: false,
  use_client_credit_system: false,
};
const demoTypeQuery = `query ClearCheckDemoType {
  currentUser {
    id organization_id
    appointment_types {
      id name
    }
  }
}`;
const demoTypeOrganizationQuery = `query ClearCheckDemoTypeOrganization($name: String!) {
  currentUser { id organization_id }
  appointmentTypes(keywords: $name, org_level: true, first: 10) {
    nodes { id name user_id }
    page_info { has_next_page }
  }
}`;
const demoTypeDetailQuery = `query ClearCheckDemoTypeDetail($type: ID!) {
  currentUser {
    id organization_id
    appointment_types(appointment_type_ids: [$type]) {
      id name is_group clients_can_book insurance_billing_enabled
      available_contact_types has_specific_appointment_settings
      bookable_by_groups bookable_groups { id } bookable_without_group
      user_group_id require_specific_providers
      provider_appt_type_connections { user_id }
      form_requests_before_appointment { id }
      form_requests_after_appointment { id }
      form_requests_after_appointment_booking { id }
      appointment_setting {
        ${Object.keys(demoTypeSettings).join(" ")}
      }
    }
  }
}`;
const createDemoTypeMutation = `mutation ClearCheckCreateDemoType($input: createAppointmentTypeInput!) {
  createAppointmentType(input: $input) {
    appointmentType { id name }
    messages { field }
  }
}`;

// Read-only operator checkpoint: discover the dedicated group/type and a future slot.
// Never provision availability, change notification preferences or create patients.
const outboundCheckpointAvailabilityQuery = `query ClearCheckIntakeAvailability(
  $provider: ID!, $type: ID!, $start: ISO8601DateTime!, $end: ISO8601DateTime!
) {
  currentUser { id organization_id }
  availableSlotsForRange(
    provider_id: $provider, appt_type_id: $type,
    start_date: $start, end_date: $end, org_level: false,
    outside_factors: true, timezone: "America/New_York",
    contact_type: "In Person"
  ) {
    user_id date length appointment_id is_fully_booked
  }
}`;

export async function inspectHealthieOutboundPrerequisites(
  config: HealthieSandboxConfig,
  organizationId: string,
  transport: typeof fetch = fetch,
  now = new Date(),
) {
  if (organizationId !== "451652") {
    return { kind: "REVIEW", checkpoint: "ORGANIZATION" } as const;
  }
  const group = await discoverHealthieSeedGroup(
    config,
    organizationId,
    transport,
  );
  if (
    group.kind !== "GROUP_FOUND" ||
    !group.onboardingDisabled ||
    !group.recurringFormsDisabled
  ) {
    return { kind: "REVIEW", checkpoint: "GROUP" } as const;
  }
  const lookup = await executeDocument(
    config,
    demoTypeOrganizationQuery,
    {
      name: demoTypeName,
    },
    transport,
  );
  if (lookup.kind !== "DATA") {
    return { kind: "REVIEW", checkpoint: "TYPE_LOOKUP" } as const;
  }
  const owner = object(lookup.data.currentUser);
  const collection = object(lookup.data.appointmentTypes);
  const nodes = collection?.nodes;
  if (
    owner?.id !== group.providerId ||
    owner.organization_id !== organizationId ||
    object(collection?.page_info)?.has_next_page !== false ||
    !Array.isArray(nodes) ||
    nodes.length > 10
  ) {
    return { kind: "REVIEW", checkpoint: "TYPE_SCOPE" } as const;
  }
  const exact = nodes.map(object).filter((type) => type?.name === demoTypeName);
  const selected = exact[0];
  if (
    exact.length !== 1 ||
    !identifier(selected?.id) ||
    String(selected.user_id) !== group.providerId
  ) {
    return { kind: "REVIEW", checkpoint: "TYPE_MISSING" } as const;
  }
  const detail = await executeDocument(
    config,
    demoTypeDetailQuery,
    {
      type: selected.id,
    },
    transport,
  );
  if (detail.kind !== "DATA") {
    return {
      kind: "REVIEW",
      checkpoint: "TYPE_DETAIL_QUERY",
      reason: detail.reason,
    } as const;
  }
  const user = object(detail.data.currentUser);
  const types = user?.appointment_types;
  const type =
    Array.isArray(types) && types.length === 1 ? object(types[0]) : undefined;
  if (
    user?.id !== group.providerId ||
    user.organization_id !== organizationId ||
    type?.id !== selected.id
  ) {
    return { kind: "REVIEW", checkpoint: "TYPE_DETAIL_SCOPE" } as const;
  }
  const issues: string[] = [];
  for (const [field, expected] of Object.entries({
    is_group: false,
    clients_can_book: false,
    insurance_billing_enabled: false,
    has_specific_appointment_settings: true,
    bookable_by_groups: false,
    bookable_without_group: false,
    require_specific_providers: true,
  })) {
    if (type[field] !== expected) issues.push(field);
  }
  // A nullable string may be returned as an empty string by the provider.
  // Never accept an identifier, missing field, or unknown sentinel as unset.
  if (type.user_group_id !== null && type.user_group_id !== "") {
    issues.push("user_group_id");
  }
  if (
    !Array.isArray(type.bookable_groups) ||
    type.bookable_groups.length !== 0
  ) {
    issues.push("bookable_groups");
  }
  if (
    !Array.isArray(type.provider_appt_type_connections) ||
    type.provider_appt_type_connections.length !== 1 ||
    object(type.provider_appt_type_connections[0])?.user_id !== group.providerId
  ) {
    issues.push("provider_appt_type_connections");
  }
  if (
    !Array.isArray(type.available_contact_types) ||
    !type.available_contact_types.some(
      (value) => value === "In Person" || value === "In-Person",
    )
  ) {
    issues.push("available_contact_types");
  }
  for (const field of [
    "form_requests_before_appointment",
    "form_requests_after_appointment",
    "form_requests_after_appointment_booking",
  ]) {
    const forms = type[field];
    if (!Array.isArray(forms) || forms.length !== 0) issues.push(field);
  }
  const settings = object(type.appointment_setting);
  if (!settings) {
    issues.push("appointment_setting");
  } else {
    for (const [field, expected] of Object.entries(demoTypeSettings)) {
      if (settings[field] !== expected) {
        issues.push("appointment_setting." + field);
      }
    }
  }
  if (issues.length) {
    // Fixed field names only, never provider values or clinical records.
    return {
      kind: "REVIEW",
      checkpoint: "TYPE_SETTINGS",
      issues,
      ...(issues.includes("user_group_id")
        ? {
            groupAssignment:
              type.user_group_id === undefined
                ? "MISSING"
                : typeof type.user_group_id === "string"
                  ? type.user_group_id === "0"
                    ? "ZERO_STRING"
                    : "NONEMPTY_STRING"
                  : "UNEXPECTED_TYPE",
          }
        : {}),
    } as const;
  }
  // Search at most seven bounded 24-hour windows, starting tomorrow.
  // Do not read patient records, modify schedules or request Stedi until
  // an actual slot is found. Counts contain no external identifiers.
  let returned = 0;
  let unavailable = 0;
  let malformed = 0;
  for (let offset = 1; offset <= 7; offset++) {
    const start = new Date(now.getTime() + offset * 86400000).toISOString();
    const end = new Date(now.getTime() + (offset + 1) * 86400000).toISOString();
    const slots = await executeDocument(
      config,
      outboundCheckpointAvailabilityQuery,
      {
        provider: group.providerId,
        type: selected.id,
        start,
        end,
      },
      transport,
    );
    if (slots.kind !== "DATA") {
      return {
        kind: "REVIEW",
        checkpoint: "AVAILABILITY_QUERY",
        reason: slots.reason,
      } as const;
    }
    const current = object(slots.data.currentUser);
    const rows = slots.data.availableSlotsForRange;
    if (
      current?.id !== group.providerId ||
      current.organization_id !== organizationId ||
      !Array.isArray(rows) ||
      rows.length > 200
    ) {
      return { kind: "REVIEW", checkpoint: "AVAILABILITY_SCOPE" } as const;
    }
    returned += rows.length;
    const candidates: Date[] = [];
    const seen = new Set<number>();
    for (const raw of rows) {
      const row = object(raw);
      if (
        row?.user_id !== group.providerId ||
        !validInstant(row.date) ||
        typeof row.length !== "number" ||
        !Number.isInteger(row.length) ||
        row.length < 1 ||
        row.length > 180 ||
        typeof row.is_fully_booked !== "boolean" ||
        !(row.appointment_id === null || identifier(row.appointment_id))
      ) {
        malformed++;
        continue;
      }
      const time = Date.parse(row.date);
      if (
        row.is_fully_booked ||
        row.appointment_id !== null ||
        time < Date.parse(start) ||
        time + row.length * 60000 > Date.parse(end)
      ) {
        unavailable++;
        continue;
      }
      if (seen.has(time)) {
        malformed++;
        continue;
      }
      seen.add(time);
      candidates.push(new Date(time));
    }
    // Match the production intake parser's fail-closed behavior.
    if (malformed) {
      return {
        kind: "REVIEW",
        checkpoint: "AVAILABILITY_SHAPE",
        returned,
        malformed,
      } as const;
    }
    candidates.sort((left, right) => left.getTime() - right.getTime());
    const first = candidates[0];
    if (first) {
      return {
        kind: "SLOT_FOUND",
        serviceDate: new Intl.DateTimeFormat("en-CA", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          timeZone: "America/New_York",
        }).format(first),
      } as const;
    }
  }
  return {
    kind: "REVIEW",
    checkpoint: "NO_CONFIRMED_SLOT",
    windowsChecked: 7,
    returned,
    unavailable,
  } as const;
}

// Create only a new dedicated, non-self-bookable appointment type; never
// change provider-wide preferences or existing appointment types.
export async function ensureHealthieDemoType(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  if (
    env.HEALTHIE_DEMO_CREATE_TYPE !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== "451652"
  ) {
    throw new Error("Explicit approved synthetic type creation required");
  }
  const config = readHealthieSandboxConfig(env);
  const organizationId = env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID;
  const group = await discoverHealthieSeedGroup(
    config,
    organizationId,
    transport,
  );
  if (
    group.kind !== "GROUP_FOUND" ||
    !group.empty ||
    !group.onboardingDisabled ||
    !group.recurringFormsDisabled
  ) {
    throw new Error("Empty isolated synthetic group required");
  }
  const { providerId, groupId } = group;
  async function lookup(): Promise<string | null> {
    const response = await executeDocument(
      config,
      demoTypeQuery,
      {},
      transport,
    );
    const current =
      response.kind === "DATA" ? object(response.data.currentUser) : undefined;
    if (
      !current ||
      current.id !== providerId ||
      current.organization_id !== organizationId ||
      !Array.isArray(current.appointment_types) ||
      current.appointment_types.length > 200
    ) {
      throw new Error("Type discovery refused");
    }
    const matching = current.appointment_types
      .map(object)
      .filter((type) => type?.name === demoTypeName);
    if (
      matching.length > 1 ||
      (matching.length === 1 && !identifier(matching[0]?.id))
    ) {
      throw new Error("Ambiguous demo appointment type");
    }
    const orgResponse = await executeDocument(
      config,
      demoTypeOrganizationQuery,
      { name: demoTypeName },
      transport,
    );
    if (orgResponse.kind !== "DATA") {
      throw new Error("Organization type discovery refused");
    }
    const owner = object(orgResponse.data.currentUser);
    const collection = object(orgResponse.data.appointmentTypes);
    const page = object(collection?.page_info);
    if (
      owner?.id !== providerId ||
      owner.organization_id !== organizationId ||
      page?.has_next_page !== false ||
      !Array.isArray(collection?.nodes) ||
      collection.nodes.length > 10
    ) {
      throw new Error("Organization type discovery not confirmed");
    }
    const exact = collection.nodes
      .map(object)
      .filter((type) => type?.name === demoTypeName);
    if (exact.length === 0 && matching.length === 0) return null;
    if (
      exact.length !== 1 ||
      !identifier(exact[0]?.id) ||
      String(exact[0].user_id) !== providerId ||
      (matching.length === 1 && matching[0]?.id !== exact[0].id)
    ) {
      throw new Error("Ambiguous or out-of-scope demo appointment type");
    }
    return exact[0].id;
  }
  let typeId = await lookup();
  const existed = typeId !== null;
  if (!typeId) {
    const response = await executeDocument(
      config,
      createDemoTypeMutation,
      {
        input: {
          name: demoTypeName,
          length: 45,
          pricing: "0",
          pricing_option: "CUSTOM",
          is_group: false,
          clients_can_book: false,
          insurance_billing_enabled: false,
          contact_type_overrides: ["in_person"],
          specific_groups: true,
          bookable_by_groups: true,
          bookable_group_ids: [groupId],
          bookable_without_group: false,
          require_specific_providers: true,
          provider_ids_for_appt_type_connections: [providerId],
          appointment_setting: demoTypeSettings,
        },
      },
      transport,
    );
    // Independently reconcile even if the response was lost; no retry.
    typeId = await lookup();
    if (!typeId) {
      const payload =
        response.kind === "DATA"
          ? object(response.data.createAppointmentType)
          : undefined;
      const messages = payload?.messages;
      const fields = new Set([
        "name",
        "length",
        "pricing",
        "pricing_option",
        "contact_type_overrides",
        "bookable_group_ids",
        "provider_ids_for_appt_type_connections",
        "appointment_setting",
        "base",
      ]);
      const rejectedFields = Array.isArray(messages)
        ? messages.slice(0, 10).map((message) => {
            const field = object(message)?.field;
            return typeof field === "string" && fields.has(field)
              ? field
              : "OTHER";
          })
        : [];
      return {
        kind: "REVIEW",
        reason:
          response.kind === "REVIEW" ? response.reason : "TYPE_NOT_CREATED",
        rejectedFields,
      } as const;
    }
  }
  const response = await executeDocument(
    config,
    demoTypeDetailQuery,
    { type: typeId },
    transport,
  );
  if (response.kind !== "DATA") return response;
  const current = object(response.data.currentUser);
  const types = current?.appointment_types;
  const type =
    Array.isArray(types) && types.length === 1 ? object(types[0]) : undefined;
  const settings = object(type?.appointment_setting);
  const groups = type?.bookable_groups;
  if (
    current?.id !== providerId ||
    current.organization_id !== organizationId ||
    type?.id !== typeId ||
    type.name !== demoTypeName ||
    type.is_group !== false ||
    type.clients_can_book !== false ||
    type.insurance_billing_enabled !== false ||
    type.has_specific_appointment_settings !== true ||
    !Array.isArray(type.available_contact_types) ||
    !type.available_contact_types.some(
      (value) => value === "In Person" || value === "In-Person",
    ) ||
    type.bookable_by_groups !== true ||
    type.bookable_without_group !== false ||
    !Array.isArray(groups) ||
    groups.length !== 1 ||
    object(groups[0])?.id !== groupId ||
    ![
      type.form_requests_before_appointment,
      type.form_requests_after_appointment,
      type.form_requests_after_appointment_booking,
    ].every((forms) => Array.isArray(forms) && forms.length === 0) ||
    !settings ||
    !Object.entries(demoTypeSettings).every(
      ([key, value]) => settings[key] === value,
    )
  ) {
    return {
      kind: "REVIEW",
      reason: "TYPE_CONFIGURATION_UNCONFIRMED",
    } as const;
  }
  return { kind: "TYPE_READY", existed, typeId } as const;
}

/** Synthetic-only outbound intake adapter. No public route. */
export interface HealthieIntakePatientInput {
  operationId: string;
  firstName: string;
  lastName?: string;
  dateOfBirth: string;
}

type IntakePatientResult =
  | { kind: "CONFIRMED"; externalPatientId: string }
  | { kind: "ABSENT" }
  | { kind: "REVIEW"; reason: string };

const intakeRosterQuery = `query ClearCheckIntakeRoster($group: String!, $after: String) {
  currentUser { id organization_id }
  users(group_id: $group, active_status: "active", include_suborg_patients: false,
    show_all_by_default: true, first: 10, after: $after) {
    nodes { ${seedPatientFields} }
    page_info { has_next_page end_cursor }
  }
}`;

function intakeMarker(input: HealthieIntakePatientInput): string | null {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      input.operationId,
    ) ||
    !/^[A-Za-z]{1,40}$/.test(input.firstName) ||
    !validDate(input.dateOfBirth) ||
    input.dateOfBirth > new Date().toISOString().slice(0, 10)
  ) {
    return null;
  }
  return "CC-INTAKE-" + input.operationId;
}

async function intakeScope(env: NodeJS.ProcessEnv, transport: typeof fetch) {
  if (
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    !identifier(env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID) ||
    !identifier(env.HEALTHIE_DEMO_GROUP_ID) ||
    !identifier(env.HEALTHIE_DEMO_SEED_PROVIDER_ID)
  ) {
    return null;
  }
  const config = readHealthieSandboxConfig(env);
  const group = await discoverHealthieSeedGroup(
    config,
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
    transport,
  );
  if (
    group.kind !== "GROUP_FOUND" ||
    group.groupId !== env.HEALTHIE_DEMO_GROUP_ID ||
    group.providerId !== env.HEALTHIE_DEMO_SEED_PROVIDER_ID ||
    !group.onboardingDisabled ||
    !group.recurringFormsDisabled
  ) {
    return null;
  }
  return {
    config,
    organizationId: env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
    groupId: group.groupId,
    providerId: group.providerId,
  };
}

type IntakeScope = NonNullable<Awaited<ReturnType<typeof intakeScope>>>;

// An absent active record does not prove an ambiguous earlier write failed.
async function readIntakePatient(
  scope: IntakeScope,
  input: HealthieIntakePatientInput,
  marker: string,
  transport: typeof fetch,
): Promise<IntakePatientResult> {
  let after: string | null = null;
  const cursors = new Set<string>();
  const seen = new Set<string>();
  let match: string | null = null;
  for (let page = 0; page < 3; page++) {
    const result = await executeDocument(
      scope.config,
      intakeRosterQuery,
      { group: scope.groupId, after },
      transport,
    );
    if (result.kind !== "DATA") return result;
    const current = object(result.data.currentUser);
    const users = object(result.data.users);
    const info = object(users?.page_info);
    if (
      current?.id !== scope.providerId ||
      current.organization_id !== scope.organizationId ||
      !Array.isArray(users?.nodes) ||
      users.nodes.length > 10 ||
      typeof info?.has_next_page !== "boolean"
    ) {
      return { kind: "REVIEW", reason: "ROSTER_UNCONFIRMED" };
    }
    for (const raw of users.nodes) {
      const user = object(raw);
      if (
        !identifier(user?.id) ||
        seen.has(user.id) ||
        user.organization_id !== scope.organizationId ||
        user.user_group_id !== scope.groupId ||
        user.is_patient !== true ||
        user.active !== true
      ) {
        return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
      }
      seen.add(user.id);
      if (user.record_identifier !== marker) {
        // Never create a second copy of the exact published Stedi identity.
        if (
          isIntakeStediIdentity(input) &&
          user.first_name === input.firstName &&
          user.last_name === intakeLastName(input) &&
          user.dob === input.dateOfBirth
        ) {
          return { kind: "REVIEW", reason: "IDENTITY_CONFLICT" };
        }
        continue;
      }
      if (
        match !== null ||
        user.first_name !== input.firstName ||
        user.last_name !== intakeLastName(input) ||
        user.dob !== input.dateOfBirth ||
        user.skipped_email !== true
      ) {
        return { kind: "REVIEW", reason: "IDENTITY_CONFLICT" };
      }
      match = user.id;
    }
    if (!info.has_next_page) {
      return match
        ? { kind: "CONFIRMED", externalPatientId: match }
        : { kind: "ABSENT" };
    }
    if (
      users.nodes.length === 0 ||
      !cursor(info.end_cursor) ||
      cursors.has(info.end_cursor)
    ) {
      return { kind: "REVIEW", reason: "ROSTER_UNCONFIRMED" };
    }
    cursors.add(info.end_cursor);
    after = info.end_cursor;
  }
  return { kind: "REVIEW", reason: "ROSTER_LIMIT" };
}

// Recovery is read-only. Never retry a mutation with an unknown outcome.
export async function reconcileHealthieIntakePatient(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakePatientInput,
  transport: typeof fetch = fetch,
): Promise<IntakePatientResult> {
  const marker = intakeMarker(input);
  if (!marker || !approvedIntakeIdentity(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const result = await readIntakePatient(scope, input, marker, transport);
  return result.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : result;
}

// Caller must first durably reserve exactly one dispatch for operationId
// under the authenticated tenant/connection. This adapter is not that store.
export async function dispatchHealthieIntakePatientOnce(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakePatientInput,
  transport: typeof fetch = fetch,
): Promise<IntakePatientResult> {
  const marker = intakeMarker(input);
  if (!marker || !approvedIntakeIdentity(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const before = await readIntakePatient(scope, input, marker, transport);
  if (before.kind !== "ABSENT") return before;
  await executeDocument(
    scope.config,
    createSeedPatient,
    {
      input: {
        record_identifier: marker,
        first_name: input.firstName,
        last_name: intakeLastName(input),
        dob: input.dateOfBirth,
        dietitian_id: scope.providerId,
        user_group_id: scope.groupId,
        timezone: "America/New_York",
        skipped_email: true,
        dont_send_welcome: true,
      },
    },
    transport,
  );
  // Independently confirm persisted state even if the response was lost.
  const after = await readIntakePatient(scope, input, marker, transport);
  return after.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : after;
}

export interface HealthieIntakePolicyInput {
  patient: HealthieIntakePatientInput;
  externalPatientId: string;
  externalPlanId: string;
  memberId: string;
}

type IntakePolicyResult =
  | { kind: "CONFIRMED"; externalPolicyId: string }
  | { kind: "ABSENT" }
  | { kind: "REVIEW"; reason: string };

function validIntakePolicy(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakePolicyInput,
): boolean {
  return (
    intakeMarker(input.patient) !== null &&
    identifier(input.externalPatientId) &&
    identifier(input.externalPlanId) &&
    approvedIntakePolicy(env, input)
  );
}

async function readIntakePolicy(
  scope: IntakeScope,
  input: HealthieIntakePolicyInput,
  transport: typeof fetch,
): Promise<IntakePolicyResult> {
  const marker = intakeMarker(input.patient);
  if (!marker) return { kind: "REVIEW", reason: "INVALID_INPUT" };
  const identity = await readIntakePatient(
    scope,
    input.patient,
    marker,
    transport,
  );
  if (
    identity.kind !== "CONFIRMED" ||
    identity.externalPatientId !== input.externalPatientId
  ) {
    return { kind: "REVIEW", reason: "PATIENT_UNCONFIRMED" };
  }
  const current = await readHealthiePatientPolicies(
    scope.config,
    {
      expectedOrganizationId: scope.organizationId,
      expectedGroupId: scope.groupId,
      syntheticPatientId: input.externalPatientId,
    },
    transport,
  );
  if (current.kind !== "READ") return current;
  if (
    !current.patient.active ||
    current.patient.firstName !== input.patient.firstName ||
    current.patient.lastName !== intakeLastName(input.patient) ||
    current.patient.dateOfBirth !== input.patient.dateOfBirth
  ) {
    return { kind: "REVIEW", reason: "PATIENT_CHANGED" };
  }
  if (current.policies.length === 0) return { kind: "ABSENT" };
  const policy = current.policies[0];
  // Do not replace, disable or append to any existing conflicting policy.
  if (
    current.policies.length !== 1 ||
    !policy ||
    policy.externalPlanId !== input.externalPlanId ||
    policy.memberId !== input.memberId ||
    policy.sourcePriority !== "primary" ||
    policy.sourceRelationship?.toLowerCase() !== "self" ||
    policy.subscriberFirstName !== input.patient.firstName ||
    policy.subscriberLastName !== intakeLastName(input.patient) ||
    policy.subscriberDateOfBirth !== input.patient.dateOfBirth ||
    (policy.groupNumber !== null && policy.groupNumber !== "") ||
    policy.effectiveEnd !== null
  ) {
    return { kind: "REVIEW", reason: "POLICY_CONFLICT" };
  }
  return { kind: "CONFIRMED", externalPolicyId: policy.externalId };
}

export async function reconcileHealthieIntakePolicy(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakePolicyInput,
  transport: typeof fetch = fetch,
): Promise<IntakePolicyResult> {
  if (!validIntakePolicy(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const result = await readIntakePolicy(scope, input, transport);
  return result.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : result;
}

// Requires a separate durable policy dispatch reservation, confirmed local
// patient mapping and operator-approved plan mapping. Never call on replay.
export async function dispatchHealthieIntakePolicyOnce(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakePolicyInput,
  transport: typeof fetch = fetch,
): Promise<IntakePolicyResult> {
  if (!validIntakePolicy(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const before = await readIntakePolicy(scope, input, transport);
  if (before.kind !== "ABSENT") return before;
  await executeDocument(
    scope.config,
    addSeedPolicy,
    {
      input: {
        id: input.externalPatientId,
        policies: [
          {
            insurance_plan_id: input.externalPlanId,
            num: input.memberId,
            holder_relationship: "Self",
            holder_first: input.patient.firstName,
            holder_last: intakeLastName(input.patient),
            holder_dob: input.patient.dateOfBirth,
            priority_type: "primary",
          },
        ],
      },
    },
    transport,
  );
  const after = await readIntakePolicy(scope, input, transport);
  return after.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : after;
}

export interface HealthieIntakeSlot {
  startsAt: string;
  durationMinutes: number;
}

type IntakeAvailability =
  | { kind: "SLOTS"; slots: HealthieIntakeSlot[] }
  | { kind: "REVIEW"; reason: string };

const intakeAvailabilityQuery = `query ClearCheckIntakeAvailability(
  $provider: ID!, $type: ID!, $start: ISO8601DateTime!, $end: ISO8601DateTime!
) {
  currentUser { id organization_id }
  availableSlotsForRange(
    provider_id: $provider, appt_type_id: $type,
    start_date: $start, end_date: $end, org_level: false,
    outside_factors: true, timezone: "America/New_York",
    contact_type: "In Person"
  ) {
    user_id date length appointment_id is_fully_booked
  }
}`;

function validIntakeWindow(start: string, end: string, now: number): boolean {
  return (
    validInstant(start) &&
    validInstant(end) &&
    Date.parse(start) >= now &&
    Date.parse(end) > Date.parse(start) &&
    Date.parse(end) - Date.parse(start) <= 86400000 &&
    Date.parse(end) <= now + 31 * 86400000
  );
}

// Read-only configuration check; never create or modify an appointment type
// as an implicit side effect of viewing slots or making a booking.
async function intakeBookingTypeReady(
  scope: IntakeScope,
  typeId: string,
  transport: typeof fetch,
): Promise<boolean> {
  const result = await executeDocument(
    scope.config,
    demoTypeDetailQuery,
    { type: typeId },
    transport,
  );
  if (result.kind !== "DATA") return false;
  const current = object(result.data.currentUser);
  const types = current?.appointment_types;
  const type =
    Array.isArray(types) && types.length === 1 ? object(types[0]) : undefined;
  const settings = object(type?.appointment_setting);
  return (
    current?.id === scope.providerId &&
    current.organization_id === scope.organizationId &&
    type?.id === typeId &&
    type.name === demoTypeName &&
    type.is_group === false &&
    type.clients_can_book === false &&
    type.insurance_billing_enabled === false &&
    type.has_specific_appointment_settings === true &&
    Array.isArray(type.available_contact_types) &&
    type.available_contact_types.some(
      (value) => value === "In Person" || value === "In-Person",
    ) &&
    type.bookable_by_groups === false &&
    type.bookable_without_group === false &&
    Array.isArray(type.bookable_groups) &&
    type.bookable_groups.length === 0 &&
    (type.user_group_id === null || type.user_group_id === "") &&
    type.require_specific_providers === true &&
    Array.isArray(type.provider_appt_type_connections) &&
    type.provider_appt_type_connections.length === 1 &&
    object(type.provider_appt_type_connections[0])?.user_id ===
      scope.providerId &&
    [
      type.form_requests_before_appointment,
      type.form_requests_after_appointment,
      type.form_requests_after_appointment_booking,
    ].every((forms) => Array.isArray(forms) && forms.length === 0) &&
    !!settings &&
    Object.entries(demoTypeSettings).every(
      ([key, value]) => settings[key] === value,
    )
  );
}

async function readIntakeAvailability(
  scope: IntakeScope,
  typeId: string,
  start: string,
  end: string,
  transport: typeof fetch,
): Promise<IntakeAvailability> {
  const result = await executeDocument(
    scope.config,
    intakeAvailabilityQuery,
    { provider: scope.providerId, type: typeId, start, end },
    transport,
  );
  if (result.kind !== "DATA") return result;
  const current = object(result.data.currentUser);
  const rows = result.data.availableSlotsForRange;
  if (
    current?.id !== scope.providerId ||
    current.organization_id !== scope.organizationId ||
    !Array.isArray(rows) ||
    rows.length > 200
  ) {
    return { kind: "REVIEW", reason: "SLOTS_UNCONFIRMED" };
  }
  const slots: HealthieIntakeSlot[] = [];
  const seen = new Set<string>();
  for (const value of rows) {
    const row = object(value);
    if (
      row?.user_id !== scope.providerId ||
      !validInstant(row.date) ||
      typeof row.length !== "number" ||
      !Number.isInteger(row.length) ||
      row.length < 1 ||
      row.length > 180 ||
      typeof row.is_fully_booked !== "boolean" ||
      !(row.appointment_id === null || identifier(row.appointment_id))
    ) {
      return { kind: "REVIEW", reason: "SLOTS_UNCONFIRMED" };
    }
    if (
      row.is_fully_booked ||
      row.appointment_id !== null ||
      Date.parse(row.date) < Date.parse(start) ||
      Date.parse(row.date) + row.length * 60000 > Date.parse(end)
    ) {
      continue;
    }
    const startsAt = new Date(row.date).toISOString();
    if (seen.has(startsAt)) {
      return { kind: "REVIEW", reason: "SLOTS_UNCONFIRMED" };
    }
    seen.add(startsAt);
    slots.push({ startsAt, durationMinutes: row.length });
  }
  return {
    kind: "SLOTS",
    slots: slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
  };
}

export async function listHealthieIntakeSlots(
  env: NodeJS.ProcessEnv,
  start: string,
  end: string,
  transport: typeof fetch = fetch,
): Promise<IntakeAvailability> {
  const typeId = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (!identifier(typeId) || !validIntakeWindow(start, end, Date.now())) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope || !(await intakeBookingTypeReady(scope, typeId, transport))) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  }
  return readIntakeAvailability(scope, typeId, start, end, transport);
}

export interface HealthieIntakeBookingInput {
  operationId: string;
  policy: HealthieIntakePolicyInput;
  externalPolicyId: string;
  startsAt: string;
  durationMinutes: number;
}

type IntakeBookingResult =
  | { kind: "CONFIRMED"; externalAppointmentId: string }
  | { kind: "ABSENT" }
  | { kind: "REVIEW"; reason: string };

const intakeBookingReadQuery = `query ClearCheckIntakeBookingRead($patient: ID!) {
  currentUser { id organization_id }
  user(id: $patient, or_current_user: false, clear_notifs: false) {
    id organization_id is_patient user_group_id
    appointments {
      id organization_id user_id other_party_id appointment_type_id
      date length notes deleted_at is_group pm_status(check_for_client_cancel: true)
    }
  }
}`;

function validIntakeBooking(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeBookingInput,
): boolean {
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      input.operationId,
    ) &&
    validIntakePolicy(env, input.policy) &&
    identifier(input.externalPolicyId) &&
    validInstant(input.startsAt) &&
    Number.isInteger(input.durationMinutes) &&
    input.durationMinutes >= 1 &&
    input.durationMinutes <= 180
  );
}

async function readIntakeBooking(
  scope: IntakeScope,
  typeId: string,
  input: HealthieIntakeBookingInput,
  transport: typeof fetch,
): Promise<IntakeBookingResult> {
  const policy = await readIntakePolicy(scope, input.policy, transport);
  if (
    policy.kind !== "CONFIRMED" ||
    policy.externalPolicyId !== input.externalPolicyId
  ) {
    return { kind: "REVIEW", reason: "POLICY_UNCONFIRMED" };
  }
  const result = await executeDocument(
    scope.config,
    intakeBookingReadQuery,
    { patient: input.policy.externalPatientId },
    transport,
  );
  if (result.kind !== "DATA") return result;
  const current = object(result.data.currentUser);
  const patient = object(result.data.user);
  if (
    current?.id !== scope.providerId ||
    current.organization_id !== scope.organizationId ||
    patient?.id !== input.policy.externalPatientId ||
    patient.organization_id !== scope.organizationId ||
    patient.user_group_id !== scope.groupId ||
    patient.is_patient !== true ||
    !Array.isArray(patient.appointments) ||
    patient.appointments.length > 1
  ) {
    return { kind: "REVIEW", reason: "APPOINTMENT_CONFLICT" };
  }
  if (patient.appointments.length === 0) return { kind: "ABSENT" };
  const appointment = object(patient.appointments[0]);
  if (
    !identifier(appointment?.id) ||
    appointment.organization_id !== scope.organizationId ||
    !Number.isSafeInteger(appointment.user_id) ||
    String(appointment.user_id) !== input.policy.externalPatientId ||
    !Number.isSafeInteger(appointment.other_party_id) ||
    String(appointment.other_party_id) !== scope.providerId ||
    !Number.isSafeInteger(appointment.appointment_type_id) ||
    String(appointment.appointment_type_id) !== typeId ||
    !validInstant(appointment.date) ||
    Date.parse(appointment.date) !== Date.parse(input.startsAt) ||
    appointment.length !== input.durationMinutes ||
    appointment.notes !== "CC-BOOK-" + input.operationId ||
    appointment.deleted_at !== null ||
    appointment.is_group !== false ||
    !(appointment.pm_status === null || appointment.pm_status === "")
  ) {
    return { kind: "REVIEW", reason: "APPOINTMENT_CONFLICT" };
  }
  return { kind: "CONFIRMED", externalAppointmentId: appointment.id };
}

// Reconciliation is read-only, including after the scheduled time has passed.
export async function reconcileHealthieIntakeBooking(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeBookingInput,
  transport: typeof fetch = fetch,
): Promise<IntakeBookingResult> {
  const typeId = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (!identifier(typeId) || !validIntakeBooking(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const result = await readIntakeBooking(scope, typeId, input, transport);
  return result.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : result;
}

// Requires a durable tenant-bound booking reservation and explicit staff
// confirmation. Availability is checked again by the provider on mutation.
export async function dispatchHealthieIntakeBookingOnce(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeBookingInput,
  transport: typeof fetch = fetch,
): Promise<IntakeBookingResult> {
  const typeId = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (!identifier(typeId) || !validIntakeBooking(env, input)) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const start = new Date(input.startsAt).toISOString();
  const end = new Date(
    Date.parse(start) + input.durationMinutes * 60000,
  ).toISOString();
  if (!validIntakeWindow(start, end, Date.now())) {
    return { kind: "REVIEW", reason: "INVALID_INPUT" };
  }
  const scope = await intakeScope(env, transport);
  if (!scope || !(await intakeBookingTypeReady(scope, typeId, transport))) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  }
  const before = await readIntakeBooking(scope, typeId, input, transport);
  if (before.kind !== "ABSENT") return before;
  const slots = await readIntakeAvailability(
    scope,
    typeId,
    start,
    end,
    transport,
  );
  if (
    slots.kind !== "SLOTS" ||
    !slots.slots.some(
      (slot) =>
        slot.startsAt === start &&
        slot.durationMinutes === input.durationMinutes,
    )
  ) {
    return { kind: "REVIEW", reason: "SLOT_UNAVAILABLE" };
  }
  await executeDocument(
    scope.config,
    createSeedVisit,
    {
      input: {
        user_id: input.policy.externalPatientId,
        appointment_type_id: typeId,
        other_party_id: scope.providerId,
        datetime: start,
        timezone: "America/New_York",
        contact_type: "In Person",
        enforce_availability: true,
        insurance_billing_enabled: false,
        price: "0",
        suppress_webhook_notifications: true,
        notes: "CC-BOOK-" + input.operationId,
      },
    },
    transport,
  );
  const after = await readIntakeBooking(scope, typeId, input, transport);
  return after.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : after;
}

export interface HealthieIntakeSummaryInput {
  booking: HealthieIntakeBookingInput;
  externalAppointmentId: string;
  verificationId: string;
  serviceDate: string;
  coverageState: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  recordedAt: string;
  provider?: "MOCK" | "STEDI";
  effectiveDate?: string | null;
  terminationDate?: string | null;
}

type IntakeSummaryResult =
  | { kind: "CONFIRMED"; externalDocumentId: string }
  | { kind: "ABSENT" }
  | { kind: "REVIEW"; reason: string };

const intakeSummaryQuery = `query ClearCheckIntakeSummary(
  $patient: String!, $marker: String!
) {
  currentUser { id organization_id }
  documents(consolidated_user_id: $patient, filter: "all",
    keywords: $marker, first: 20) {
    nodes {
      id rel_user_id display_name description metadata include_in_charting
      shared shared_on_welcome email_on_welcome shared_with_dietitians
      shared_users_count shared_user_groups_count
      owner { id organization_id }
    }
    page_info { has_next_page }
  }
}`;

const createIntakeSummary = `mutation ClearCheckCreateIntakeSummary(
  $input: createDocumentInput!
) {
  createDocument(input: $input) {
    document { id }
    messages { field }
  }
}`;

function intakeSummaryContent(input: HealthieIntakeSummaryInput) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      input.verificationId,
    ) ||
    !identifier(input.externalAppointmentId) ||
    !validDate(input.serviceDate) ||
    !validInstant(input.recordedAt) ||
    !["ACTIVE", "INACTIVE", "UNKNOWN"].includes(input.coverageState)
  ) {
    return null;
  }
  const provider = input.provider ?? "MOCK";
  if (
    provider === "STEDI" &&
    ((input.effectiveDate != null &&
      (!validDate(input.effectiveDate) ||
        input.effectiveDate > input.serviceDate)) ||
      (input.terminationDate != null &&
        (!validDate(input.terminationDate) ||
          input.terminationDate < input.serviceDate)))
  )
    return null;
  const marker = "CC-VERIFY-" + input.verificationId;
  const summary = [
    "ClearCheck synthetic eligibility summary",
    provider === "STEDI"
      ? "DEMO ONLY - Stedi test-mode response; not live payer coverage."
      : "DEMO ONLY - mock coverage result; not a payer determination.",
    "Service date: " + input.serviceDate,
    "Coverage result: " + input.coverageState,
    ...(provider === "STEDI"
      ? [
          "Evidence start: " + (input.effectiveDate ?? "Not supplied"),
          "Evidence end: " + (input.terminationDate ?? "Not supplied"),
        ]
      : []),
    "Recorded at: " + input.recordedAt,
    "Verification: " + input.verificationId,
    "Healthie appointment: " + input.externalAppointmentId,
    "Coverage is not a guarantee of payment or authorization.",
  ].join("\n");
  return {
    marker,
    name: marker + ".txt",
    summary,
    metadata: JSON.stringify({
      source: "ClearCheck",
      schemaVersion: 1,
      provider,
      ...(provider === "STEDI"
        ? {
            effectiveDate: input.effectiveDate ?? null,
            terminationDate: input.terminationDate ?? null,
          }
        : {}),
      verificationId: input.verificationId,
      serviceDate: input.serviceDate,
      coverageState: input.coverageState,
      recordedAt: input.recordedAt,
      externalAppointmentId: input.externalAppointmentId,
    }),
  };
}

type IntakeSummaryContent = NonNullable<
  ReturnType<typeof intakeSummaryContent>
>;

async function readIntakeSummary(
  scope: IntakeScope,
  input: HealthieIntakeSummaryInput,
  content: IntakeSummaryContent,
  transport: typeof fetch,
): Promise<IntakeSummaryResult> {
  const result = await executeDocument(
    scope.config,
    intakeSummaryQuery,
    {
      patient: input.booking.policy.externalPatientId,
      marker: content.marker,
    },
    transport,
  );
  if (result.kind !== "DATA") return result;
  const current = object(result.data.currentUser);
  const docs = object(result.data.documents);
  const page = object(docs?.page_info);
  if (
    current?.id !== scope.providerId ||
    current.organization_id !== scope.organizationId ||
    !Array.isArray(docs?.nodes) ||
    docs.nodes.length > 20 ||
    page?.has_next_page !== false
  ) {
    return { kind: "REVIEW", reason: "DOCUMENTS_UNCONFIRMED" };
  }
  let matched: string | null = null;
  for (const raw of docs.nodes) {
    const doc = object(raw);
    if (!doc || doc.rel_user_id !== input.booking.policy.externalPatientId) {
      return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
    }
    if (doc.display_name !== content.name) continue;
    const owner = object(doc.owner);
    if (
      matched !== null ||
      !identifier(doc.id) ||
      owner?.id !== scope.providerId ||
      owner.organization_id !== scope.organizationId ||
      doc.description !== content.summary ||
      doc.metadata !== content.metadata ||
      doc.include_in_charting !== true ||
      doc.shared !== false ||
      doc.shared_on_welcome !== false ||
      doc.email_on_welcome !== false ||
      doc.shared_with_dietitians !== false ||
      doc.shared_users_count !== 0 ||
      doc.shared_user_groups_count !== 0
    ) {
      return { kind: "REVIEW", reason: "DOCUMENT_CONFLICT" };
    }
    matched = doc.id;
  }
  return matched
    ? { kind: "CONFIRMED", externalDocumentId: matched }
    : { kind: "ABSENT" };
}

async function intakeSummaryContext(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeSummaryInput,
  transport: typeof fetch,
) {
  const content = intakeSummaryContent(input);
  const type = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (
    env.HEALTHIE_INTAKE_SUMMARY_ENABLED !== "true" ||
    (input.provider === "STEDI"
      ? !allowIntakeStediSandbox(env)
      : env.COVERAGE_PROVIDER !== "mock") ||
    !content ||
    !identifier(type) ||
    !validIntakeBooking(env, input.booking)
  ) {
    return null;
  }
  const scope = await intakeScope(env, transport);
  if (!scope) return null;
  const booked = await readIntakeBooking(scope, type, input.booking, transport);
  if (
    booked.kind !== "CONFIRMED" ||
    booked.externalAppointmentId !== input.externalAppointmentId
  ) {
    return null;
  }
  return { scope, content };
}

// Only an independently confirmed private chart document is success.
// An unconfirmed remote mutation cannot be automatically replayed.
export async function reconcileHealthieIntakeSummary(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeSummaryInput,
  transport: typeof fetch = fetch,
): Promise<IntakeSummaryResult> {
  const context = await intakeSummaryContext(env, input, transport);
  if (!context) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const result = await readIntakeSummary(
    context.scope,
    input,
    context.content,
    transport,
  );
  return result.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : result;
}

// Requires a committed, tenant-scoped summary dispatch reservation and a
// result constructed from persisted verification evidence, never free text.
export async function dispatchHealthieIntakeSummaryOnce(
  env: NodeJS.ProcessEnv,
  input: HealthieIntakeSummaryInput,
  transport: typeof fetch = fetch,
): Promise<IntakeSummaryResult> {
  const context = await intakeSummaryContext(env, input, transport);
  if (!context) return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" };
  const { scope, content } = context;
  const before = await readIntakeSummary(scope, input, content, transport);
  if (before.kind !== "ABSENT") return before;
  await executeDocument(
    scope.config,
    createIntakeSummary,
    {
      input: {
        rel_user_id: input.booking.policy.externalPatientId,
        display_name: content.name,
        description: content.summary,
        metadata: content.metadata,
        file_string:
          "data:text/plain;base64," +
          Buffer.from(content.summary, "utf8").toString("base64"),
        include_in_charting: true,
        share_with_rel: false,
        org_level: false,
        share_users: [],
        provider_ids: [],
      },
    },
    transport,
  );
  const after = await readIntakeSummary(scope, input, content, transport);
  return after.kind === "ABSENT"
    ? { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" }
    : after;
}
