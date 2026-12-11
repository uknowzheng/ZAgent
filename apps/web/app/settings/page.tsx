import { redirect } from "next/navigation";
import { isSettingsSectionId } from "@/lib/settings";

/**
 * 设置已改为聊天页内的弹窗：旧地址 /settings 仅做重定向，
 * 带上栏目深链（如 /settings?oauth=ok → /chat?settings=oauth&oauth=ok），
 * 由 ChatWorkspace 打开对应栏目并消费回跳参数。
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const target = new URLSearchParams();
  const requested = typeof params.settings === "string" ? params.settings : null;
  const section = isSettingsSectionId(requested)
    ? requested
    : params.oauth
      ? "oauth"
      : "agents";
  target.set("settings", section);
  for (const key of ["oauth", "provider", "message"]) {
    const value = params[key];
    if (typeof value === "string" && value) target.set(key, value);
  }
  redirect(`/chat?${target.toString()}`);
}
