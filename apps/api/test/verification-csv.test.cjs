const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  csvCell,
  verificationCsv,
} = require("../dist/verifications/verification-csv");

test("quotes delimiters and escapes spreadsheet formulas", () => {
  assert.equal(csvCell('A,"B"'), '"A,""B"""');
  assert.equal(csvCell("=SUM(1,2)"), '"\'=SUM(1,2)"');
  assert.equal(csvCell("  +123"), '"\'  +123"');
  assert.equal(csvCell("\t@SUM(1)"), '"\' @SUM(1)"');
  assert.equal(csvCell("\r\n-1"), '"\'  -1"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(0), '"0"');
});

test("export header and empty report are deterministic", () => {
  const csv = verificationCsv([]);
  assert.ok(csv.startsWith('"check_id","parent_check_id",'));
  assert.equal(csv.split("\r\n").length, 2);
  assert.equal(csv.includes("date_of_birth"), false);
  assert.equal(csv.includes("provider_reference"), false);
});
