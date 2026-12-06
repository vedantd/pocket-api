import {
  type HealthieDemoRoster,
  type HealthieSandboxConfig,
  readHealthieDemoRoster,
} from "./healthie.client";
import {
  type HealthieReadBatch,
  collectHealthieSandboxBatch,
} from "./healthie-read-check";
import { canonicalSourceRevision } from "../../domain/source-revision";

type Batch = Extract<HealthieReadBatch, { kind: "BATCH" }>;

export interface HealthieDemoScope {
  expectedOrganizationId: string;
  groupId: string;
  start: string;
  end: string;
}

export type HealthieDemoRead =
  | { kind: "COHORT"; batches: Batch[] }
  | Extract<HealthieDemoRoster | HealthieReadBatch, { kind: "REVIEW" }>
  | { kind: "REVIEW"; reason: "COHORT_LIMIT" };

function utcSecond(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) &&
    canonicalSourceRevision(value) !== null
  );
}

// A demo cohort is an explicit operator-attested synthetic group, never
// an arbitrary browser-provided patient list. Keep legacy single-fixture
// mode separate. No external Stedi traffic is allowed in cohort mode.
export function approvedHealthieDemoScope(
  env: NodeJS.ProcessEnv,
  externalOrganizationId: string,
  start: string,
  end: string,
): HealthieDemoScope {
  const groupId = env.HEALTHIE_DEMO_GROUP_ID;
  if (
    env.NODE_ENV !== "development" ||
    env.HEALTHIE_SANDBOX_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_DEMO_COHORT_CONFIRMED !== "true" ||
    env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED !== "false" ||
    env.COVERAGE_PROVIDER !== "mock" ||
    !groupId ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(groupId) ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(externalOrganizationId) ||
    externalOrganizationId !== env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ||
    !utcSecond(start) ||
    !utcSecond(end) ||
    Date.parse(end) <= Date.parse(start) ||
    Date.parse(end) - Date.parse(start) > 31 * 86400000
  ) {
    throw new Error("Explicit approved synthetic cohort required");
  }
  return {
    expectedOrganizationId: externalOrganizationId,
    groupId,
    start,
    end,
  };
}

interface DemoReaders {
  roster: typeof readHealthieDemoRoster;
  batch: (
    config: HealthieSandboxConfig,
    input: {
      expectedOrganizationId: string;
      syntheticPatientId: string;
      expectedGroupId: string;
      start: string;
      end: string;
    },
    signal: AbortSignal,
  ) => Promise<HealthieReadBatch>;
}

const readers: DemoReaders = {
  roster: readHealthieDemoRoster,
  batch: (config, input, signal) =>
    collectHealthieSandboxBatch(config, input, undefined, signal),
};

// Read a complete cohort before any writes. Limit concurrency and wall time,
// reject oversized or inconsistent data, and never report partial success.
export async function collectHealthieDemoCohort(
  config: HealthieSandboxConfig,
  scope: HealthieDemoScope,
  source: DemoReaders = readers,
  signal = AbortSignal.timeout(75_000),
): Promise<HealthieDemoRead> {
  const roster = await source.roster(config, scope, undefined, signal);
  if (roster.kind !== "ROSTER") return roster;
  const ids = roster.patientIds;
  if (
    ids.length > 30 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[A-Za-z0-9._-]{1,128}$/.test(id))
  ) {
    return { kind: "REVIEW", reason: "COHORT_LIMIT" };
  }
  const batches: Batch[] = [];
  const appointmentIds = new Set<string>();
  const policyIds = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 3) {
    if (signal.aborted) return { kind: "REVIEW", reason: "TRANSPORT_FAILURE" };
    const chunk = ids.slice(offset, offset + 3);
    const results = await Promise.all(
      chunk.map((id) =>
        source.batch(
          config,
          {
            expectedOrganizationId: scope.expectedOrganizationId,
            syntheticPatientId: id,
            expectedGroupId: scope.groupId,
            start: scope.start,
            end: scope.end,
          },
          signal,
        ),
      ),
    );
    for (const [index, result] of results.entries()) {
      if (result.kind !== "BATCH") return result;
      const patientId = chunk[index];
      if (
        result.patient.externalId !== patientId ||
        !result.patient.active ||
        result.appointments.some(
          (item) =>
            item.externalPatientId !== patientId ||
            appointmentIds.has(item.externalId),
        ) ||
        result.policies.some(
          (item) =>
            item.externalPatientId !== patientId ||
            policyIds.has(item.externalId),
        )
      ) {
        return { kind: "REVIEW", reason: "SCOPE_MISMATCH" };
      }
      for (const item of result.appointments)
        appointmentIds.add(item.externalId);
      for (const item of result.policies) policyIds.add(item.externalId);
      if (appointmentIds.size > 100 || policyIds.size > 200) {
        return { kind: "REVIEW", reason: "COHORT_LIMIT" };
      }
      batches.push(result);
    }
  }
  if (signal.aborted) return { kind: "REVIEW", reason: "TRANSPORT_FAILURE" };
  return { kind: "COHORT", batches };
}
