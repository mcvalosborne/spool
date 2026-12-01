#!/usr/bin/env node
// Applies supabase/schema.sql to DATABASE_URL. Safe to re-run (the schema is idempotent).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first, e.g. DATABASE_URL=postgres://... npm run db:apply");
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = fs.readFileSync(path.join(root, "supabase", "schema.sql"), "utf8");
const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
try {
  await sql.unsafe(schema);
  console.log("Schema applied.");
} finally {
  await sql.end({ timeout: 5 });
}
