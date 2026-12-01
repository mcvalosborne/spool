import fs from "node:fs";
import path from "node:path";
import { afterAll } from "vitest";

// Every test file gets its own throwaway PGlite database and blob folder.
const root = path.join(process.cwd(), ".data");
fs.mkdirSync(root, { recursive: true });
const dir = fs.mkdtempSync(path.join(root, "test-"));

process.env.SPOOL_DATA_DIR = dir;
process.env.SPOOL_API_TOKEN = "test-api-token-0123456789abcdef";
process.env.OWNER_PASSWORD = "test-owner-password-123";
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef";
process.env.OWNER_NAME = "Test Owner";
process.env.STORAGE_DRIVER = "local";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;

afterAll(async () => {
  const { closeDb } = await import("@/lib/db");
  await closeDb().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
});
