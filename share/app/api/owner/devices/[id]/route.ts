import { removeDevice } from "@/lib/devices";
import { fail, json, route } from "@/lib/http";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

/** Disconnect a Mac. Its token stops working straight away. */
export const DELETE = route<{ id: string }>(async (req, { id }) => {
  const denied = requireOwner(req);
  if (denied) return denied;
  return (await removeDevice(id)) ? json({ ok: true }) : fail(404, "not_found");
});
