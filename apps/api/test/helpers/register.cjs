const assert = require("node:assert/strict");
const { EmailDelivery } = require("../../dist/users/email-delivery");

async function registerAccount(app, post, credentials) {
  const start = await post("register", { email: credentials.email });
  assert.equal(start.status, 202);
  const token = app
    .get(EmailDelivery)
    .takeTestToken(credentials.email.toLowerCase(), "registration");
  assert.equal(typeof token, "string");
  const complete = await post("register/complete", {
    token,
    password: credentials.password,
  });
  assert.equal(complete.status, 204);
}
module.exports = { registerAccount };
