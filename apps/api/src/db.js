import pg from "pg";
import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config();

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const databaseHost = (() => {
  if (!databaseUrl) return "";
  try {
    return new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
})();
const isSupabaseHost = databaseHost.endsWith(".supabase.co") || databaseHost.endsWith(".supabase.com");
const useTls = isSupabaseHost || process.env.DATABASE_SSL === "true";
const poolMax = Number(process.env.DATABASE_POOL_MAX || 10);

if (!Number.isSafeInteger(poolMax) || poolMax < 1 || poolMax > 100) {
  throw new Error("DATABASE_POOL_MAX must be an integer between 1 and 100");
}

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: useTls ? { rejectUnauthorized: true } : false,
  max: poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
});

pool.on("error", () => {
  console.error("Unexpected error from an idle PostgreSQL connection");
});
