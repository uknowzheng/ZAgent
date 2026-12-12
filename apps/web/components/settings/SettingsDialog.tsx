"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { cn } from "@/lib/utils";
import { AccountPanel } from "./panels/AccountPanel";
import { WorkspacePanel } from "./panels/WorkspacePanel";
import { OAuthPanel } from "./panels/OAuthPanel";
import { SkillsPanel } from "./panels/SkillsPanel";
import { McpPanel } from "./panels/McpPanel";
import { ModelLoginPanel } from "./panels/ModelLoginPanel";
import { AgentsPanel } from "./panels/AgentsPanel";
import { DevPanel } from "./panels/DevPanel";
import { LoadingLine } from "@/components/ui/Loading";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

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
  const [confirmDisconnect, setConfirmDisconnect] = useState<"github" | "feishu" | null>(null);

  const lastRefreshAtRef = useRef(0);

  const refresh = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!silent) setLoading(true);
    lastRefreshAtRef.current = Date.now();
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
      // 静默刷新（OAuth 新窗口回来时）失败不覆盖已有的授权结果提示。
      if (!silent) setNotice(error instanceof Error ? error.message : "加载失败");
    } finally {
      if (!silent) setLoading(false);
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
      setNotice("授权成功，Agent 现在可以通过 Connector 工具使用该账号。");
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

  // OAuth 在新窗口授权：结果页 postMessage 通知本页 → 刷新连接状态并提示（原页面不跳转、不丢上下文）。
  useEffect(() => {
    if (!open) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | { type?: string; result?: string; message?: string }
        | null;
      if (!data || data.type !== "zagent:oauth-result") return;
      if (data.result === "ok") {
        setNotice("授权成功，Agent 现在可以通过 Connector 工具使用该账号。");
      } else if (data.result === "error") {
        setNotice(`授权失败：${data.message || "未知错误"}`);
      } else if (data.result === "state_mismatch") {
        setNotice("授权校验失败，请重试");
      }
      setSection("oauth");
      void refresh({ silent: true });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [open, refresh]);

  // 兜底：从授权新窗口切回本页（或它被关掉）时静默刷新一次连接状态（3 秒内不重复刷，避免闪烁）。
  useEffect(() => {
    if (!open) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefreshAtRef.current < 3000) return;
      void refresh({ silent: true });
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open, refresh]);

  async function disconnect(provider: "github" | "feishu") {
    if (disconnecting) return;
    setDisconnecting(provider);
    try {
      await api.oauth.disconnect(provider);
      setConnections((prev) => prev.filter((item) => item.provider !== provider));
      setNotice("已删除该第三方凭据");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDisconnecting(null);
      setConfirmDisconnect(null);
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
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="flex h-[min(640px,88vh)] w-[min(920px,94vw)] max-w-none flex-col gap-0 overflow-hidden p-0 md:flex-row">
        <DialogTitle className="sr-only">Agent 设置</DialogTitle>
        <DialogDescription className="sr-only">主 / 子 Agent 与账号、扩展配置</DialogDescription>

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
                      className={cn(
                        "flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm outline-none transition",
                        "focus-visible:ring-2 focus-visible:ring-ring/60",
                        isActive
                          ? "bg-white font-medium text-brand-700 shadow-sm ring-1 ring-brand-100"
                          : "text-slate-600 hover:bg-white/70",
                      )}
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
            <DialogClose asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-lg font-normal text-slate-400 hover:text-slate-600"
                title="关闭 (Esc)"
                aria-label="关闭设置"
              >
                ×
              </Button>
            </DialogClose>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-brand-50/30 px-6 py-5">
            {notice && (
              <Notice className="mb-4" onClose={() => setNotice(null)}>
                {notice}
              </Notice>
            )}
            {loading && effectiveSection !== "skills" && effectiveSection !== "mcp" && effectiveSection !== "agents" && effectiveSection !== "model-auth" ? (
              <LoadingLine />
            ) : (
              <>
                {effectiveSection === "account" && <AccountPanel me={me} />}
                {effectiveSection === "workspace" && <WorkspacePanel workspace={workspace} />}
                {effectiveSection === "oauth" && (
                  <OAuthPanel
                    connections={connections}
                    disconnecting={disconnecting}
                    onDisconnect={(p) => setConfirmDisconnect(p)}
                    onTokenSaved={() => void refresh({ silent: true })}
                  />
                )}
                {effectiveSection === "skills" && <SkillsPanel />}
                {effectiveSection === "mcp" && <McpPanel />}
                {effectiveSection === "model-auth" && <ModelLoginPanel />}
                {effectiveSection === "agents" && <AgentsPanel />}
                {effectiveSection === "dev" && <DevPanel onNavigate={onClose} />}
              </>
            )}
          </div>
        </div>
      </DialogContent>

      <ConfirmDialog
        open={confirmDisconnect !== null}
        title={`删除 ${confirmDisconnect === "feishu" ? "飞书" : "GitHub"} 的凭据？`}
        description="删除后 Agent 将无法使用该账号的 Connector 工具，需要时可重新粘贴 Token 或走 OAuth 连接。手动 Token 请同时在服务商后台撤销。"
        confirmText="删除凭据"
        destructive
        submitting={confirmDisconnect !== null && disconnecting === confirmDisconnect}
        onCancel={() => setConfirmDisconnect(null)}
        onConfirm={() => {
          if (confirmDisconnect) void disconnect(confirmDisconnect);
        }}
      />
    </Dialog>
  );
}
