#!/usr/bin/env node
// Generates local development secrets into .env.local and prints them once.
// `npm run setup` always reports; `--if-missing` (used by predev) stays quiet when the file is complete.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, ".env.local");
const quiet = process.argv.includes("--if-missing");
const MIN = 16;

const secret = (bytes) => randomBytes(bytes).toString("base64url");
const wanted = {
  SPOOL_API_TOKEN: () => `spool_${secret(32)}`,
  OWNER_PASSWORD: () => secret(18),
  SESSION_SECRET: () => secret(48),
};

const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
const current = Object.fromEntries(
  existing
    .split(/\r?\n/)
    .map((line) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);

const created = {};
for (const [name, make] of Object.entries(wanted)) {
  if ((current[name] ?? "").length < MIN) created[name] = make();
}

if (Object.keys(created).length === 0) {
  if (!quiet) console.log(`.env.local already has all three secrets. Nothing changed.\n  ${file}`);
  process.exit(0);
}

let next = existing
  .split(/\r?\n/)
  .filter((line) => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    return !(m && m[1] in created);
  })
  .join("\n")
  .trimEnd();
if (!next) {
  next = [
    "# Spool share: local development settings. Never commit this file.",
    "OWNER_NAME=",
    "# PUBLIC_BASE_URL=http://localhost:3000",
  ].join("\n");
}
next += "\n" + Object.entries(created).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
fs.writeFileSync(file, next, { mode: 0o600 });
fs.chmodSync(file, 0o600);

console.log(`\nSpool: wrote new secrets to ${file}\n`);
for (const [k, v] of Object.entries(created)) console.log(`  ${k}=${v}`);
console.log(
  "\nThese are shown once. SPOOL_API_TOKEN goes into the Mac app; OWNER_PASSWORD signs you in at /login.\n",
);
