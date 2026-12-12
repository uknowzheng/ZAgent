"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { McpServer } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import { isValidHttpUrl, parseHeadersJson } from "@/lib/settings-forms";
import { PanelLoading, Spinner } from "@/components/ui/Loading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGroup } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function McpPanel() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在请求中的行 id（启停 / 删除）：对应按钮显示转圈并禁用。 */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  function notify(message: string, tone: "info" | "success" | "error" = "info") {
    setNotice(message);
    setNoticeTone(tone);
  }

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
  const [deleteTarget, setDeleteTarget] = useState<McpServer | null>(null);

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
      notify(error instanceof Error ? error.message : "加载失败", "error");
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
      notify("MCP Server 已添加", "success");
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "添加失败";
      notify(
        message.includes("already exists")
          ? `同名 MCP Server「${mcpName.trim()}」已存在`
          : message,
        "error",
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
      notify(error instanceof Error ? error.message : "更新失败", "error");
    } finally {
      setPending(server.id, false);
    }
  }

  async function remove(server: McpServer) {
    if (pendingIds.has(server.id)) return;
    setPending(server.id, true);
    try {
      await api.mcp.remove(server.id);
      notify(`MCP Server「${server.name}」已删除`, "success");
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除失败", "error");
    } finally {
      setPending(server.id, false);
      setDeleteTarget(null);
    }
  }

  if (loading) return <PanelLoading />;

  return (
    <div className="space-y-4">
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}
      <Card>
        <CardHeader>
          <CardTitle>MCP Server</CardTitle>
          <CardDescription>
            HTTP / SSE 传输，请求头加密存储（保存后只显示「含请求头」，不回读明文）。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-2">
            {servers.length === 0 && (
              <li className="rounded-xl border border-dashed border-slate-200 px-4 py-3 text-xs text-slate-400">
                还没有 MCP Server —— 在下方表单添加
              </li>
            )}
            {servers.map((server) => (
              <li
                key={server.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-slate-100 px-3.5 py-2.5 transition hover:border-brand-100"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 truncate text-sm text-slate-700">
                    {server.name}
                    {server.hasHeaders && (
                      <Badge variant="secondary">含请求头</Badge>
                    )}
                  </p>
                  <p className="truncate text-xs text-slate-400">
                    {server.transport} · {server.endpoint}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge variant={server.enabled ? "success" : "secondary"}>
                    {server.enabled ? "已启用" : "已停用"}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => void toggleServer(server)}
                    disabled={pendingIds.has(server.id)}
                  >
                    {pendingIds.has(server.id) && <Spinner className="size-3" />}
                    {server.enabled ? "停用" : "启用"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    onClick={() => setDeleteTarget(server)}
                    disabled={pendingIds.has(server.id)}
                  >
                    删除
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          <FieldGroup>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="名称" htmlFor="mcp-name">
                <Input
                  id="mcp-name"
                  value={mcpName}
                  onChange={(event) => setMcpName(event.target.value)}
                  placeholder="名称"
                />
              </Field>
              <Field label="传输方式" htmlFor="mcp-transport">
                <Select
                  value={mcpTransport}
                  onValueChange={(value) => setMcpTransport(value as "http" | "sse")}
                >
                  <SelectTrigger id="mcp-transport">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="http">HTTP</SelectItem>
                    <SelectItem value="sse">SSE</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field
              label="Endpoint"
              htmlFor="mcp-endpoint"
              error={
                endpointValid ? undefined : "endpoint 需要是 http(s):// 开头的完整 URL"
              }
            >
              <Input
                id="mcp-endpoint"
                value={mcpEndpoint}
                onChange={(event) => setMcpEndpoint(event.target.value)}
                placeholder="https://example.com/mcp"
              />
            </Field>
            <Field
              label="请求头 JSON（可选）"
              htmlFor="mcp-headers"
              error={headersValidation.ok ? undefined : headersValidation.error}
            >
              <Textarea
                id="mcp-headers"
                value={mcpHeaders}
                onChange={(event) => setMcpHeaders(event.target.value)}
                placeholder={'请求头 JSON（可选），如 {"Authorization": "Bearer sk-..."}'}
                rows={2}
                spellCheck={false}
                className="font-mono text-xs"
              />
            </Field>
            <Button size="sm" onClick={() => void createMcp()} disabled={!canAdd}>
              {submitting && <Spinner className="size-3" />}
              {submitting ? "添加中…" : "添加 MCP Server"}
            </Button>
          </FieldGroup>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除 MCP Server「${deleteTarget?.name ?? ""}」？`}
        description="删除后无法恢复，已绑定该 MCP 的 Agent 下次对话将不再加载它。"
        confirmText="删除"
        destructive
        submitting={deleteTarget ? pendingIds.has(deleteTarget.id) : false}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void remove(deleteTarget);
        }}
      />
    </div>
  );
}
