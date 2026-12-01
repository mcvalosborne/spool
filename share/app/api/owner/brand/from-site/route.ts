import { z } from "zod";
import { fail, ipHash, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";
import { isLimited, recordHit } from "@/lib/ratelimit";
import { readSiteBrand, SiteError } from "@/lib/site-brand";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.strictObject({ url: z.string().trim().min(3).max(500) });
const LIMIT = { scope: "brand-site", max: 20, windowSec: 15 * 60 };

/** Reads name, colours, font and logo from a homepage for the brand form. Saves nothing. */
export const POST = route(async (req) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  const key = ipHash(req);
  if (await isLimited(LIMIT, key)) return fail(429, "too_many", "Too many lookups. Try again in a few minutes.");
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  await recordHit(LIMIT, key);
  try {
    return json(await readSiteBrand(body.data.url));
  } catch (e) {
    if (e instanceof SiteError) return fail(400, "site_unreadable", e.message);
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      return fail(400, "site_unreadable", "The website took too long to answer.");
    }
    return fail(400, "site_unreadable", "Couldn't read that website. Fill the brand in by hand.");
  }
});
