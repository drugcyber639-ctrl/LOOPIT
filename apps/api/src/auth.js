import jwt from "jsonwebtoken";
import { getJwtSecret } from "./config.js";
import { pool } from "./db.js";

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, getJwtSecret(), { expiresIn: "30d", algorithm: "HS256" });
}

function authenticate(header) {
  if (!header?.startsWith("Bearer ")) return null;
  return verifyToken(header.slice(7));
}

export function verifyToken(token) {
  return jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  try {
    req.user = authenticate(header);
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session" });
  }
}

export function optionalAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return next();
  try {
    req.user = authenticate(header);
    if (!req.user) return res.status(401).json({ error: "Invalid authorization header" });
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session" });
  }
}

export async function requireAdmin(req, res, next) {
  try {
    const result = await pool.query("SELECT role FROM users WHERE id=$1", [req.user.sub]);
    if (result.rows[0]?.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    return next();
  } catch (error) {
    return next(error);
  }
}
