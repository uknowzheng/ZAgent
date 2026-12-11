import { z } from "zod";
import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, requireUser } from "@/lib/auth";
import { jsonOk, withErrorHandling } from "@/lib/http";

export const runtime = "nodejs";

const patchSchema = z.object({
  displayName: z.string().min(1).max(64).nullable().optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
});

export const GET = withErrorHandling(async () => {
  const { userId } = await requireUser();
  const admin = adminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id,email,display_name,avatar_url,role,created_at")
    .eq("id", userId)
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({
    id: data.id,
    email: data.email,
    displayName: data.display_name,
    avatarUrl: data.avatar_url,
    role: data.role,
    createdAt: data.created_at,
  });
});

export const PATCH = withErrorHandling(async (request: Request) => {
  const { userId } = await requireUser();
  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) throw new ZAgentError("invalid_input", body.error.message, 400);

  const update: Record<string, unknown> = {};
  if (body.data.displayName !== undefined) update.display_name = body.data.displayName;
  if (body.data.avatarUrl !== undefined) update.avatar_url = body.data.avatarUrl;

  if (Object.keys(update).length === 0) {
    throw new ZAgentError("invalid_input", "nothing to update", 400);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .from("profiles")
    .update(update)
    .eq("id", userId)
    .select("id,email,display_name,avatar_url,role,created_at")
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  return jsonOk({
    id: data.id,
    email: data.email,
    displayName: data.display_name,
    avatarUrl: data.avatar_url,
    role: data.role,
    createdAt: data.created_at,
  });
});
