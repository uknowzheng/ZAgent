"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { McpServer } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import { isValidHttpUrl, parseHeadersJson } from "@/lib/settings-forms";
import { cn } from "@/lib/utils";
import { PanelLoading, Spinner } from "@/components/ui/Loading";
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

/**
 * MCP 设置：左侧是 MCP Server 列表，右侧是新建 / 编辑配置（与 Agent 设置同一两栏布局）。
 * 请求头加密存储、保存后不回读明文：编辑时留空表示保持不变，填写新 JSON 表示替换。
 */
export function McpPanel() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在请求中的行 id（启停 / 删除）：对应按钮显示转圈并禁用。 */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  /** 左列表选中项；null 时默认落到第一个 MCP Server（没有时显示新建表单）。 */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 右侧是否处于「新建 MCP Server」表单。 */
  const [creating, setCreating] = useState(false);

  // 新建表单
  const [mcpName, setMcpName] = useState("");
  const [mcpEndpoint, setMcpEndpoint] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"http" | "sse">("http");
  const [mcpHeaders, setMcpHeaders] = useState("");

  // 编辑表单（请求头文本留空 = 保持已保存的不变）
  const [editName, setEditName] = useState("");
  const [editEndpoint, setEditEndpoint] = useState("");
  const [editTransport, setEditTransport] = useState<"http" | "sse">("http");
  const [editHeaders, setEditHeaders] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<McpServer | null>(null);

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

  const selectedServer = useMemo(
    () =>
      creating
        ? null
        : (servers.find((server) => server.id === selectedId) ?? servers[0] ?? null),
    [servers, selectedId, creating],
  );

  const endpointValid = !mcpEndpoint.trim() || isValidHttpUrl(mcpEndpoint.trim());
  const headersValidation = useMemo(() => parseHeadersJson(mcpHeaders), [mcpHeaders]);
  const canAdd =
    Boolean(mcpName.trim()) &&
    Boolean(mcpEndpoint.trim()) &&
    endpointValid &&
    headersValidation.ok &&
    !submitting;

  const editEndpointValid =
    !editEndpoint.trim() || isValidHttpUrl(editEndpoint.trim());
  const editHeadersValidation = useMemo(
    () => parseHeadersJson(editHeaders),
    [editHeaders],
  );
  const canSaveEdit =
    Boolean(selectedServer) &&
    Boolean(editName.trim()) &&
    Boolean(editEndpoint.trim()) &&
    editEndpointValid &&
    editHeadersValidation.ok &&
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

  /** 用 MCP Server 已存配置回填编辑表单（选中切换与「重置改动」共用）。请求头不回读，留空。 */
  function refillForm(server: McpServer) {
    setEditName(server.name);
    setEditEndpoint(server.endpoint);
    setEditTransport(server.transport);
    setEditHeaders("");
  }

  // 选中 MCP Server 变化（或列表刷新）时回填右侧编辑表单。
  useEffect(() => {
    if (!selectedServer) return;
    refillForm(selectedServer);
    // refillForm 每次渲染重建，仅依赖选中对象即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedServer, creating]);

  function selectServer(server: McpServer) {
    setCreating(false);
    setSelectedId(server.id);
    setNotice(null);
  }

  function startCreate() {
    setCreating(true);
    setSelectedId(null);
    setNotice(null);
    setMcpName("");
    setMcpEndpoint("");
    setMcpTransport("http");
    setMcpHeaders("");
  }

  function cancelCreate() {
    setCreating(false);
    setSelectedId(null);
  }

  async function createMcp() {
    if (!canAdd || !headersValidation.ok) return;
    setSubmitting(true);
    try {
      const created = await api.mcp.create({
        name: mcpName.trim(),
        endpoint: mcpEndpoint.trim(),
        transport: mcpTransport,
        headers: headersValidation.headers,
      });
      setCreating(false);
      setSelectedId(created.id);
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

  async function saveEdit() {
    if (!selectedServer || !canSaveEdit || !editHeadersValidation.ok) return;
    setSubmitting(true);
    try {
      await api.mcp.update(selectedServer.id, {
        name: editName.trim(),
        endpoint: editEndpoint.trim(),
        transport: editTransport,
        // 请求头留空（解析结果为 undefined）时不传该字段，保持已保存的请求头不变。
        ...(editHeadersValidation.headers
          ? { headers: editHeadersValidation.headers }
          : {}),
      });
      notify(`MCP Server「${editName.trim()}」已更新`, "success");
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败";
      notify(
        message.includes("already exists")
          ? `同名 MCP Server「${editName.trim()}」已存在`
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
      if (selectedId === server.id) setSelectedId(null);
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

  const showCreate = !selectedServer;

  return (
    <div className="space-y-4">
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="flex flex-col md:flex-row">
          {/* 左侧：MCP Server 列表 */}
          <div className="shrink-0 border-b border-slate-100 bg-brand-50/40 p-3 md:w-56 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-medium text-slate-700">MCP 列表</h2>
              <Button
                variant={showCreate ? "secondary" : "ghost"}
                size="xs"
                onClick={startCreate}
                className={showCreate ? "font-medium text-brand-700" : "text-brand-600"}
              >
                + 新建
              </Button>
            </div>
            <p className="mt-1 px-1 text-[11px] text-slate-400">
              点选后在右侧编辑配置；新建也在右侧完成
            </p>

            <ul className="mt-2 space-y-1">
              {servers.length === 0 && (
                <li className="px-1 py-2 text-[11px] text-slate-400">
                  还没有 MCP Server —— 点「+ 新建」添加
                </li>
              )}
              {servers.map((server) => {
                const active = selectedServer?.id === server.id;
                return (
                  <li key={server.id}>
                    <button
                      onClick={() => selectServer(server)}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "w-full rounded-lg px-2.5 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-ring/60",
                        active
                          ? "bg-white shadow-sm ring-1 ring-brand-200"
                          : "hover:bg-white/70",
                      )}
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate text-sm",
                            active ? "font-medium text-slate-800" : "text-slate-600",
                          )}
                        >
                          {server.name}
                        </span>
                        <Badge variant={server.enabled ? "success" : "secondary"}>
                          {server.enabled ? "已启用" : "已停用"}
                        </Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                        {server.transport} · {server.endpoint}
                        {server.hasHeaders ? " · 含请求头" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* 右侧：新建 / 编辑配置 */}
          <div className="min-w-0 flex-1 p-5">
            {selectedServer ? (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-medium text-slate-700">
                    {selectedServer.name}
                    <Badge variant={selectedServer.enabled ? "success" : "secondary"}>
                      {selectedServer.enabled ? "已启用" : "已停用"}
                    </Badge>
                    {selectedServer.hasHeaders && (
                      <Badge variant="secondary">含请求头</Badge>
                    )}
                  </h3>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {selectedServer.transport} · {selectedServer.endpoint} · 保存后下一条对话生效
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void toggleServer(selectedServer)}
                    disabled={pendingIds.has(selectedServer.id)}
                  >
                    {pendingIds.has(selectedServer.id) && <Spinner className="size-3" />}
                    {selectedServer.enabled ? "停用" : "启用"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setDeleteTarget(selectedServer)}
                    disabled={pendingIds.has(selectedServer.id)}
                  >
                    删除
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium text-slate-700">新建 MCP Server</h3>
                  <p className="mt-1 text-[11px] text-slate-400">
                    HTTP / SSE 传输，请求头加密存储（保存后只显示「含请求头」，不回读明文）。
                  </p>
                </div>
                {servers.length > 0 && (
                  <Button variant="ghost" size="xs" onClick={cancelCreate}>
                    取消
                  </Button>
                )}
              </div>
            )}

            {selectedServer ? (
              <FieldGroup className="mt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="名称" htmlFor="mcp-edit-name">
                    <Input
                      id="mcp-edit-name"
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      placeholder="名称"
                    />
                  </Field>
                  <Field label="传输方式" htmlFor="mcp-edit-transport">
                    <Select
                      value={editTransport}
                      onValueChange={(value) =>
                        setEditTransport(value as "http" | "sse")
                      }
                    >
                      <SelectTrigger id="mcp-edit-transport">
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
                  htmlFor="mcp-edit-endpoint"
                  error={
                    editEndpointValid
                      ? undefined
                      : "endpoint 需要是 http(s):// 开头的完整 URL"
                  }
                >
                  <Input
                    id="mcp-edit-endpoint"
                    value={editEndpoint}
                    onChange={(event) => setEditEndpoint(event.target.value)}
                    placeholder="https://example.com/mcp"
                  />
                </Field>
                <Field
                  label="请求头 JSON（可选）"
                  htmlFor="mcp-edit-headers"
                  error={
                    editHeadersValidation.ok ? undefined : editHeadersValidation.error
                  }
                  hint={
                    selectedServer.hasHeaders
                      ? "该服务器已保存请求头（不回读明文）：留空保持不变，填写新 JSON 则替换。"
                      : "请求头加密存储，保存后不回读明文；留空表示不发送请求头。"
                  }
                >
                  <Textarea
                    id="mcp-edit-headers"
                    value={editHeaders}
                    onChange={(event) => setEditHeaders(event.target.value)}
                    placeholder={
                      selectedServer.hasHeaders
                        ? "留空保持不变；填写新请求头 JSON 则替换，如 {\"Authorization\": \"Bearer sk-...\"}"
                        : '请求头 JSON（可选），如 {"Authorization": "Bearer sk-..."}'
                    }
                    rows={2}
                    spellCheck={false}
                    className="font-mono text-xs"
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => void saveEdit()} disabled={!canSaveEdit}>
                    {submitting && <Spinner className="size-3" />}
                    {submitting ? "保存中…" : "保存设置"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => refillForm(selectedServer)}
                  >
                    重置改动
                  </Button>
                </div>
              </FieldGroup>
            ) : (
              <FieldGroup className="mt-3">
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
                      onValueChange={(value) =>
                        setMcpTransport(value as "http" | "sse")
                      }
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
            )}
          </div>
        </div>
      </section>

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
