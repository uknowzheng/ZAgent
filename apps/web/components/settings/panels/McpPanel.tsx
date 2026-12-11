"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { McpServer } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import { isValidHttpUrl, parseHeadersJson } from "@/lib/settings-forms";
import { PanelLoading, Spinner } from "@/components/ui/Loading";

export function McpPanel() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在请求中的行 id（启停 / 删除）：对应按钮显示转圈并禁用。 */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  function setPending(id: string, on: boolean) {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  const [mcpName, setMcpName] = useState("");
  const [mcpEndpoint, setMcpEndpoint] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"http" | "sse">("http");
  const [mcpHeaders, setMcpHeaders] = useState("");

  const endpointValid = !mcpEndpoint.trim() || isValidHttpUrl(mcpEndpoint.trim());
  const headersValidation = useMemo(
    () => parseHeadersJson(mcpHeaders),
    [mcpHeaders],
  );
  const canAdd =
    Boolean(mcpName.trim()) &&
    Boolean(mcpEndpoint.trim()) &&
    endpointValid &&
    headersValidation.ok &&
    !submitting;

  const refresh = useCallback(async () => {
    try {
      const result = await api.mcp.list();
      setServers(result.items);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function createMcp() {
    if (!canAdd || !headersValidation.ok) return;
    setSubmitting(true);
    try {
      await api.mcp.create({
        name: mcpName.trim(),
        endpoint: mcpEndpoint.trim(),
        transport: mcpTransport,
        headers: headersValidation.headers,
      });
      setMcpName("");
      setMcpEndpoint("");
      setMcpHeaders("");
      setNotice("MCP Server 已添加");
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "添加失败";
      setNotice(
        message.includes("already exists")
          ? `同名 MCP Server「${mcpName.trim()}」已存在`
          : message,
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleServer(server: McpServer) {
    if (pendingIds.has(server.id)) return;
    setPending(server.id, true);
    try {
      await api.mcp.update(server.id, { enabled: !server.enabled });
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "更新失败");
    } finally {
      setPending(server.id, false);
    }
  }

  async function remove(server: McpServer) {
    if (pendingIds.has(server.id)) return;
    if (!window.confirm(`删除 MCP Server「${server.name}」？`)) return;
    setPending(server.id, true);
    try {
      await api.mcp.remove(server.id);
      setNotice(`MCP Server「${server.name}」已删除`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      setPending(server.id, false);
    }
  }

  if (loading) return <PanelLoading />;

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-xl border border-brand-100 bg-white px-4 py-2 text-sm text-slate-600">
          {notice}
        </div>
      )}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-medium text-slate-700">MCP Server</h2>
        <p className="mt-1 text-xs text-slate-400">
          HTTP / SSE 传输，请求头加密存储（保存后只显示「含请求头」，不回读明文）。
        </p>

        <ul className="mt-4 space-y-2">
          {servers.length === 0 && (
            <li className="text-xs text-slate-400">还没有 MCP Server —— 在下方表单添加</li>
          )}
          {servers.map((server) => (
            <li
              key={server.id}
              className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm text-slate-700">
                  {server.name}
                  {server.hasHeaders && (
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                      含请求头
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-slate-400">
                  {server.transport} · {server.endpoint} ·{" "}
                  {server.enabled ? "已启用" : "已停用"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs">
                <button
                  onClick={() => void toggleServer(server)}
                  disabled={pendingIds.has(server.id)}
                  className="inline-flex items-center gap-1 text-brand-600 hover:underline disabled:opacity-50"
                >
                  {pendingIds.has(server.id) && <Spinner className="h-3 w-3" />}
                  {server.enabled ? "停用" : "启用"}
                </button>
                <button
                  onClick={() => void remove(server)}
                  disabled={pendingIds.has(server.id)}
                  className="inline-flex items-center gap-1 text-red-500 hover:underline disabled:opacity-50"
                >
                  {pendingIds.has(server.id) && <Spinner className="h-3 w-3" />}
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-4 space-y-2 rounded-xl border border-dashed border-slate-200 p-3">
          <div className="flex flex-wrap gap-2">
            <input
              value={mcpName}
              onChange={(event) => setMcpName(event.target.value)}
              placeholder="名称"
              className="min-w-32 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
            <input
              value={mcpEndpoint}
              onChange={(event) => setMcpEndpoint(event.target.value)}
              placeholder="https://example.com/mcp"
              className="min-w-48 flex-[2] rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
            <select
              value={mcpTransport}
              onChange={(event) => setMcpTransport(event.target.value as "http" | "sse")}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            >
              <option value="http">http</option>
              <option value="sse">sse</option>
            </select>
          </div>
          {!endpointValid && (
            <p className="text-[11px] text-red-500">endpoint 需要是 http(s):// 开头的完整 URL</p>
          )}
          <textarea
            value={mcpHeaders}
            onChange={(event) => setMcpHeaders(event.target.value)}
            placeholder={'请求头 JSON（可选），如 {"Authorization": "Bearer sk-..."}'}
            rows={2}
            spellCheck={false}
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs"
          />
          {!headersValidation.ok && (
            <p className="text-[11px] text-red-500">{headersValidation.error}</p>
          )}
          <button
            onClick={() => void createMcp()}
            disabled={!canAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
          >
            {submitting && <Spinner />}
            {submitting ? "添加中…" : "添加 MCP Server"}
          </button>
        </div>
      </section>
    </div>
  );
}
