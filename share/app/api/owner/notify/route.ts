import { canSendMail } from "@/lib/email";
import { fail, json, readJson, route } from "@/lib/http";
import { isConfirmed, pendingEmail, signInEmails, startConfirmation } from "@/lib/owner-email";
import { requireOwner } from "@/lib/owner-route";
import { CODE_SEND_EMAIL_LIMIT, isLimited, recordHit } from "@/lib/ratelimit";
import { getNotifySettings, notifySchema, saveNotifySettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

async function view() {
  const s = await getNotifySettings();
  // With Google sign-in and nothing saved yet, suggest the sign-in address.
  const email = s.email || signInEmails()[0] || "";
  return { ...s, email, canSend: canSendMail(), pendingEmail: await pendingEmail() };
}

export const GET = route(async (req) => requireOwner(req) ?? json(await view()));

/**
 * Saves notification settings. A new address isn't used until the owner enters the code sent
 * to it (POST /api/owner/notify/verify): until then the previous address stays in place.
 */
export const POST = route(async (req) => {
  const refused = requireOwner(req);
  if (refused) return refused;
  const body = await readJson(req, notifySchema);
  if (!body.ok) return body.response;
  const current = await getNotifySettings();
  const wanted = body.data.email.trim();
  if (wanted && !(await isConfirmed(wanted, current.email))) {
    const key = `owner:${wanted.toLowerCase()}`;
    if (await isLimited(CODE_SEND_EMAIL_LIMIT, key)) {
      return fail(429, "too_many_codes", "Too many codes sent to that address. Try again in 15 minutes.");
    }
    try {
      await startConfirmation(wanted);
    } catch (e) {
      return fail(502, "send_failed", `Couldn't send the code. ${e instanceof Error ? e.message : ""}`.trim());
    }
    await recordHit(CODE_SEND_EMAIL_LIMIT, key);
    await saveNotifySettings({ ...body.data, email: current.email });
    return json({ ...(await view()), needsCode: true });
  }
  await saveNotifySettings(body.data);
  return json({ ...(await view()), needsCode: false });
});
