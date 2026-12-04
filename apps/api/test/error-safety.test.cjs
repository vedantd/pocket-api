require("reflect-metadata");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Body, Controller, Get, Module, Post } = require("@nestjs/common");
const { IsEmail } = require("class-validator");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");

class TestDto {}
IsEmail()(TestDto.prototype, "email");

class TestController {
  validate(input) {
    return input;
  }
  fail() {
    throw new Error("private-exception-marker");
  }
}
Controller("test-errors")(TestController);
Body()(TestController.prototype, "validate", 0);
Reflect.defineMetadata(
  "design:paramtypes",
  [TestDto],
  TestController.prototype,
  "validate",
);
Post("validate")(
  TestController.prototype,
  "validate",
  Object.getOwnPropertyDescriptor(TestController.prototype, "validate"),
);
Get("fail")(
  TestController.prototype,
  "fail",
  Object.getOwnPropertyDescriptor(TestController.prototype, "fail"),
);
class TestModule {}
Module({ controllers: [TestController] })(TestModule);

test("global HTTP validation and exception handling never expose private values", async (t) => {
  const app = await createApplication(
    readEnvironment({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://127.0.0.1:1/test",
      SWAGGER_ENABLED: "false",
    }),
    TestModule,
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port;
  const invalid = await fetch(base + "/v1/test-errors/validate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({ email: "private-rejected-marker" }),
  });
  assert.equal(invalid.status, 400);
  const invalidText = await invalid.text();
  assert.deepEqual(JSON.parse(invalidText), {
    error: { code: "INVALID_REQUEST", message: "Request validation failed" },
  });
  assert.doesNotMatch(invalidText, /private-rejected-marker|stack/);
  const unexpected = await fetch(base + "/v1/test-errors/fail");
  assert.equal(unexpected.status, 500);
  const unexpectedText = await unexpected.text();
  assert.deepEqual(JSON.parse(unexpectedText), {
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
  });
  assert.doesNotMatch(unexpectedText, /private-exception-marker|stack/);
});
