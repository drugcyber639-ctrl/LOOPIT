import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { signToken } from "../src/auth.js";

process.env.JWT_SECRET = "test-secret-with-at-least-32-characters";

test("signToken creates a verifiable user session", () => {
  const token = signToken({ id: "123", role: "user" });
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  assert.equal(payload.sub, "123");
  assert.equal(payload.role, "user");
});
