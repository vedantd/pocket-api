const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AuthController } = require("../dist/auth/auth.controller");
const { readEnvironment } = require("../dist/config/environment");

test("production login and logout apply matching secure cookie attributes", async () => {
  const config = readEnvironment({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://localhost/test?sslmode=verify-full",
    APP_ORIGIN: "https://demo.example.invalid",
    RESEND_API_KEY: "synthetic-key",
    EMAIL_FROM: "demo@example.invalid",
  });
  const token = "a".repeat(43);
  const calls = [];
  const controller = new AuthController(
    {
      login: async () => ({ token }),
      revoke: async (value) => calls.push(["revoke", value]),
    },
    config,
  );
  const response = {
    cookie: (...args) => calls.push(["cookie", ...args]),
    clearCookie: (...args) => calls.push(["clear", ...args]),
  };
  await controller.login(
    { email: "staff@example.invalid", password: "synthetic-password" },
    response,
  );
  await controller.logout(
    { headers: { cookie: "__Host-clearcheck_session=" + token } },
    response,
  );
  const options = {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
  };
  assert.deepEqual(calls, [
    [
      "cookie",
      "__Host-clearcheck_session",
      token,
      { ...options, maxAge: 43200000 },
    ],
    ["revoke", token],
    ["clear", "__Host-clearcheck_session", options],
  ]);
});
