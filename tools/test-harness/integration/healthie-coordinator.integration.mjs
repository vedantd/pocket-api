import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { createClient } from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  TenantDatabase,
} = require("../../../apps/api/dist/database/tenant-database.js");
const {
  HealthieOperationStore,
} = require("../../../apps/api/dist/ehr/providers/healthie/healthie-operation-store.js");

test("CC-HEALTHIE-COORD-001: independent replicas share leases, previews and fencing", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    const outsider = createClient(context);
    await client.register();
    await outsider.register();
    const actor = await (await client.request("/v1/auth/me")).json();
    const other = await (await outsider.request("/v1/auth/me")).json();
    const clinic = await (
      await client.request("/v1/organizations", {
        method: "POST",
        expected: 201,
        body: { name: "Synthetic coordinator", npi: "1999999984" },
      })
    ).json();
    const db1 = new Database(context.database.apiUrl);
    const db2 = new Database(context.database.apiUrl);
    const owner = new Database(context.database.ownerUrl);
    const tenant = new TenantDatabase(db1);
    const secondTenant = new TenantDatabase(db2);
    const a = new HealthieOperationStore(tenant);
    const b = new HealthieOperationStore(secondTenant);
    const uid = actor.userId;
    const org = clinic.id;
    try {
      const scope = await tenant.run(
        uid,
        org,
        "organization:manage",
        async (c) => {
          const result = await c.query(
            "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
            [org],
          );
          const binding = {
            connectionId: result.rows[0].id,
            externalOrganizationId: "synthetic-staging",
            credentialReference: randomUUID(),
          };
          await c.query(
            `INSERT INTO app.ehr_connection_configurations
             (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
           VALUES ($1,$2,'healthie','sandbox',$3,$4)`,
            [
              org,
              binding.connectionId,
              binding.externalOrganizationId,
              binding.credentialReference,
            ],
          );
          return binding;
        },
      );
      const key = [org, scope.connectionId];
      const candidates = {
        kind: "CANDIDATES",
        payer: { externalPlanId: "plan", sourcePayerId: "payer" },
        appointmentTypes: ["type"],
      };
      const race = await Promise.all([
        a.acquireRead(uid, org, scope),
        b.acquireRead(uid, org, scope),
      ]);
      assert.equal(race.filter(Boolean).length, 1);
      const token = race.find(Boolean);
      assert.equal(await b.acquireRead(uid, org, scope), null);
      const preview = await a.publish(uid, org, scope, token, candidates);
      assert.equal(preview.kind, "PREVIEW");
      assert.deepEqual(preview.payer, candidates.payer);
      assert.equal(await b.acquireRead(uid, org, scope), null);
      await assert.rejects(
        b.acquireConfirmation(other.userId, org, scope, preview.previewId),
        (error) => error.getStatus() === 403,
      );
      assert.equal(
        await b.acquireConfirmation(
          uid,
          org,
          { ...scope, credentialReference: randomUUID() },
          preview.previewId,
        ),
        null,
      );
      const confirms = await Promise.all([
        a.acquireConfirmation(uid, org, scope, preview.previewId),
        b.acquireConfirmation(uid, org, scope, preview.previewId),
      ]);
      assert.equal(confirms.filter(Boolean).length, 1);
      const confirmation = confirms.find(Boolean);
      assert.deepEqual(confirmation.candidates, candidates);
      await secondTenant.run(
        uid,
        org,
        "clinic:write",
        b.fence(org, scope, confirmation.token),
      );
      await a.release(uid, org, scope, token);
      await tenant.run(
        uid,
        org,
        "clinic:write",
        a.fence(org, scope, confirmation.token),
      );
      await owner.query(
        "UPDATE app.ehr_healthie_operations SET lease_until = clock_timestamp() - interval '1 second', next_read_at = clock_timestamp() - interval '1 second' WHERE organization_id = $1 AND connection_id = $2",
        key,
      );
      const replacement = await b.acquireRead(uid, org, scope);
      assert.ok(replacement);
      await assert.rejects(
        tenant.run(
          uid,
          org,
          "clinic:write",
          a.fence(org, scope, confirmation.token),
        ),
        /operation expired/,
      );
      assert.equal(
        await a.publish(uid, org, scope, confirmation.token, candidates),
        null,
      );
      await a.release(uid, org, scope, confirmation.token);
      await secondTenant.run(
        uid,
        org,
        "clinic:write",
        b.fence(org, scope, replacement),
      );
      const next = await b.publish(uid, org, scope, replacement, candidates);
      assert.equal(next.kind, "PREVIEW");
      await owner.query(
        "UPDATE app.ehr_healthie_operations SET preview_until = clock_timestamp() - interval '1 second' WHERE organization_id = $1 AND connection_id = $2",
        key,
      );
      assert.equal(
        await a.acquireConfirmation(uid, org, scope, next.previewId),
        null,
      );
    } finally {
      await Promise.all([
        db1.onApplicationShutdown(),
        db2.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
