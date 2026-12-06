import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  ExternalIdentityService,
} = require("../../../apps/api/dist/auth/external-identity.service.js");
const {
  OrganizationsService,
} = require("../../../apps/api/dist/organizations/organizations.service.js");
const {
  TenantDatabase,
} = require("../../../apps/api/dist/database/tenant-database.js");
const {
  PatientsService,
} = require("../../../apps/api/dist/patients/patients.service.js");

test("reviewer first sign-in creates isolated populated workspace exactly once", async () => {
  await withApi(async (context) => {
    const api = new Database(context.database.apiUrl);
    const owner = new Database(context.database.ownerUrl);
    try {
      const identities = new ExternalIdentityService(api);
      const organizations = new OrganizationsService(api);
      const patients = new PatientsService(new TenantDatabase(api));
      const identity = () => ({
        subject: randomUUID(),
        email: randomUUID() + "@example.invalid",
        authoritativeEmail: true,
      });
      const first = identity();
      const [user, replay] = await Promise.all([
        identities.resolveGoogle(first, true),
        identities.resolveGoogle(first, true),
      ]);
      assert.equal(user, replay);
      const other = await identities.resolveGoogle(identity(), true);
      const ordinary = await identities.resolveGoogle(identity());
      assert.deepEqual(await organizations.list(ordinary), []);
      const clinics = await organizations.list(user);
      const otherClinics = await organizations.list(other);
      assert.equal(clinics.length, 1);
      assert.equal(otherClinics.length, 1);
      assert.equal(clinics[0].role, "owner");
      assert.notEqual(clinics[0].id, otherClinics[0].id);
      for (const [id, actor] of [
        [clinics[0].id, user],
        [otherClinics[0].id, other],
      ]) {
        const counts = await owner.query(
          `SELECT
             (SELECT count(*)::int FROM app.patients WHERE organization_id=$1) AS patients,
             (SELECT count(*)::int FROM app.insurance_policies WHERE organization_id=$1) AS policies,
             (SELECT count(*)::int FROM app.appointments WHERE organization_id=$1) AS appointments,
             (SELECT count(*)::int FROM app.verifications WHERE organization_id=$1) AS verifications,
             (SELECT count(*)::int FROM app.audit_events WHERE organization_id=$1) AS audit`,
          [id],
        );
        assert.deepEqual(counts.rows[0], {
          patients: 20,
          policies: 20,
          appointments: 30,
          verifications: 0,
          audit: 71,
        });
        const roster = await patients.list(actor, id);
        assert.equal(roster.patients.length, 20);
      }
      await assert.rejects(patients.list(other, clinics[0].id), {
        status: 403,
      });
      await assert.rejects(patients.list(user, otherClinics[0].id), {
        status: 403,
      });
      assert.equal(await identities.resolveGoogle(first, true), user);
      assert.equal((await organizations.list(user)).length, 1);
    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
