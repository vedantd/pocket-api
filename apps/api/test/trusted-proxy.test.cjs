const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");

const base = {
  DATABASE_URL: "postgresql://127.0.0.1:1/test",
  NODE_ENV: "test",
};

test("trust proxy configuration accepts only explicit gateway addresses", () => {
  assert.deepEqual(readEnvironment(base).trustedProxyIps, []);
  assert.deepEqual(
    readEnvironment({ ...base, TRUSTED_PROXY_IPS: "127.0.0.1, ::1" })
      .trustedProxyIps,
    ["127.0.0.1", "::1"],
  );
  for (const value of ["true", "1", "0.0.0.0", "::", "10.0.0.0/8", "all"]) {
    assert.throws(
      () => readEnvironment({ ...base, TRUSTED_PROXY_IPS: value }),
      /exact trusted gateway/,
    );
  }
});

test("untrusted forwarding headers do not change the client IP; explicitly trusted gateways do", async (t) => {
  for (const trusted of [false, true]) {
    const app = await createApplication(
      readEnvironment({
        ...base,
        TRUSTED_PROXY_IPS: trusted ? "127.0.0.1" : "",
      }),
    );
    t.after(() => app.close());
    const express = app.getHttpAdapter().getInstance();
    express.get("/test-proxy-ip", (req, res) => res.json({ ip: req.ip }));
    await app.listen(0, "127.0.0.1");
    const response = await fetch(
      "http://127.0.0.1:" +
        app.getHttpServer().address().port +
        "/test-proxy-ip",
      {
        headers: { "x-forwarded-for": "198.51.100.17" },
      },
    );
    assert.deepEqual(await response.json(), {
      ip: trusted ? "198.51.100.17" : "127.0.0.1",
    });
  }
});
