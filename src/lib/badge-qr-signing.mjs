import { createHmac, timingSafeEqual } from "node:crypto";

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function base64UrlEncode(value) {
  return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function signBadgeQrPayload(payload, signingKeyHex) {
  if (!/^[a-fA-F0-9]{64}$/.test(signingKeyHex)) {
    throw new Error("Badge QR signing key must contain exactly 64 hexadecimal characters.");
  }
  const encodedPayload = base64UrlEncode(canonicalJson(payload));
  const signature = createHmac("sha256", Buffer.from(signingKeyHex, "hex"))
    .update(canonicalJson(payload))
    .digest();
  return `MOJO1.${encodedPayload}.${base64UrlEncode(signature)}`;
}

export function verifyBadgeQrSignature(payloadText, signatureText, signingKeyHex) {
  if (!/^[a-fA-F0-9]{64}$/.test(signingKeyHex)) return false;
  const payloadBuffer = Buffer.from(payloadText, "utf8");
  const signatureBuffer = Buffer.from(signatureText, "base64");
  const expected = createHmac("sha256", Buffer.from(signingKeyHex, "hex"))
    .update(payloadBuffer)
    .digest();
  return signatureBuffer.length === expected.length && timingSafeEqual(signatureBuffer, expected);
}
