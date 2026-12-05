import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import {
  createClient,
  createClinic,
  createPatientPolicy,
} from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");
const {
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");

test("CC-API-002: membership changes, rechecks and audited export", async () => {
  await withApi(async (context) => {
    const owner = createClient(context);
    const member = createClient(context);
    await owner.register();
    const clinic = await createClinic(owner);
    const base = "/v1/organizations/" + clinic.id;
    const email = await member.register();
    const actor = await (await member.request("/v1/auth/me")).json();
    await owner.request(base + "/invitations", {
      method: "POST",
      body: { email, role: "viewer" },
      expected: 201,
    });
    const token = context.mailbox.takeTestToken(email, "invitation");
    assert.ok(token, "Synthetic invitation token was delivered");
    await member.request("/v1/invitations/accept", {
      method: "POST",
      body: { token },
    });
    const { patient, policy } = await createPatientPolicy(owner, base);
    const input = {
      kind: "COVERAGE",
      priority: "NORMAL",
      patientId: patient.id,
      policyId: policy.id,
      serviceDate: "2026-12-05",
      serviceType: "PT",
    };
    async function submit(client, body, expected = 202, key = randomUUID()) {
      return client.request(base + "/verifications", {
        method: "POST",
        body,
        expected,
        headers: { "Idempotency-Key": key },
      });
    }
    await member.request(base + "/patients");
    await submit(member, input, 403);
    await member.request(base + "/audit", { expected: 403 });
    await member.request(base + "/verifications/export", {
      method: "POST",
      body: {},
      expected: 403,
    });
    const memberPath = base + "/members/" + actor.userId;
    await owner.request(memberPath, {
      method: "PATCH",
      body: { role: "staff" },
    });
    const primary = await (await submit(member, input)).json();
    const db = new Database(context.database.workerUrl);
    try {
      const provider = new MockCoverageProvider();
      assert.equal(await processNextCoverage(db, provider), "COMPLETED");
      const detailPath = base + "/verifications/" + primary.id;
      const original = await (await owner.request(detailPath)).json();
      assert.equal(original.coverageState, "ACTIVE");
      const recheck = { ...input, parentId: primary.id };
      const key = randomUUID();
      const child = await (await submit(member, recheck, 202, key)).json();
      assert.notEqual(child.id, primary.id);
      const replay = await (await submit(member, recheck, 202, key)).json();
      assert.equal(replay.id, child.id);
      await submit(member, { ...input, parentId: child.id }, 409);
      assert.equal(await processNextCoverage(db, provider), "COMPLETED");
      const result = await (
        await member.request(base + "/verifications/" + child.id)
      ).json();
      assert.equal(result.parentId, primary.id);
      assert.equal(result.coverageState, "ACTIVE");
      assert.deepEqual(
        await (await owner.request(detailPath)).json(),
        original,
      );
      const exported = await owner.request(base + "/verifications/export", {
        method: "POST",
        body: { kind: "COVERAGE" },
      });
      assert.match(exported.headers.get("content-type") ?? "", /^text\/csv/);
      assert.match(exported.headers.get("cache-control") ?? "", /no-store/);
      const csv = await exported.text();
      assert.ok(csv.includes(primary.id));
      assert.ok(csv.includes(child.id));
      assert.ok(!csv.includes("TEST-ACTIVE"), "Export must mask member IDs");
      await owner.request(memberPath, { method: "DELETE", expected: 204 });
      await member.request(detailPath, { expected: 403 });
      const { events } = await (await owner.request(base + "/audit")).json();
      for (const id of [primary.id, child.id]) {
        const checkEvents = events.filter((event) => event.resourceId === id);
        for (const [action, actorKind] of [
          ["VERIFICATION_QUEUED", "USER"],
          ["VERIFICATION_DISPATCH_STARTED", "SYSTEM"],
          ["VERIFICATION_COMPLETED", "SYSTEM"],
        ]) {
          assert.equal(
            checkEvents.filter(
              (event) =>
                event.action === action && event.actorKind === actorKind,
            ).length,
            1,
          );
        }
      }
      assert.equal(
        events.filter((event) => event.action === "VERIFICATION_EXPORTED")
          .length,
        1,
      );
      assert.equal(
        events.filter((event) => event.action === "MEMBER_REMOVED").length,
        1,
      );
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
