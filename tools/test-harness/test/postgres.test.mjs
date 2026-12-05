import assert from "node:assert/strict";
import { test } from "node:test";
import {
  databaseIdentity,
  parsePort,
  withPostgres,
} from "../src/environment/postgres.mjs";

function fakeDocker({ remote = false, wrongLabel = false } = {}) {
  const calls = [];
  let label;
  let name;
  async function execute(program, args, options) {
    calls.push({ program, args, options });
    if (program !== "docker") return "";
    switch (args[0]) {
      case "context":
        return remote ? "ssh://remote" : "unix:///var/run/docker.sock";
      case "create":
        name = args[args.indexOf("--name") + 1];
        label = args[args.indexOf("--label") + 1].split("=")[1];
        return "container-id";
      case "port":
        return "127.0.0.1:49152";
      case "inspect":
        return wrongLabel ? "other-run" : label;
      case "rm":
        assert.equal(args.at(-1), name);
        return name;
      default:
        return "";
    }
  }
  return { calls, execute };
}

test("each harness run has distinct ownership and role credentials", () => {
  const a = databaseIdentity();
  const b = databaseIdentity();
  assert.notEqual(a.runId, b.runId);
  assert.notEqual(a.name, b.name);
  assert.notEqual(a.ownerPassword, a.apiPassword);
  assert.notEqual(a.apiPassword, a.workerPassword);
  assert.notEqual(a.ownerPassword, b.ownerPassword);
});

test("port parser rejects non-loopback bindings", () => {
  assert.equal(parsePort("127.0.0.1:49152"), 49152);
  for (const value of ["0.0.0.0:5432", "127.0.0.1:0", "::1:5432"]) {
    assert.throws(() => parsePort(value));
  }
});

test("provisions separate roles, migrates and removes only owned resources", async () => {
  const fake = fakeDocker();
  const result = await withPostgres(async ({ ownerUrl, apiUrl, workerUrl }) => {
    assert.notEqual(ownerUrl, apiUrl);
    assert.notEqual(apiUrl, workerUrl);
    assert.match(apiUrl, /@127\.0\.0\.1:49152\/clearcheck_harness$/);
    return "completed";
  }, fake);
  assert.equal(result, "completed");
  const create = fake.calls.find((call) => call.args[0] === "create");
  assert.ok(create.args.includes("127.0.0.1::5432"));
  const migrate = fake.calls.find((call) => call.program !== "docker");
  assert.ok(migrate.options.env.MIGRATION_DATABASE_URL);
  assert.equal(migrate.options.env.STEDI_TEST_API_KEY, undefined);
  assert.equal(fake.calls.at(-1).args[0], "rm");
});

test("failed scenarios still clean up their owned database", async () => {
  const fake = fakeDocker();
  await assert.rejects(
    withPostgres(async () => {
      throw new Error("scenario failed");
    }, fake),
    /scenario failed/,
  );
  assert.equal(fake.calls.at(-1).args[0], "rm");
});

test("refuses remote Docker and refuses deletion on ownership mismatch", async () => {
  const remote = fakeDocker({ remote: true });
  await assert.rejects(
    withPostgres(async () => {}, remote),
    /local Unix/,
  );
  assert.equal(remote.calls.length, 1);
  const foreign = fakeDocker({ wrongLabel: true });
  await assert.rejects(
    withPostgres(async () => {}, foreign),
    /cleanup failed/,
  );
  assert.equal(
    foreign.calls.some((call) => call.args[0] === "rm"),
    false,
  );
});

test("preserves scenario failure when cleanup also fails", async () => {
  const fake = fakeDocker({ wrongLabel: true });
  await assert.rejects(
    withPostgres(async () => {
      throw new Error("scenario failed");
    }, fake),
    (error) =>
      error instanceof AggregateError &&
      error.errors.length === 2 &&
      error.errors[0].message === "scenario failed",
  );
});
