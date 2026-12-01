import { serverAutoTags } from "@/lib/ai";
import { json, requireBearer, route } from "@/lib/http";
import { listTags } from "@/lib/tags";

export const dynamic = "force-dynamic";

/** The tag list, for the Mac app's on-device suggestions. `serverTagging` means the site tags new videos itself. */
export const GET = route(async (req) => {
  const denied = await requireBearer(req);
  if (denied) return denied;
  const [tags, serverTagging] = await Promise.all([listTags(), serverAutoTags()]);
  return json({
    tags: tags.map((t) => ({ id: t.id, name: t.name, description: t.description })),
    serverTagging,
  });
});
