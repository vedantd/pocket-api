// Exact published UHC test identity. This shared, pure predicate performs
// no provider calls and never derives a synthetic identity from real data.
export const STEDI_SANDBOX_FIXTURE = Object.freeze({
  payerId: "87726",
  npi: "1999999984",
  memberId: "UHC123456",
  firstName: "Jane",
  lastName: "Doe",
  dateOfBirth: "1971-01-01",
});

interface Person {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

export function matchesStediSyntheticIdentity(
  patient: Person,
  policy: { payerId: string; memberId: string; relationship: string },
): boolean {
  const f = STEDI_SANDBOX_FIXTURE;
  return (
    policy.payerId === f.payerId &&
    policy.memberId === f.memberId &&
    policy.relationship === "self" &&
    patient.firstName === f.firstName &&
    patient.lastName === f.lastName &&
    patient.dateOfBirth === f.dateOfBirth
  );
}

/** Same published test identity, deliberately mapped to the local mock payer. */
export function matchesHealthieMockSyntheticIdentity(
  patient: Person | undefined,
  policy: { payerId: string; memberId: string; relationship: string },
): boolean {
  return (
    policy.payerId === "MOCK" &&
    patient !== undefined &&
    matchesStediSyntheticIdentity(patient, {
      ...policy,
      payerId: STEDI_SANDBOX_FIXTURE.payerId,
    })
  );
}
