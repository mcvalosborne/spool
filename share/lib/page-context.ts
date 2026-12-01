import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "./env";
import { isOwnerToken, OWNER_COOKIE } from "./session";

/** Server-component helpers (these use next/headers, so they only work inside a page render). */

export async function isOwnerPage(): Promise<boolean> {
  return isOwnerToken((await cookies()).get(OWNER_COOKIE)?.value);
}

export async function requireOwnerPage(): Promise<void> {
  if (!(await isOwnerPage())) redirect("/login");
}

export async function pageBaseUrl(): Promise<string> {
  const configured = env().publicBaseUrl;
  if (configured) return configured;
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "localhost").split(",")[0]!.trim();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = (h.get("x-forwarded-proto") ?? (local ? "http" : "https")).split(",")[0]!.trim();
  return `${proto}://${host}`;
}

export async function cookieHeaderValue(): Promise<string | null> {
  return (await headers()).get("cookie");
}
