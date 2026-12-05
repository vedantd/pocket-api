import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import {
  createClient,
  createClinic,
  createPatientPolicy,
} from "../src/fixtures/client.mjs";

test("CC-API-001: tenant isolation, CSRF and concurrent idempotency", async () => {
  await withApi(async (context) => {
    const owner = createClient(context);
    const outsider = createClient(context);
    await owner.request("/v1/auth/me", { expected: 401 });
    await owner.register();
    const clinic = await createClinic(owner);
    const base = `/v1/organizations/${clinic.id}`;
    const { patient, policy } = await createPatientPolicy(owner, base);
    await owner.request(base + "/patients", {
      method: "POST",
      body: {
        firstName: "Blocked",
        lastName: "Origin",
        dateOfBirth: "1980-01-01",
      },
      headers: { Origin: "https://foreign.example.invalid" },
      expected: 403,
    });
    await outsider.register();
    await createClinic(outsider);
    await outsider.request(base + "/patients", { expected: 403 });
    await outsider.request(base + "/audit", { expected: 403 });
    await outsider.request(base + "/verifications/export", {
      method: "POST",
      body: {},
      expected: 403,
    });

    const input = {
      kind: "BENEFITS",
      priority: "NORMAL",
      patientId: patient.id,
      policyId: policy.id,
      serviceDate: "2026-12-05",
      serviceType: "PT",
    };
    const headers = { "Idempotency-Key": randomUUID() };
    const submit = () =>
      owner.request(base + "/verifications", {
        method: "POST",
        body: input,
        expected: 202,
        headers,
      });
    const checks = await Promise.all(
      Array.from({ length: 4 }, async () => (await submit()).json()),
    );
    assert.ok(checks.every((check) => check.id === checks[0].id));
    await owner.request(base + "/verifications", {
      method: "POST",
      body: { ...input, serviceDate: "2026-12-06" },
      expected: 409,
      headers,
    });
    const page = await (await owner.request(base + "/verifications")).json();
    assert.equal(page.verifications.length, 1);
    await outsider.request(base + "/verifications/" + checks[0].id, {
      expected: 403,
    });
    await owner.request("/v1/auth/logout", {
      method: "POST",
      expected: 204,
    });
    await owner.request("/v1/auth/me", { expected: 401 });
  });
});
