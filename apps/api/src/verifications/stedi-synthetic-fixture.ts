// Published synthetic identities only. No real patient, arbitrary payer,
// credential or provider traffic can be derived from these constants.
export const STEDI_SANDBOX_FIXTURE = Object.freeze({
  payerId: "87726",
  npi: "1999999984",
  memberId: "UHC123456",
  firstName: "Jane",
  lastName: "Doe",
  dateOfBirth: "1971-01-01",
});

export const STEDI_CIGNA_SANDBOX_FIXTURE = Object.freeze({
  payerId: "62308",
  npi: "1999999984",
  memberId: "23456789100",
  firstName: "James",
  lastName: "Jones",
  dateOfBirth: "1991-02-02",
  serviceDate: "2024-06-17",
});

interface Person {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

interface Policy {
  payerId: string;
  memberId: string;
  relationship: string;
}

function matchesIdentity(
  fixture: Person & { payerId: string; memberId: string },
  patient: Person,
  policy: Policy,
): boolean {
  return (
    policy.payerId === fixture.payerId &&
    policy.memberId === fixture.memberId &&
    policy.relationship === "self" &&
    patient.firstName === fixture.firstName &&
    patient.lastName === fixture.lastName &&
    patient.dateOfBirth === fixture.dateOfBirth
  );
}

export function matchesStediSyntheticIdentity(
  patient: Person,
  policy: Policy,
): boolean {
  return (
    matchesIdentity(STEDI_SANDBOX_FIXTURE, patient, policy) ||
    matchesIdentity(STEDI_CIGNA_SANDBOX_FIXTURE, patient, policy)
  );
}

// The Cigna mock's observed coverage is historical. Limit outbound dispatch
// to the one approved service date, never the entire plan interval.
export function matchesStediSyntheticCoverage(
  patient: Person,
  policy: Policy,
  serviceDate: string,
): boolean {
  return (
    matchesIdentity(STEDI_SANDBOX_FIXTURE, patient, policy) ||
    (serviceDate === STEDI_CIGNA_SANDBOX_FIXTURE.serviceDate &&
      matchesIdentity(STEDI_CIGNA_SANDBOX_FIXTURE, patient, policy))
  );
}

export function selectStediSyntheticFixture(value: string | undefined) {
  if (value === undefined || value === "uhc") return STEDI_SANDBOX_FIXTURE;
  if (value === "cigna") return STEDI_CIGNA_SANDBOX_FIXTURE;
  throw new Error("Unsupported Stedi synthetic fixture");
}

/** Preserve the existing exact UHC identity mapped to the local mock payer. */
export function matchesHealthieMockSyntheticIdentity(
  patient: Person | undefined,
  policy: Policy,
): boolean {
  return (
    policy.payerId === "MOCK" &&
    patient !== undefined &&
    matchesIdentity(STEDI_SANDBOX_FIXTURE, patient, {
      ...policy,
      payerId: STEDI_SANDBOX_FIXTURE.payerId,
    })
  );
}
