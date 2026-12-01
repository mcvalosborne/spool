import { z } from "zod";
import { fail, json, readJson, route } from "@/lib/http";
import { confirmCode } from "@/lib/owner-email";
import { requireOwner } from "@/lib/owner-route";
import { getNotifySettings, saveNotifySettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const schema = z.strictObject({ email: z.email().max(254), code: z.string().regex(/^\s*\d{6}\s*$/) });

const MESSAGE = {
  wrong: "That code isn't right. Check the latest email.",
  expired: "That code has expired. Save the address again for a new one.",
  locked: "Too many wrong codes. Save the address again for a new one.",
} as const;

/** The owner typed the code sent to a new notification address: start using it. */
export const POST = route(async (req) => {
  const refused = requireOwner(req);
  if (refused) return refused;
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  const result = await confirmCode(body.data.email, body.data.code);
  if (result !== "ok") return fail(400, `code_${result}`, MESSAGE[result]);
  const s = await getNotifySettings();
  await saveNotifySettings({ ...s, email: body.data.email.trim() });
  return json({ email: body.data.email.trim(), confirmed: true });
});
