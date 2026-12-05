const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const {
  readHealthieConnectionScope,
  resolveHealthieVisitMapping,
} = require("../dist/ehr/providers/healthie/healthie-context");

const {
  registerHealthieConnection,
} = require("../dist/ehr/providers/healthie/healthie-register");

const {
  registerLocalHealthieConnection,
} = require("../dist/ehr/providers/healthie/healthie-credential");

const {
  confirmHealthieMapping,
  healthieMappingCandidates,
} = require("../dist/ehr/providers/healthie/healthie-mapping-confirmation");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("EHR configurations and mappings are scoped, immutable and constrained", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "ehr_config_" + randomUUID().replaceAll("-", "");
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
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'EHR A','1234567893',$3),($2,'EHR B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'owner'),($2,$3,'owner')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const run = (org, fn) => tenant.run(actor, org, "organization:manage", fn);
  const connection = async (org) =>
    run(org, async (c) => {
      const result = await c.query(
        "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
        [org],
      );
      return result.rows[0].id;
    });
  const first = await connection(a);
  const second = await connection(b);
  const external = randomUUID();
  const credential = randomUUID();
  const configure = (org, id, source, reference, environment = "sandbox") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_connection_configurations
          (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
          VALUES ($1,$2,'healthie',$3,$4,$5)`,
        [org, id, environment, source, reference],
      ),
    );
  const resolver = async (org, ref) => {
    assert.equal(org, a);
    assert.equal(ref, credential);
    return { apiKey: "synthetic" };
  };
  let probes = 0;
  const probe = async (_url, options) => {
    probes++;
    assert.deepEqual(JSON.parse(options.body).variables, {});
    assert.match(JSON.parse(options.body).query, /currentUser/);
    return Response.json({
      data: {
        currentUser: { id: "synthetic-user", organization_id: external },
      },
    });
  };
  const register = () =>
    registerHealthieConnection(tenant, actor, a, credential, resolver, probe);
  const localEnv = {
    NODE_ENV: "development",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_API_KEY: "synthetic",
    HEALTHIE_LOCAL_ORGANIZATION_ID: a,
    HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: credential,
  };
  const [registered, replay] = await Promise.all([
    registerLocalHealthieConnection(tenant, actor, a, localEnv, probe),
    register(),
  ]);
  assert.deepEqual(registered, { kind: "CONNECTED", connectionId: first });
  assert.deepEqual(replay, registered);
  assert.equal(probes, 2);
  assert.deepEqual(
    await registerLocalHealthieConnection(
      tenant,
      actor,
      b,
      localEnv,
      async () => assert.fail("Cross-tenant transport"),
    ),
    { kind: "REVIEW", reason: "CREDENTIAL_UNAVAILABLE" },
  );
  assert.equal(probes, 2);
  await assert.rejects(
    registerHealthieConnection(
      tenant,
      actor,
      b,
      randomUUID(),
      async () => ({ apiKey: "synthetic" }),
      probe,
    ),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(
    registerHealthieConnection(
      tenant,
      actor,
      a,
      randomUUID(),
      async () => ({ apiKey: "synthetic" }),
      probe,
    ),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(configure(b, second, external, randomUUID()), {
    code: "23505",
  });
  await assert.rejects(configure(b, second, randomUUID(), credential), {
    code: "23505",
  });
  await assert.rejects(
    configure(b, second, randomUUID(), randomUUID(), "production"),
    { code: "23514" },
  );
  await assert.rejects(configure(a, second, randomUUID(), randomUUID()), {
    code: "23503",
  });
  await configure(b, second, randomUUID(), randomUUID());

  const payer = (org, id, provider = "mock", payerId = "MOCK") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_payer_mappings
          (organization_id,connection_id,external_plan_id,external_payer_id,
           eligibility_provider,eligibility_payer_id,payer_name)
          VALUES ($1,$2,'plan-1','payer-1',$3,$4,'Synthetic payer')`,
        [org, id, provider, payerId],
      ),
    );
  const service = (org, id, type = "PT") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_service_mappings
          (organization_id,connection_id,external_type_id,service_type,time_zone)
          VALUES ($1,$2,'type-1',$3,'America/New_York')`,
        [org, id, type],
      ),
    );
  await payer(a, first);
  await payer(b, second);
  await service(a, first);
  await service(b, second);
  await assert.rejects(payer(a, second), { code: "23503" });
  await assert.rejects(service(a, second), { code: "23503" });
  await assert.rejects(payer(a, first, "stedi", "MOCK"), { code: "23514" });
  await assert.rejects(service(a, first, "UNKNOWN"), { code: "23514" });

  const scope = await readHealthieConnectionScope(tenant, actor, a, first);
  assert.deepEqual(scope, {
    connectionId: first,
    externalOrganizationId: external,
    credentialReference: credential,
  });
  const mappingInput = {
    externalPlanId: "plan-1",
    sourcePayerId: "payer-1",
    externalAppointmentTypeId: "type-1",
  };
  const mapped = await resolveHealthieVisitMapping(
    tenant,
    actor,
    a,
    scope,
    mappingInput,
  );
  assert.deepEqual(mapped, {
    kind: "MAPPED",
    eligibilityProvider: "mock",
    mapping: {
      ...mappingInput,
      payerId: "MOCK",
      payerName: "Synthetic payer",
      serviceType: "PT",
      timeZone: "America/New_York",
    },
  });
  for (const [patch, reason] of [
    [{ externalPlanId: "wrong" }, "PAYER_UNMAPPED"],
    [{ sourcePayerId: "wrong" }, "PAYER_UNMAPPED"],
    [{ externalAppointmentTypeId: "wrong" }, "SERVICE_UNMAPPED"],
  ]) {
    assert.deepEqual(
      await resolveHealthieVisitMapping(tenant, actor, a, scope, {
        ...mappingInput,
        ...patch,
      }),
      { kind: "REVIEW", reason },
    );
  }
  await assert.rejects(
    readHealthieConnectionScope(tenant, actor, a, second),
    (error) => error.getStatus() === 404,
  );
  await assert.rejects(
    resolveHealthieVisitMapping(tenant, actor, b, scope, mappingInput),
    (error) => error.getStatus() === 404,
  );
  await assert.rejects(
    resolveHealthieVisitMapping(
      tenant,
      actor,
      a,
      { ...scope, credentialReference: randomUUID() },
      mappingInput,
    ),
    (error) => error.getStatus() === 404,
  );
  const viewer = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [viewer, viewer + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'viewer')",
    [a, viewer],
  );
  await assert.rejects(
    readHealthieConnectionScope(tenant, viewer, a, first),
    (error) => error.getStatus() === 403,
  );
  await assert.rejects(
    resolveHealthieVisitMapping(tenant, viewer, a, scope, mappingInput),
    (error) => error.getStatus() === 403,
  );

  await assert.rejects(
    registerHealthieConnection(
      tenant,
      viewer,
      a,
      credential,
      async () => assert.fail("Unauthorized credential lookup"),
      async () => assert.fail("Unauthorized transport"),
    ),
    (error) => error.getStatus() === 403,
  );

  await assert.rejects(
    registerLocalHealthieConnection(tenant, viewer, a, localEnv, async () =>
      assert.fail("Unauthorized local transport"),
    ),
    (error) => error.getStatus() === 403,
  );

  for (const table of [
    "ehr_connection_configurations",
    "ehr_payer_mappings",
    "ehr_service_mappings",
  ]) {
    const rows = await run(a, (c) =>
      c.query("SELECT connection_id FROM app." + table),
    );
    assert.deepEqual(rows.rows, [{ connection_id: first }]);
    assert.equal(
      (await db.query("SELECT connection_id FROM app." + table)).rowCount,
      0,
    );
    await assert.rejects(db.query("DELETE FROM app." + table), {
      code: "42501",
    });
  }

  const batch = {
    kind: "BATCH",
    patient: { externalId: "patient", active: true, firstName: "Synthetic" },
    policies: [
      {
        externalPatientId: "patient",
        sourcePriority: "primary",
        externalPlanId: "plan-2",
        sourcePayerId: "payer-2",
        memberId: "private-synthetic-member",
      },
    ],
    appointments: [
      { externalPatientId: "patient", externalTypeId: "type-2" },
      { externalPatientId: "patient", externalTypeId: "type-2" },
    ],
  };
  assert.deepEqual(healthieMappingCandidates(batch), {
    kind: "CANDIDATES",
    payer: { externalPlanId: "plan-2", sourcePayerId: "payer-2" },
    appointmentTypes: ["type-2"],
  });
  const selection = {
    externalPlanId: "plan-2",
    sourcePayerId: "payer-2",
    eligibilityProvider: "stedi",
    payerId: "87726",
    payerName: "Synthetic UHC",
    externalAppointmentTypeId: "type-2",
    serviceType: "PT",
    timeZone: "America/New_York",
  };
  const confirm = (input = selection, org = a, who = actor, read = batch) =>
    confirmHealthieMapping(tenant, who, org, scope, read, input);
  await assert.rejects(confirm(selection, b), (e) => e.getStatus() === 404);
  await assert.rejects(
    confirm(selection, a, viewer),
    (e) => e.getStatus() === 403,
  );
  await assert.rejects(
    confirm({ ...selection, externalPlanId: "guessed" }),
    (e) => e.getStatus() === 400,
  );
  await assert.rejects(
    confirm({ ...selection, timeZone: "invalid" }),
    (e) => e.getStatus() === 400,
  );
  const results = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(results, [{ kind: "CONFIRMED" }, { kind: "CONFIRMED" }]);
  await assert.rejects(
    confirm({ ...selection, serviceType: "OT" }),
    (e) => e.getStatus() === 409,
  );
  assert.deepEqual(
    await resolveHealthieVisitMapping(tenant, actor, a, scope, {
      externalPlanId: selection.externalPlanId,
      sourcePayerId: selection.sourcePayerId,
      externalAppointmentTypeId: selection.externalAppointmentTypeId,
    }),
    {
      kind: "MAPPED",
      eligibilityProvider: "stedi",
      mapping: {
        externalPlanId: selection.externalPlanId,
        sourcePayerId: selection.sourcePayerId,
        payerId: selection.payerId,
        payerName: selection.payerName,
        externalAppointmentTypeId: selection.externalAppointmentTypeId,
        serviceType: selection.serviceType,
        timeZone: selection.timeZone,
      },
    },
  );
  // Conflicting service confirmation rolls back the newly inserted payer.
  const newBatch = {
    ...batch,
    policies: [{ ...batch.policies[0], externalPlanId: "plan-3" }],
  };
  await assert.rejects(
    confirm(
      { ...selection, externalPlanId: "plan-3", serviceType: "OT" },
      a,
      actor,
      newBatch,
    ),
    (e) => e.getStatus() === 409,
  );
  assert.equal(
    (
      await run(a, (c) =>
        c.query(
          "SELECT connection_id FROM app.ehr_payer_mappings WHERE external_plan_id = 'plan-3'",
        ),
      )
    ).rowCount,
    0,
  );
});
