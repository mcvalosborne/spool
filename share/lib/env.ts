import path from "node:path";

export const MIN_SECRET_LENGTH = 16;
const REQUIRED_SECRETS = ["SPOOL_API_TOKEN", "OWNER_PASSWORD", "SESSION_SECRET"] as const;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** Lower-cased, de-duplicated, sorted. */
  allowedEmails: string[];
}

const GOOGLE_VARS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "OWNER_GOOGLE_EMAILS"] as const;

function allowlist(raw: string | undefined): string[] {
  const emails = (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
  return [...new Set(emails)].sort();
}

/** "Sign in with Google" is on only when the client id, secret and at least one allowed email are all set. */
export function googleConfig(source: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const clientId = (source.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (source.GOOGLE_CLIENT_SECRET ?? "").trim();
  const allowedEmails = allowlist(source.OWNER_GOOGLE_EMAILS);
  if (!clientId || !clientSecret || allowedEmails.length === 0) return null;
  return { clientId, clientSecret, allowedEmails };
}

/** Google variables that are missing while others are set (a half-finished Google setup). */
export function googleProblems(source: NodeJS.ProcessEnv = process.env): string[] {
  const missing = GOOGLE_VARS.filter((name) =>
    name === "OWNER_GOOGLE_EMAILS" ? allowlist(source[name]).length === 0 : !(source[name] ?? "").trim(),
  );
  return missing.length === GOOGLE_VARS.length ? [] : missing;
}

/**
 * Names of required secrets that are missing or too short.
 * OWNER_PASSWORD may be left out when Google sign-in is fully set up; if it is set, it must still be long enough.
 */
export function secretProblems(source: NodeJS.ProcessEnv = process.env): string[] {
  const google = googleConfig(source) !== null;
  return REQUIRED_SECRETS.filter((name) => {
    const value = source[name] ?? "";
    if (name === "OWNER_PASSWORD" && google && value.length === 0) return false;
    return value.length < MIN_SECRET_LENGTH;
  });
}

/** Called once at server start (instrumentation.ts). Production refuses to boot with weak config. */
export function assertStartupEnv(source: NodeJS.ProcessEnv = process.env): void {
  if (source.NODE_ENV === "production" && (source.RESEND_API_KEY ?? "").trim() && !(source.EMAIL_FROM ?? "").trim()) {
    throw new Error("Spool refuses to start: RESEND_API_KEY is set but EMAIL_FROM is missing.");
  }
  const halfGoogle = googleProblems(source);
  if (halfGoogle.length > 0) {
    const message = `Google sign-in is half set up: ${halfGoogle.join(", ")} missing.`;
    if (source.NODE_ENV === "production") throw new Error(`Spool refuses to start: ${message}`);
    console.warn(`[spool] ${message} Google sign-in stays off.`);
  }
  const bad = secretProblems(source);
  if (bad.length === 0) return;
  const list = bad.join(", ");
  if (source.NODE_ENV === "production") {
    throw new Error(
      `Spool refuses to start: ${list} must be set and at least ${MIN_SECRET_LENGTH} characters long.`,
    );
  }
  console.warn(`[spool] ${list} missing or too short. Run "npm run setup" to generate .env.local.`);
}

export interface Env {
  apiToken: string;
  /** Empty when password sign-in is off (only allowed with Google sign-in set up). */
  ownerPassword: string;
  google: GoogleConfig | null;
  sessionSecret: string;
  ownerName: string;
  publicBaseUrl: string | null;
  databaseUrl: string | null;
  storageDriver: "local" | "s3";
  dataDir: string;
  maxUploadBytes: number;
  isProduction: boolean;
}

/** Read lazily on every call so tests and `next build` never trip on import. */
export function env(): Env {
  const bad = secretProblems();
  if (bad.length > 0) {
    throw new Error(
      `Spool is not configured: ${bad.join(", ")} missing or shorter than ${MIN_SECRET_LENGTH} characters. ` +
        `Run "npm run setup" for local development.`,
    );
  }
  const driver = (process.env.STORAGE_DRIVER ?? "local").toLowerCase();
  if (driver !== "local" && driver !== "s3") {
    throw new Error(`STORAGE_DRIVER must be "local" or "s3", got "${driver}".`);
  }
  const base = (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const maxUpload = Number(process.env.MAX_UPLOAD_BYTES);
  return {
    apiToken: process.env.SPOOL_API_TOKEN!,
    ownerPassword: process.env.OWNER_PASSWORD ?? "",
    google: googleConfig(),
    sessionSecret: process.env.SESSION_SECRET!,
    ownerName: (process.env.OWNER_NAME ?? "").trim(),
    publicBaseUrl: base || null,
    databaseUrl: (process.env.DATABASE_URL ?? "").trim() || null,
    storageDriver: driver,
    dataDir: dataDir(),
    maxUploadBytes: Number.isFinite(maxUpload) && maxUpload > 0 ? maxUpload : 5 * 1024 ** 3,
    isProduction: process.env.NODE_ENV === "production",
  };
}

export function dataDir(): string {
  return process.env.SPOOL_DATA_DIR
    ? path.resolve(process.env.SPOOL_DATA_DIR)
    : path.join(/* turbopackIgnore: true */ process.cwd(), ".data");
}
