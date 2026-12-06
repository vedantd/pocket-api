const { test } = require("node:test");
const assert = require("node:assert/strict");
const { GoogleAuthController } = require("../dist/auth/google-auth.controller");
const { readEnvironment } = require("../dist/config/environment");

const config = readEnvironment({
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://localhost/test?sslmode=verify-full",
  APP_ORIGIN: "https://demo.example.invalid",
  RESEND_API_KEY: "synthetic-mail-key",
  EMAIL_FROM: "demo@example.invalid",
  GOOGLE_CLIENT_ID: "synthetic.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "synthetic-secret",
});

test("Google callback cookies and redirects do not expose provider credentials", async () => {
  const calls = [];
  const state = "s".repeat(43);
  const browser = "b".repeat(43);
  const session = "x".repeat(43);
  let consumed = false;
  let exchanges = 0;
  const controller = new GoogleAuthController(
    config,
    {
      authorizationUrl: () => "https://accounts.google.com/o/oauth2/v2/auth",
      exchange: async (code, verifier, nonce) => {
        exchanges++;
        assert.equal(code, "synthetic-code");
        assert.equal(verifier, "v".repeat(43));
        assert.equal(nonce, "n".repeat(43));
        return {
          subject: "subject",
          email: "synthetic@gmail.com",
          authoritativeEmail: true,
        };
      },
    },
    {
      start: async () => ({ state, browser }),
      consume: async (receivedState, receivedBrowser) => {
        if (
          consumed ||
          receivedState !== state ||
          receivedBrowser !== browser
        ) {
          throw new Error("Invalid flow");
        }
        consumed = true;
        return { verifier: "v".repeat(43), nonce: "n".repeat(43) };
      },
    },
    { resolveGoogle: async () => "synthetic-user-id" },
    {
      issue: async (id) => {
        assert.equal(id, "synthetic-user-id");
        return { token: session };
      },
    },
  );
  const res = {
    cookie: (...args) => calls.push(["cookie", ...args]),
    clearCookie: (...args) => calls.push(["clear", ...args]),
    redirect: (...args) => calls.push(["redirect", ...args]),
  };
  const req = {
    headers: { cookie: "__Host-clearcheck_google_flow=" + browser },
  };
  assert.equal(controller.status().enabled, true);
  await controller.start(res);
  assert.deepEqual(calls[0], [
    "cookie",
    "__Host-clearcheck_google_flow",
    browser,
    {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 600000,
    },
  ]);
  await controller.callback({ state, code: "synthetic-code" }, req, res);
  assert.deepEqual(calls[2], [
    "cookie",
    "__Host-clearcheck_session",
    session,
    {
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
      maxAge: 43200000,
    },
  ]);
  assert.deepEqual(calls[3], ["redirect", 303, config.appOrigin + "/"]);
  await controller.callback({ state, code: "synthetic-code" }, req, res);
  assert.equal(exchanges, 1);
  assert.deepEqual(calls.at(-1), [
    "redirect",
    303,
    config.appOrigin + "/?auth=google-error",
  ]);
});

test("reviewer allowlist rejects unknown identities before account creation", async () => {
  for (const [email, authoritativeEmail, allowed] of [
    ["reviewer@gmail.com", true, true],
    ["outsider@gmail.com", true, false],
    ["reviewer@gmail.com", false, false],
  ]) {
    let resolutions = 0;
    let sessions = 0;
    let destination;
    const controller = new GoogleAuthController(
      { ...config, reviewerEmails: ["reviewer@gmail.com"] },
      {
        exchange: async () => ({
          email,
          authoritativeEmail,
          subject: "synthetic",
        }),
      },
      { consume: async () => ({ verifier: "v", nonce: "n" }) },
      {
        resolveGoogle: async () => {
          resolutions++;
          return "user";
        },
      },
      {
        issue: async () => {
          sessions++;
          return { token: "synthetic" };
        },
      },
    );
    assert.deepEqual(controller.status(), {
      enabled: true,
      reviewerMode: true,
    });
    await controller.callback(
      { state: "synthetic", code: "synthetic" },
      { headers: {} },
      {
        cookie() {},
        clearCookie() {},
        redirect(_, url) {
          destination = url;
        },
      },
    );
    assert.equal(resolutions, allowed ? 1 : 0);
    assert.equal(sessions, allowed ? 1 : 0);
    assert.equal(
      destination,
      config.appOrigin + (allowed ? "/" : "/?auth=google-error"),
    );
  }
});
