import { TIP_URL } from "@/lib/marketing";

/** spool.cam/tip forwards to the pay-what-you-want page. The Mac app and README link here. */
export function GET() {
  if (!TIP_URL) return new Response("Not found", { status: 404 });
  return Response.redirect(TIP_URL, 302);
}
