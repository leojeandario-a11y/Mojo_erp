import assert from "node:assert/strict";
import test from "node:test";
import { signBadgeQrPayload, verifyBadgeQrSignature } from "../src/lib/badge-qr-signing.mjs";

test("signed badge payload is stable and tamper detection rejects changed data", () => {
  const key = "0123456789abcdef".repeat(4);
  const payload = {
    version: 1,
    type: "mojo_badge",
    badgeId: "MJP-MKT-00000001",
    directionCode: "MKT",
  };
  const signed = signBadgeQrPayload(payload, key);
  const [prefix, encodedPayload, encodedSignature] = signed.split(".");
  assert.equal(prefix, "MOJO1");
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  assert.equal(verifyBadgeQrSignature(canonical, Buffer.from(encodedSignature, "base64").toString("base64"), key), true);
  const tampered = JSON.stringify({ ...payload, directionCode: "DG" }, Object.keys(payload).sort());
  assert.equal(verifyBadgeQrSignature(tampered, Buffer.from(encodedSignature, "base64").toString("base64"), key), false);
});
