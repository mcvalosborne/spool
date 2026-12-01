import { crossOrigin, fail, isOwnerRequest, sameOrigin } from "./http";

/** Dashboard API guard: signed owner cookie plus a same-origin check. Returns the refusal, or null. */
export function requireOwner(req: Request): Response | null {
  if (!sameOrigin(req)) return crossOrigin();
  if (!isOwnerRequest(req)) return fail(401, "unauthorized", "Sign in first.");
  return null;
}
