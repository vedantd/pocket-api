const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");
const { recordAudit } = require("../dist/audit/record-audit");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("audit events are append-only and tenant-scoped under actual runtime credentials", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "audit_api_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const db = new Database(runtime.toString());
  t.after(async () => {
    try {
      await db.onApplicationShutdown();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  const actor = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Audit A','1234567893',$3),($2,'Audit B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const event = {
    organizationId: a,
    actorId: actor,
    action: "PATIENT_CREATED",
    resourceId: randomUUID(),
  };
  await tenant.run(actor, a, "clinic:write", (c) => recordAudit(c, event));
  await assert.rejects(
    tenant.run(actor, b, "clinic:write", (c) => recordAudit(c, event)),
    { code: "42501" },
  );
  await assert.rejects(
    db.transaction((c) => recordAudit(c, event)),
    { code: "42501" },
  );
  for (const sql of [
    "SELECT * FROM app.audit_events",
    "UPDATE app.audit_events SET action = 'ALTERED'",
    "DELETE FROM app.audit_events",
  ]) {
    await assert.rejects(db.query(sql), { code: "42501" });
  }
  const result = await admin.query(
    "SELECT actor_id,action,resource_id FROM app.audit_events WHERE organization_id = $1",
    [a],
  );
  assert.deepEqual(result.rows, [
    { actor_id: actor, action: event.action, resource_id: event.resourceId },
  ]);
});
