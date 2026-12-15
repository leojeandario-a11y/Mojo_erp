import { signBadgeQrPayload } from "../src/lib/badge-qr-signing.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((item) => {
  const index = item.indexOf("=");
  return index > 0 ? [item.slice(0, index), item.slice(index + 1)] : [item, ""];
}));

const key = process.env.MOJO_BADGE_QR_SIGNING_KEY;
if (!key) throw new Error("Set MOJO_BADGE_QR_SIGNING_KEY in the environment.");

const payload = Object.fromEntries(Object.entries({
  version: 1,
  type: "mojo_badge",
  badgeId: args.badgeId,
  nif: args.nif || undefined,
  ninu: args.ninu || undefined,
  birthDate: args.birthDate || undefined,
  directionCode: args.directionCode || undefined,
  directionName: args.directionName || undefined,
}).filter(([, value]) => value !== undefined));

if (!payload.badgeId) throw new Error("badgeId is required.");
console.log(signBadgeQrPayload(payload, key));
