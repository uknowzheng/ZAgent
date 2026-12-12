import { redirect } from "next/navigation";
import { isSettingsSectionId } from "@/lib/settings";

/**
 * 设置已改为聊天页内的弹窗：旧地址 /settings 仅做重定向，
 * 带上栏目深链（如 /settings?settings=skills → /chat?settings=skills），
 * 由 ChatWorkspace 打开对应栏目并消费参数。
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requested = typeof params.settings === "string" ? params.settings : null;
  const section = isSettingsSectionId(requested) ? requested : "agents";
  redirect(`/chat?settings=${section}`);
}
