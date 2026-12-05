const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPair, SignJWT } = require("jose");
const { readEnvironment } = require("../dist/config/environment");
const {
  googleAuthorizationUrl,
  verifyGoogleIdToken,
} = require("../dist/auth/google-oidc.service");

const clientId = "synthetic.apps.googleusercontent.com";
const nonce = "n".repeat(43);
const base = { DATABASE_URL: "postgresql://localhost:5432/test" };

test("Google config requires both credentials and derives the callback", () => {
  assert.equal(readEnvironment(base).google, null);
  assert.throws(() => readEnvironment({ ...base, GOOGLE_CLIENT_ID: clientId }));
  assert.throws(() =>
    readEnvironment({ ...base, GOOGLE_CLIENT_SECRET: "synthetic-secret" }),
  );
  const config = readEnvironment({
    ...base,
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: "synthetic-secret",
  }).google;
  const url = new URL(
    googleAuthorizationUrl(config, {
      state: "s".repeat(43),
      nonce,
      challenge: "c".repeat(43),
    }),
  );
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(
    url.searchParams.get("redirect_uri"),
    "http://localhost:3000/v1/auth/google/callback",
  );
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("nonce"), nonce);
  assert.equal(url.searchParams.has("client_secret"), false);
});

test("Google ID token verification rejects invalid claims and signatures", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://accounts.google.com",
    aud: clientId,
    sub: "synthetic-google-subject",
    iat: now,
    exp: now + 300,
    nonce,
    email: "synthetic@gmail.com",
    email_verified: true,
  };
  const sign = (overrides = {}, key = privateKey) =>
    new SignJWT({ ...claims, ...overrides })
      .setProtectedHeader({ alg: "RS256" })
      .sign(key);
  const verify = (token) =>
    verifyGoogleIdToken(token, clientId, nonce, async () => publicKey);

  assert.deepEqual(await verify(await sign()), {
    subject: claims.sub,
    email: claims.email,
    authoritativeEmail: true,
  });
  assert.equal(
    (
      await verify(
        await sign({
          email: "synthetic@example.invalid",
          hd: "example.invalid",
        }),
      )
    ).authoritativeEmail,
    true,
  );
  for (const overrides of [
    { iss: "https://evil.example.invalid" },
    { aud: "another-client" },
    { nonce: "wrong" },
    { exp: now - 60 },
    { iat: now - 3600 },
    { email_verified: false },
    { email_verified: "true" },
    { email: "synthetic@example.invalid" },
    { azp: "another-client" },
    { aud: [clientId, "another-client"] },
  ]) {
    await assert.rejects(verify(await sign(overrides)), { status: 401 });
  }
  await assert.rejects(verify(await sign({}, other.privateKey)), {
    status: 401,
  });
  await assert.rejects(verify("invalid"), { status: 401 });
});
