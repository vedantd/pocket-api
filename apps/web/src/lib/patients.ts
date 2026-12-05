import { apiRequest, clinicPath } from "./api.ts";

export interface PatientInput {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

export interface Patient extends PatientInput {
  id: string;
  createdAt: string;
  revision: number;
  sourceReviewRequired?: boolean;
}

export interface PatientPage {
  patients: Patient[];
  nextCursor: string | null;
}

export type Relationship = "self" | "spouse" | "child" | "other";

interface BasePolicyInput {
  payerId: string;
  payerName: string;
  memberId: string;
  groupNumber?: string;
  priority: 1 | 2 | 3;
}

export type PolicyInput = BasePolicyInput &
  (
    | { relationship: "self" }
    | {
        relationship: Exclude<Relationship, "self">;
        subscriberFirstName: string;
        subscriberLastName: string;
        subscriberDateOfBirth: string;
      }
  );

export interface Policy {
  id: string;
  patientId: string;
  payerId: string;
  payerName: string;
  maskedMemberId: string;
  maskedGroupNumber: string | null;
  relationship: Relationship;
  priority: number;
  enabled: boolean;
  sourceReviewRequired?: boolean;
  createdAt: string;
}

function patientPath(clinicId: string, patientId: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      patientId,
    )
  ) {
    throw new Error("Invalid patient identifier");
  }
  return clinicPath(clinicId, "/patients/" + patientId);
}

export function listPatients(
  clinicId: string,
  query: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const path = clinicPath(clinicId, "/patients");
  const term = query.trim();
  if (term) {
    return apiRequest<PatientPage>(path + "/search", {
      method: "POST",
      body: { query: term, ...(cursor ? { after: cursor } : {}) },
      signal,
    });
  }
  return apiRequest<PatientPage>(
    path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""),
    { signal },
  );
}

export function getPatient(
  clinicId: string,
  patientId: string,
  signal: AbortSignal,
) {
  return apiRequest<Patient>(patientPath(clinicId, patientId), { signal });
}

export function createPatient(clinicId: string, input: PatientInput) {
  return apiRequest<Patient>(clinicPath(clinicId, "/patients"), {
    method: "POST",
    body: input,
  });
}

export function correctPatient(
  clinicId: string,
  patientId: string,
  input: PatientInput & { revision: number },
) {
  return apiRequest<Patient>(patientPath(clinicId, patientId) + "/correct", {
    method: "POST",
    body: input,
  });
}

export function listPolicies(
  clinicId: string,
  patientId: string,
  signal: AbortSignal,
) {
  return apiRequest<{ policies: Policy[] }>(
    patientPath(clinicId, patientId) + "/policies",
    { signal },
  );
}

export function policyHistory(
  clinicId: string,
  patientId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const path = patientPath(clinicId, patientId) + "/policies/history";
  return apiRequest<{ policies: Policy[]; nextCursor: string | null }>(
    path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""),
    { signal },
  );
}

export function createPolicy(
  clinicId: string,
  patientId: string,
  input: PolicyInput,
) {
  return apiRequest<Policy>(patientPath(clinicId, patientId) + "/policies", {
    method: "POST",
    body: input,
  });
}

export function disablePolicy(
  clinicId: string,
  patientId: string,
  policyId: string,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      policyId,
    )
  ) {
    throw new Error("Invalid policy identifier");
  }
  return apiRequest<Policy>(
    patientPath(clinicId, patientId) + "/policies/" + policyId + "/disable",
    { method: "POST" },
  );
}
