"use client";

import { useCallback, useEffect, useState } from "react";
import type { Workspace } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import {
  SETTINGS_GROUPS,
  settingsSection,
  visibleSections,
  type OAuthConnection,
  type SettingsProfile,
  type SettingsSectionId,
} from "@/lib/settings";
import { AccountPanel } from "./panels/AccountPanel";
import { WorkspacePanel } from "./panels/WorkspacePanel";
import { OAuthPanel } from "./panels/OAuthPanel";
import { SkillsPanel } from "./panels/SkillsPanel";
import { McpPanel } from "./panels/McpPanel";
import { AgentsPanel } from "./panels/AgentsPanel";
import { DevPanel } from "./panels/DevPanel";
import { LoadingLine } from "@/components/ui/Loading";

interface SettingsDialogProps {
  open: boolean;
  /** 打开时定位到的栏目（由入口决定，如侧栏时钟点存储区打开“工作区”）。 */
  initialSection: SettingsSectionId;
  onClose: () => void;
}

/**
 * 设置弹窗：左侧栏目菜单 + 右侧对应功能页面。
 * 每个栏目是独立面板组件，进入时才加载各自数据（Skills / MCP / 子 Agent 等）。
 */
export function SettingsDialog({ open, initialSection, onClose }: SettingsDialogProps) {
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [me, setMe] = useState<SettingsProfile | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [connections, setConnections] = useState<OAuthConnection[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在撤销中的 OAuth provider（按钮转圈防重复点击）。 */
  const [disconnecting, setDisconnecting] = useState<"github" | "feishu" | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [profile, ws, oauth] = await Promise.all([
        api.me(),
        api.workspace(),
        api.oauth.list(),
      ]);
      setMe(profile);
      setWorkspace(ws);
      setConnections(oauth.items);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  // 打开时：定位栏目、刷新账号数据，并消费 OAuth 回跳参数（oauth=ok/error…）。
  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    setNotice(null);
    void refresh();

    const params = new URLSearchParams(window.location.search);
    const result = params.get("oauth");
    if (result === "ok") {
      setNotice("授权成功");
      setSection("oauth");
    } else if (result === "error") {
      setNotice(`授权失败：${params.get("message") ?? "未知错误"}`);
      setSection("oauth");
    } else if (result === "state_mismatch") {
      setNotice("授权校验失败，请重试");
      setSection("oauth");
    }
    if (params.has("oauth") || params.has("settings")) {
      params.delete("oauth");
      params.delete("settings");
      params.delete("provider");
      params.delete("message");
      const query = params.toString();
      window.history.replaceState(null, "", query ? `${window.location.pathname}?${query}` : window.location.pathname);
    }
  }, [open, initialSection, refresh]);

  // Esc 关闭 + 锁住背景滚动。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  async function disconnect(provider: "github" | "feishu") {
    if (disconnecting) return;
    if (!window.confirm("确定撤销该授权？")) return;
    setDisconnecting(provider);
    try {
      await api.oauth.disconnect(provider);
      setConnections((prev) => prev.filter((item) => item.provider !== provider));
      setNotice("已撤销授权");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "撤销失败");
    } finally {
      setDisconnecting(null);
    }
  }

  if (!open) return null;

  const isDev = me?.role === "dev";
  const menu = visibleSections(isDev);
  const active = settingsSection(section);
  // dev 栏目对普通用户不可见：定位到 dev 时回退到账号页。
  const effectiveSection: SettingsSectionId =
    section === "dev" && !isDev ? "account" : section;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Agent 设置"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-[min(640px,88vh)] w-[min(920px,94vw)] flex-col overflow-hidden rounded-2xl bg-white shadow-xl md:flex-row">
        {/* 左侧栏目菜单 */}
        <nav
          aria-label="设置栏目"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-100 bg-brand-50/50 p-3 md:w-52 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r"
        >
          <div className="hidden px-2 pb-2 md:block">
            <p className="text-sm font-semibold text-ink-900">Agent 设置</p>
            <p className="text-[11px] text-slate-400">主 / 子 Agent 与账号、扩展配置</p>
          </div>
          {SETTINGS_GROUPS.map((group) => {
            const items = menu.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="flex gap-1 md:flex-col">
                <p className="hidden px-2 pb-1 pt-2 text-[11px] font-medium text-slate-400 md:block">
                  {group}
                </p>
                {items.map((item) => {
                  const isActive = item.id === effectiveSection;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setSection(item.id)}
                      aria-current={isActive ? "page" : undefined}
                      className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm ${
                        isActive
                          ? "bg-brand-100 font-medium text-brand-700"
                          : "text-slate-600 hover:bg-white"
                      }`}
                    >
                      <span className="text-xs">{item.icon}</span>
                      {item.label}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* 右侧内容页 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-ink-900">{settingsSection(effectiveSection).label}</h2>
              <p className="text-xs text-slate-500">{active.description}</p>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 hover:bg-slate-50 hover:text-slate-600"
              title="关闭 (Esc)"
              aria-label="关闭设置"
            >
              ×
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-brand-50/30 px-6 py-5">
            {notice && (
              <div className="mb-4 rounded-xl border border-brand-100 bg-white px-4 py-2 text-sm text-slate-600">
                {notice}
                <button className="ml-2 underline" onClick={() => setNotice(null)}>
                  关闭
                </button>
              </div>
            )}
            {loading && effectiveSection !== "skills" && effectiveSection !== "mcp" && effectiveSection !== "agents" ? (
              <LoadingLine />
            ) : (
              <>
                {effectiveSection === "account" && <AccountPanel me={me} />}
                {effectiveSection === "workspace" && <WorkspacePanel workspace={workspace} />}
                {effectiveSection === "oauth" && (
                  <OAuthPanel
                    connections={connections}
                    disconnecting={disconnecting}
                    onDisconnect={(p) => void disconnect(p)}
                  />
                )}
                {effectiveSection === "skills" && <SkillsPanel />}
                {effectiveSection === "mcp" && <McpPanel />}
                {effectiveSection === "agents" && <AgentsPanel />}
                {effectiveSection === "dev" && <DevPanel onNavigate={onClose} />}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
