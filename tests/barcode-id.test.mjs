import assert from "node:assert/strict";
import test from "node:test";

function normalizeBadgeId(value) {
  return value.toUpperCase().replace(/[\s.-]+/g, "");
}

test("barcode IDs with or without punctuation identify the same badge", () => {
  assert.equal(normalizeBadgeId("MJP-DMC-00981028"), "MJPDMC00981028");
  assert.equal(normalizeBadgeId("MJPDMC00981028"), "MJPDMC00981028");
  assert.equal(normalizeBadgeId("MJP DMC.00981028"), "MJPDMC00981028");
});
