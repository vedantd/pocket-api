require("reflect-metadata");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { plainToInstance } = require("class-transformer");
const { validate } = require("class-validator");
const {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} = require("@nestjs/common");
const {
  BulkVerificationDto,
} = require("../dist/verifications/bulk-verification.dto");
const {
  submitVerificationBatch,
} = require("../dist/verifications/submit-verification-batch");

function item() {
  return {
    idempotencyKey: randomUUID(),
    input: { kind: "COVERAGE", priority: "NORMAL" },
  };
}

test("validates nested batch size, shape, keys and allowed fields", async () => {
  const validateBatch = (items) =>
    validate(plainToInstance(BulkVerificationDto, { items }), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
  assert.equal((await validateBatch([item()])).length, 0);
  for (const invalid of [
    [],
    Array.from({ length: 21 }, item),
    [null],
    [{ idempotencyKey: "invalid", input: item().input }],
    [{ idempotencyKey: randomUUID() }],
    [{ ...item(), input: { kind: "INVALID", priority: "NORMAL" } }],
    [{ ...item(), input: { ...item().input, extra: true } }],
  ]) {
    assert.ok((await validateBatch(invalid)).length > 0);
  }
});

test("rejects duplicate keys before submitting any item", async () => {
  const first = item();
  await assert.rejects(
    submitVerificationBatch(
      [first, { ...first, idempotencyKey: first.idempotencyKey.toUpperCase() }],
      async () => assert.fail("unexpected submission"),
    ),
    BadRequestException,
  );
});

test("preserves order, serializes calls and reports safe item-level errors", async () => {
  const items = Array.from({ length: 4 }, item);
  let calls = 0;
  let active = 0;
  const outcomes = await submitVerificationBatch(items, async () => {
    assert.equal(++active, 1);
    const index = calls++;
    await Promise.resolve();
    active--;
    if (index === 1) throw new NotFoundException("private detail");
    if (index === 2) throw new ConflictException("private detail");
    if (index === 3) throw new BadRequestException("private detail");
    return { id: "accepted" };
  });
  assert.deepEqual(outcomes, [
    {
      idempotencyKey: items[0].idempotencyKey,
      outcome: "ACCEPTED",
      verification: { id: "accepted" },
    },
    ...["NOT_FOUND", "CONFLICT", "INVALID_INPUT"].map((reason, index) => ({
      idempotencyKey: items[index + 1].idempotencyKey,
      outcome: "REJECTED",
      reason,
    })),
  ]);
});

test("stops on unexpected errors and authorization loss", async () => {
  for (const error of [
    new Error("database failure"),
    new ForbiddenException(),
  ]) {
    let calls = 0;
    await assert.rejects(
      submitVerificationBatch([item(), item(), item()], async () => {
        calls++;
        if (calls === 2) throw error;
        return { id: "accepted" };
      }),
      (caught) => caught === error,
    );
    assert.equal(calls, 2);
  }
});
