import { resolveViewer, type ViewerAccess } from "./access";
import { fail, notAvailable } from "./http";

type Granted = Extract<ViewerAccess, { state: "ok" }>;

/** Gate check for viewer API routes: the granted access, or the response to send instead. */
export async function requireViewer(req: Request, id: string): Promise<Granted | Response> {
  const access = await resolveViewer(id, req.headers.get("cookie"));
  if (access.state === "unavailable") return notAvailable();
  if (access.state === "gated") return fail(401, "locked", "Unlock this video first.");
  return access;
}
