const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  apiRequest,
  ApiError,
  clinicPath,
  startGoogleSignIn,
} = require("../src/lib/api.ts");

test("requests preserve same-origin cookie and no-store semantics", async () => {
  const result = await apiRequest(
    "/v1/auth/login",
    { method: "POST", body: { email: "synthetic@example.invalid" } },
    async (url, options) => {
      assert.equal(url, "/v1/auth/login");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.get("content-type"), "application/json");
      assert.deepEqual(JSON.parse(options.body), {
        email: "synthetic@example.invalid",
      });
      return Response.json({ authenticated: true });
    },
  );
  assert.deepEqual(result, { authenticated: true });
});

test("rejects absolute URLs and traversal before network access", async () => {
  for (const path of ["https://example.invalid/v1/auth/me", "/v1/../other"]) {
    await assert.rejects(apiRequest(path, {}, () => assert.fail("network")));
  }
  assert.throws(() => clinicPath("invalid", "/patients"));
});

test("errors retain only HTTP status, not provider or patient content", async () => {
  await assert.rejects(
    apiRequest("/v1/auth/me", {}, async () =>
      Response.json({ sensitive: "synthetic" }, { status: 403 }),
    ),
    (error) =>
      error instanceof ApiError &&
      error.status === 403 &&
      !JSON.stringify(error).includes("synthetic"),
  );
  const response = await apiRequest(
    "/v1/auth/logout",
    { method: "POST" },
    async () => new Response(null, { status: 204 }),
  );
  assert.equal(response, undefined);
});

test("Google sign-in only navigates to the fixed HTTPS authorization endpoint", async () => {
  const allowed =
    "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic";
  const transport = (authorizationUrl) => async (path, options) => {
    assert.equal(path, "/v1/auth/google/start");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "same-origin");
    return Response.json({ authorizationUrl });
  };
  assert.equal(await startGoogleSignIn(transport(allowed)), allowed);
  for (const url of [
    "https://accounts.google.com.evil.invalid/o/oauth2/v2/auth",
    "http://accounts.google.com/o/oauth2/v2/auth",
    "https://accounts.google.com/other",
    "https://user@accounts.google.com/o/oauth2/v2/auth",
    "https://accounts.google.com/o/oauth2/v2/auth#fragment",
    "javascript:alert(1)",
  ]) {
    await assert.rejects(startGoogleSignIn(transport(url)));
  }
});
