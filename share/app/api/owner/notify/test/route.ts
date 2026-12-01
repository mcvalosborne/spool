import { baseUrl, fail, json, route } from "@/lib/http";
import { sendTestEmail } from "@/lib/notify";
import { requireOwner } from "@/lib/owner-route";
import { getNotifySettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Sends a test email to the saved address. */
export const POST = route(async (req) => {
  const refused = requireOwner(req);
  if (refused) return refused;
  const { email } = await getNotifySettings();
  if (!email) return fail(400, "no_address", "Save an address first.");
  const base = (process.env.PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "") || baseUrl(req);
  try {
    await sendTestEmail(email, base);
  } catch (error) {
    return fail(502, "send_failed", error instanceof Error ? error.message : "The email could not be sent.");
  }
  return json({ sent: true, to: email });
});
