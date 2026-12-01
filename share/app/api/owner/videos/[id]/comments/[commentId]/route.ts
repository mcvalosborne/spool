import { route } from "@/lib/http";
import { removeComment } from "@/lib/owner-handlers";
import { requireOwner } from "@/lib/owner-route";

export const dynamic = "force-dynamic";

export const DELETE = route<{ id: string; commentId: string }>(
  async (req, { id, commentId }) => requireOwner(req) ?? removeComment(id, commentId),
);
