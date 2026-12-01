import { BrandRightsError, brandPatchSchema, getBrand, updateBrand } from "@/lib/brand";
import { fail, json, readJson, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => requireOwner(req) ?? json(await getBrand()));

export const POST = route(async (req) => {
  const refused = requireOwner(req);
  if (refused) return refused;
  const body = await readJson(req, brandPatchSchema, 256 * 1024);
  if (!body.ok) return body.response;
  try {
    return json(await updateBrand(body.data));
  } catch (e) {
    if (e instanceof BrandRightsError) return fail(400, "rights_unconfirmed", e.message);
    throw e;
  }
});
