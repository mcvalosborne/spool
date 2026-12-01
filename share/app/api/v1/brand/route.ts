import { BrandRightsError, brandPatchSchema, getBrand, updateBrand } from "@/lib/brand";
import { fail, json, readJson, requireBearer, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Read the white-label settings. Same bearer token as the rest of /api/v1. */
export const GET = route(async (req) => (await requireBearer(req)) ?? json(await getBrand()));

/** Change any subset of the white-label settings; "" clears a field. */
export const PATCH = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const body = await readJson(req, brandPatchSchema, 256 * 1024);
  if (!body.ok) return body.response;
  try {
    return json(await updateBrand(body.data));
  } catch (e) {
    if (e instanceof BrandRightsError) return fail(400, "rights_unconfirmed", e.message);
    throw e;
  }
});
