import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const migrationPath = path.resolve(process.cwd(), "migrations");
const files = fs.readdirSync(migrationPath).filter((file) => file.endsWith(".sql")).sort();

for (const file of files) {
  const sql = fs.readFileSync(path.join(migrationPath, file), "utf8");
  await pool.query(sql);
  console.log(`Applied ${file}`);
}

await pool.end();
