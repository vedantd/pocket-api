const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EmailDelivery } = require("../dist/users/email-delivery");
const { readEnvironment } = require("../dist/config/environment");

const base = { DATABASE_URL: "postgresql://127.0.0.1:1/test" };
const recipient = "staff@example.invalid";
const token = "a".repeat(43);

test("local development sends only synthetic mail to the local adapter", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return { ok: true };
  });
  const delivery = new EmailDelivery(
    readEnvironment({ ...base, NODE_ENV: "development" }),
  );
  assert.equal(
    await delivery.sendToken(recipient, "registration", token),
    true,
  );
  assert.equal(calls[0].url, "http://127.0.0.1:8025/api/v1/send");
  assert.equal(calls[0].options.redirect, "error");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(body.To, [{ Email: recipient }]);
  assert.match(body.Text, new RegExp(token));
  assert.equal(
    await delivery.sendToken("staff@example.com", "registration", token),
    false,
  );
  assert.equal(calls.length, 1);
  assert.throws(() => delivery.takeTestToken(recipient, "registration"));
});

test("production email uses a fixed HTTPS endpoint and handles rejection", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls++;
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer synthetic-key");
    assert.ok(options.signal instanceof AbortSignal);
    const body = JSON.parse(options.body);
    assert.equal(body.from, "demo@example.invalid");
    assert.deepEqual(body.to, [recipient]);
    assert.match(body.text, new RegExp(token));
    if (calls === 2) return { ok: false };
    if (calls === 3) throw new DOMException("timeout", "TimeoutError");
    return { ok: true };
  });
  const config = readEnvironment({
    ...base,
    NODE_ENV: "production",
    DATABASE_URL: base.DATABASE_URL + "?sslmode=verify-full",
    APP_ORIGIN: "https://demo.example.invalid",
    RESEND_API_KEY: "synthetic-key",
    EMAIL_FROM: "demo@example.invalid",
  });
  const delivery = new EmailDelivery(config);
  assert.equal(await delivery.sendToken(recipient, "invitation", token), true);
  assert.equal(await delivery.sendToken(recipient, "invitation", token), false);
  assert.equal(await delivery.sendToken(recipient, "invitation", token), false);
  assert.equal(calls, 3);
  assert.throws(() => delivery.takeTestToken(recipient, "invitation"));
});

test("test delivery stays in process and separates purposes", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected network");
  });
  const delivery = new EmailDelivery(
    readEnvironment({ ...base, NODE_ENV: "test" }),
  );
  assert.equal(
    await delivery.sendToken(recipient, "registration", token),
    true,
  );
  assert.equal(delivery.takeTestToken(recipient, "invitation"), undefined);
  assert.equal(delivery.takeTestToken(recipient, "registration"), token);
  assert.equal(delivery.takeTestToken(recipient, "registration"), undefined);
  assert.equal(network.mock.callCount(), 0);
});
