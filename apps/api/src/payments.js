import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyStripeSignature(payload, signatureHeader, secret, now = Date.now()) {
  const parts = signatureHeader.split(",").map((part) => part.split("=", 2));
  const timestampText = parts.find(([key]) => key === "t")?.[1];
  const timestamp = Number(timestampText);
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!Number.isSafeInteger(timestamp) || Math.abs(now / 1000 - timestamp) > 300 || signatures.length === 0) return false;
  const expected = createHmac("sha256", secret).update(`${timestampText}.${payload}`).digest();
  return signatures.some((signature) => {
    const supplied = Buffer.from(signature, "hex");
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
}
