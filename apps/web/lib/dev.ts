import { ZAgentError } from "@zagent/shared/errors";
import { adminClient, ensureWorkspace, requireUser } from "./auth";

export async function requireDev(): Promise<{ userId: string; workspaceId: string }> {
  const { userId, email } = await requireUser();
  const admin = adminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .single();

  if (error) throw new ZAgentError("storage_error", error.message, 500);
  if (data.role !== "dev") throw new ZAgentError("forbidden", "dev role required", 403);

  const workspace = await ensureWorkspace(userId, email);
  return { userId, workspaceId: workspace.id };
}
