import { z } from "zod";

/** What the Mac puts in the /connect link. Checked on the page and again on approval. */
export const connectRequestSchema = z.object({
  // base64url(sha256(verifier)): 43 characters
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  state: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  name: z.string().min(1).max(200),
});
export type ConnectRequest = z.infer<typeof connectRequestSchema>;

/** Only same-site paths, so the login page can't be used to bounce people elsewhere. */
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== "string") return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  return next;
}
