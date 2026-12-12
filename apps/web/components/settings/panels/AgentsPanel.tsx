"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentConfig, McpServer, Skill } from "@zagent/shared/types";
import {
  AGENT_TOOL_GROUPS,
  AGENT_TOOLS,
  resolveAgentToolNames,
  toStoredToolNames,
} from "@zagent/shared/tools";
import { api } from "@/lib/client-api";
import {
  canSaveSelection,
  resolveSelectedIds,
  skillStepsSummary,
  toStoredIds,
} from "@/lib/settings-forms";
import { cn } from "@/lib/utils";
import { PanelLoading, Spinner } from "@/components/ui/Loading";
import { Badge } from "@/components/ui/badge";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { catalogModelOptions } from "@/lib/model-auth";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";

const MODEL_OPTIONS: ComboboxOption[] = [
  { value: "meta/muse-ember-1.1:free", description: "当前平台默认（免费额度）" },
  { value: "openrouter/free", description: "OpenRouter 免费自动路由" },
  { value: "openai/gpt-4.1-mini", description: "OpenAI GPT-4.1 Mini" },
];

function toolSummary(agent: AgentConfig): string {
  const resolved = resolveAgentToolNames(agent.toolNames);
  return resolved.length === AGENT_TOOLS.length
    ? "全部工具"
    : `${resolved.length}/${AGENT_TOOLS.length} 个工具`;
}

function refSummary(count: number, singular: string): string {
  return count === 0 ? `全部${singular}` : `${count} 个${singular}`;
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

/** 工具开关：按分组勾选；至少保留一个（全部勾选等价于空配置 = 不限制）。 */
function ToolPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  function toggle(name: string, checked: boolean) {
    const next = new Set(selectedSet);
    if (checked) next.add(name);
    else next.delete(name);
    onChange(AGENT_TOOLS.map((tool) => tool.name).filter((n) => next.has(n)));
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">
          启用工具（{selected.length}/{AGENT_TOOLS.length}）
        </p>
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => onChange(AGENT_TOOLS.map((tool) => tool.name))}
        >
          全选（不限制）
        </Button>
      </div>
      <div className="mt-3 space-y-3">
        {AGENT_TOOL_GROUPS.map((group) => (
          <div key={group}>
            <p className="text-[11px] font-medium text-slate-400">{group}</p>
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              {AGENT_TOOLS.filter((tool) => tool.group === group).map((tool) => {
                const checked = selectedSet.has(tool.name);
                const id = `agent-tool-${tool.name.replace(/\./g, "-")}`;
                return (
                  <label
                    key={tool.name}
                    htmlFor={id}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-100 px-2.5 py-2 transition hover:border-brand-200 hover:bg-brand-50/40"
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      onCheckedChange={(value) => toggle(tool.name, value === true)}
                      className="mt-0.5"
                      aria-label={tool.label}
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-slate-700">
                        {tool.label}
                        <span className="ml-1.5 font-mono text-[10px] font-normal text-slate-400">
                          {tool.name}
                        </span>
                      </span>
                      <span className="block text-[11px] text-slate-400">{tool.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {selected.length === 0 && (
        <p className="mt-2 text-[11px] text-red-500">至少保留一个工具；全部勾选则不限制工具。</p>
      )}
    </div>
  );
}

/** Skill / MCP 已加载名单勾选：停用项不可选（运行时不会加载）；全选已启用等价于存空名单（加载全部）。 */
function RefListPicker({
  title,
  items,
  selected,
  onChange,
  emptyText,
}: {
  title: string;
  items: Array<{ id: string; name: string; sub: string; enabled: boolean }>;
  selected: string[];
  onChange: (next: string[]) => void;
  emptyText: string;
}) {
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const enabledCount = items.filter((item) => item.enabled).length;

  function toggle(id: string, checked: boolean) {
    const next = new Set(selectedSet);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(items.map((item) => item.id).filter((id) => next.has(id)));
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">
          {title}（已选 {selected.length}/{enabledCount} 个已启用）
        </p>
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => onChange(items.filter((item) => item.enabled).map((item) => item.id))}
        >
          全选已启用（不限制）
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-400">{emptyText}</p>
      ) : (
        <div className="mt-2 space-y-1">
          {items.map((item) => {
            const id = `agent-ref-${item.id}`;
            return (
              <label
                key={item.id}
                htmlFor={id}
                className={cn(
                  "flex items-start gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5 transition",
                  item.enabled
                    ? "cursor-pointer hover:border-brand-200 hover:bg-brand-50/40"
                    : "opacity-55",
                )}
              >
                <Checkbox
                  id={id}
                  checked={selectedSet.has(item.id)}
                  disabled={!item.enabled}
                  onCheckedChange={(value) => toggle(item.id, value === true)}
                  className="mt-0.5"
                  aria-label={item.name}
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium text-slate-700">
                    {item.name}
                    {!item.enabled && (
                      <Badge variant="secondary" className="ml-2">
                        已停用
                      </Badge>
                    )}
                  </span>
                  <span className="block truncate text-[11px] text-slate-400">{item.sub}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
      {items.length > 0 && selected.length === 0 && (
        <p className="mt-2 text-[11px] text-red-500">
          至少选择一项；全选已启用表示加载全部，或关闭上方对应的工具开关整体禁用。
        </p>
      )}
    </div>
  );
}

function ModelInput({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
}) {
  return (
    <Combobox
      id={id}
      aria-label="模型"
      value={value}
      onChange={onChange}
      options={options}
      allowCustom
      emptyValueLabel="平台默认（留空）"
      emptyValueDescription="使用平台默认模型"
      placeholder="平台默认（留空）· 如 meta/muse-ember-1.1:free"
      searchPlaceholder="搜索已登录 Provider 的模型，如 anthropic::claude-sonnet-4-5"
    />
  );
}

/**
 * Agent 设置：左侧是 Agent 列表（主 Agent 置顶、不可删除），右侧是选中 Agent 的配置。
 * 新建子 Agent 也在右侧表单中进行；主 Agent 的人设 / 模型 / 工具 / Skill / MCP 保存后下一条对话生效。
 */
export function AgentsPanel() {
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  /** 模型下拉 = 平台推荐三项 + 「模型管理」里已登录 Provider 的全部模型（规范引用 provider::model）。 */
  const [modelOptions, setModelOptions] = useState<ComboboxOption[]>(MODEL_OPTIONS);

  useEffect(() => {
    void (async () => {
      try {
        const catalog = await api.modelAuth.catalog();
        const fromCatalog = catalogModelOptions(catalog);
        if (fromCatalog.length > 0) {
          setModelOptions((prev) => {
            const seen = new Set(prev.map((option) => option.value));
            return [...prev, ...fromCatalog.filter((option) => !seen.has(option.value))];
          });
        }
      } catch {
        // 目录加载失败时保留推荐三项，下拉仍可自定义输入
      }
    })();
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在删除的子 Agent id：对应行按钮显示转圈并禁用。 */
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AgentConfig | null>(null);

  /** 左列表选中项；null 时默认落到主 Agent。 */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 右侧是否处于「新建子 Agent」表单。 */
  const [creating, setCreating] = useState(false);

  // 编辑表单（主 / 子共用）
  const [editName, setEditName] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [editTools, setEditTools] = useState<string[]>([]);
  const [editSkillIds, setEditSkillIds] = useState<string[]>([]);
  const [editMcpIds, setEditMcpIds] = useState<string[]>([]);

  // 新建子 Agent 表单
  const [newName, setNewName] = useState("");
  const [newModel, setNewModel] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [newTools, setNewTools] = useState<string[]>(() =>
    AGENT_TOOLS.map((tool) => tool.name),
  );
  const [newSkillIds, setNewSkillIds] = useState<string[]>([]);
  const [newMcpIds, setNewMcpIds] = useState<string[]>([]);

  function notify(message: string, tone: "info" | "success" | "error" = "info") {
    setNotice(message);
    setNoticeTone(tone);
  }

  const mainAgent = useMemo(
    () => agents.find((agent) => agent.kind === "main") ?? null,
    [agents],
  );
  const selectedAgent = useMemo(
    () => (creating ? null : (agents.find((agent) => agent.id === selectedId) ?? mainAgent)),
    [agents, selectedId, creating, mainAgent],
  );

  // 勾选器条目：Skill 显示步骤摘要，MCP 显示传输方式 + endpoint
  const skillItems = useMemo(
    () =>
      skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        sub: skill.description ?? skillStepsSummary(skill.manifest),
        enabled: skill.enabled,
      })),
    [skills],
  );
  const mcpItems = useMemo(
    () =>
      mcpServers.map((server) => ({
        id: server.id,
        name: server.name,
        sub: `${server.transport} · ${server.endpoint}`,
        enabled: server.enabled,
      })),
    [mcpServers],
  );

  const refresh = useCallback(async () => {
    try {
      const [agentsResult, skillsResult, mcpResult] = await Promise.allSettled([
        api.agents.list(),
        api.skills.list(),
        api.mcp.list(),
      ]);
      if (agentsResult.status === "fulfilled") {
        // 主 Agent 置顶，其余按创建时间
        const sorted = [...agentsResult.value.items].sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === "main" ? -1 : 1;
          return a.createdAt.localeCompare(b.createdAt);
        });
        setAgents(sorted);
      }
      // Skill / MCP 加载失败只让勾选器为空，不拖垮整个面板（保存时会走 canSaveSelection 守卫）
      if (skillsResult.status === "fulfilled") {
        setSkills(skillsResult.value.items);
        // 新建表单默认加载全部已启用项
        setNewSkillIds(
          skillsResult.value.items.filter((s) => s.enabled).map((s) => s.id),
        );
      }
      if (mcpResult.status === "fulfilled") {
        setMcpServers(mcpResult.value.items);
        setNewMcpIds(
          mcpResult.value.items.filter((s) => s.enabled).map((s) => s.id),
        );
      }
      if (agentsResult.status === "rejected") {
        const error = agentsResult.reason;
        notify(error instanceof Error ? error.message : "加载失败", "error");
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "加载失败", "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 用 Agent 已存配置回填编辑表单（选中切换与「重置改动」共用）。 */
  function refillEditForm(agent: AgentConfig) {
    setEditName(agent.name);
    setEditModel(agent.model ?? "");
    setEditPrompt(agent.systemPrompt ?? "");
    setEditTools(resolveAgentToolNames(agent.toolNames));
    // 已存名单为空 = 加载全部已启用项（与运行时语义一致）
    setEditSkillIds(resolveSelectedIds(agent.skillIds, skills));
    setEditMcpIds(resolveSelectedIds(agent.mcpIds, mcpServers));
  }

  // 选中 Agent 变化（或列表刷新）时回填右侧表单。
  useEffect(() => {
    if (creating || !selectedAgent) return;
    refillEditForm(selectedAgent);
    // refillEditForm 每次渲染重建，仅依赖选中对象与名单数据即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAgent, creating, skills, mcpServers]);

  function selectAgent(agent: AgentConfig) {
    setCreating(false);
    setSelectedId(agent.id);
    setNotice(null);
  }

  function startCreate() {
    setCreating(true);
    setSelectedId(null);
    setNotice(null);
    setNewName("");
    setNewModel("");
    setNewPrompt("");
    setNewTools(AGENT_TOOLS.map((tool) => tool.name));
    setNewSkillIds(skills.filter((skill) => skill.enabled).map((skill) => skill.id));
    setNewMcpIds(mcpServers.filter((server) => server.enabled).map((server) => server.id));
  }

  function cancelCreate() {
    setCreating(false);
    setSelectedId(null);
  }

  const canSaveNewRefs =
    canSaveSelection(newSkillIds, skills.length) &&
    canSaveSelection(newMcpIds, mcpServers.length);
  const canSaveEditRefs =
    canSaveSelection(editSkillIds, skills.length) &&
    canSaveSelection(editMcpIds, mcpServers.length);

  // 编辑表单是否改动未保存（与已存配置比较）；驱动「有未保存的改动」提示。
  const isEditDirty =
    selectedAgent !== null &&
    (editName !== selectedAgent.name ||
      editModel !== (selectedAgent.model ?? "") ||
      editPrompt !== (selectedAgent.systemPrompt ?? "") ||
      !sameStringSet(editTools, resolveAgentToolNames(selectedAgent.toolNames)) ||
      !sameStringSet(editSkillIds, resolveSelectedIds(selectedAgent.skillIds, skills)) ||
      !sameStringSet(editMcpIds, resolveSelectedIds(selectedAgent.mcpIds, mcpServers)));

  async function createAgent() {
    if (!newName.trim() || newTools.length === 0 || !canSaveNewRefs || submitting) return;
    setSubmitting(true);
    try {
      const created = await api.agents.create({
        name: newName.trim(),
        model: newModel.trim() || null,
        systemPrompt: newPrompt.trim() || null,
        toolNames: toStoredToolNames(newTools),
        skillIds: toStoredIds(newSkillIds, skills),
        mcpIds: toStoredIds(newMcpIds, mcpServers),
      });
      setCreating(false);
      setSelectedId(created.id);
      notify(`子 Agent「${created.name}」已创建`, "success");
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "创建失败", "error");
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEdit() {
    if (
      !selectedAgent ||
      !editName.trim() ||
      editTools.length === 0 ||
      !canSaveEditRefs ||
      submitting
    )
      return;
    setSubmitting(true);
    try {
      const kindLabel = selectedAgent.kind === "main" ? "主 Agent" : "子 Agent";
      await api.agents.update(selectedAgent.id, {
        name: editName.trim(),
        model: editModel.trim() || null,
        systemPrompt: editPrompt.trim() || null,
        toolNames: toStoredToolNames(editTools),
        skillIds: toStoredIds(editSkillIds, skills),
        mcpIds: toStoredIds(editMcpIds, mcpServers),
      });
      notify(
        selectedAgent.kind === "main"
          ? `「${editName.trim()}」已保存，下一条对话起生效`
          : `${kindLabel}「${editName.trim()}」已更新`,
        "success",
      );
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "保存失败", "error");
    } finally {
      setSubmitting(false);
    }
  }

  async function remove(agent: AgentConfig) {
    if (agent.kind === "main" || pendingDeleteId === agent.id) return;
    setPendingDeleteId(agent.id);
    try {
      await api.agents.remove(agent.id);
      if (selectedId === agent.id) setSelectedId(null);
      notify(`子 Agent「${agent.name}」已删除`, "success");
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除失败", "error");
    } finally {
      setPendingDeleteId(null);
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

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="flex flex-col md:flex-row">
          {/* 左侧：Agent 列表 */}
          <div className="shrink-0 border-b border-slate-100 bg-brand-50/40 p-3 md:w-56 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-medium text-slate-700">Agent 列表</h2>
              <Button
                variant={creating ? "secondary" : "ghost"}
                size="xs"
                onClick={startCreate}
                className={creating ? "font-medium text-brand-700" : "text-brand-600"}
              >
                + 新建
              </Button>
            </div>
            <p className="mt-1 px-1 text-[11px] text-slate-400">
              主 Agent 固定置顶；点选后在右侧编辑配置
            </p>

            <ul className="mt-2 space-y-1">
              {agents.map((agent) => {
                const isMain = agent.kind === "main";
                const active = !creating && selectedAgent?.id === agent.id;
                return (
                  <li key={agent.id}>
                    <button
                      onClick={() => selectAgent(agent)}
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
                          {agent.name}
                        </span>
                        <Badge variant={isMain ? "default" : "secondary"}>
                          {isMain ? "主" : "子"}
                        </Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                        {agent.model ?? "默认模型"} · {toolSummary(agent)}
                      </span>
                    </button>
                  </li>
                );
              })}
              {agents.length === 0 && (
                <li className="px-1 py-2 text-[11px] text-slate-400">
                  还没有 Agent 配置，刷新后应出现默认主 Agent
                </li>
              )}
            </ul>
          </div>

          {/* 右侧：选中 Agent 的配置 */}
          <div className="min-w-0 flex-1 p-5">
            {creating ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-slate-700">新建子 Agent</h3>
                  <Button variant="ghost" size="xs" onClick={cancelCreate}>
                    取消
                  </Button>
                </div>
                <Field label="名称" htmlFor="agent-new-name">
                  <Input
                    id="agent-new-name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                    placeholder="子 Agent 名称"
                    maxLength={64}
                  />
                </Field>
                <Field
                  label="模型"
                  htmlFor="agent-new-model"
                  hint="列表来自「模型管理」里已登录的 Provider（规范写法 provider::模型）；在下拉中选中只是改表单，点下方「新增子 Agent」保存后才会生效"
                >
                  <ModelInput
                    id="agent-new-model"
                    value={newModel}
                    onChange={setNewModel}
                    options={modelOptions}
                  />
                </Field>
                <Field label="人设（系统提示词）" htmlFor="agent-new-prompt">
                  <Textarea
                    id="agent-new-prompt"
                    value={newPrompt}
                    onChange={(event) => setNewPrompt(event.target.value)}
                    placeholder="人设（系统提示词）"
                    rows={3}
                  />
                </Field>
                <ToolPicker selected={newTools} onChange={setNewTools} />
                <RefListPicker
                  title="已加载 Skill"
                  items={skillItems}
                  selected={newSkillIds}
                  onChange={setNewSkillIds}
                  emptyText="还没有配置 Skill，去「Skills」面板新建；新建后回到这里勾选加载。"
                />
                <RefListPicker
                  title="已加载 MCP"
                  items={mcpItems}
                  selected={newMcpIds}
                  onChange={setNewMcpIds}
                  emptyText="还没有配置 MCP Server，去「MCP」面板新建；新建后回到这里勾选加载。"
                />
                <Button
                  size="sm"
                  onClick={() => void createAgent()}
                  disabled={
                    !newName.trim() || newTools.length === 0 || !canSaveNewRefs || submitting
                  }
                >
                  {submitting && <Spinner className="size-3" />}
                  {submitting ? "创建中…" : "新增子 Agent"}
                </Button>
              </div>
            ) : selectedAgent ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-medium text-slate-700">
                      {selectedAgent.name}
                      <Badge variant={selectedAgent.kind === "main" ? "default" : "secondary"}>
                        {selectedAgent.kind === "main" ? "主 Agent" : "子 Agent"}
                      </Badge>
                    </h3>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {selectedAgent.kind === "main"
                        ? "对话默认使用这个 Agent；人设 / 模型 / 工具 / Skill / MCP 保存后下一条对话生效"
                        : "由主 Agent 通过 subagent 工具调用，可传 agentName 指定使用"}
                    </p>
                  </div>
                  {selectedAgent.kind !== "main" && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setDeleteTarget(selectedAgent)}
                      disabled={pendingDeleteId === selectedAgent.id}
                    >
                      {pendingDeleteId === selectedAgent.id && <Spinner className="size-3" />}
                      {pendingDeleteId === selectedAgent.id ? "删除中…" : "删除"}
                    </Button>
                  )}
                </div>

                <Field label="名称" htmlFor="agent-edit-name">
                  <Input
                    id="agent-edit-name"
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    placeholder="名称"
                    maxLength={64}
                  />
                </Field>
                <Field
                  label="模型"
                  htmlFor="agent-edit-model"
                  hint="列表来自「模型管理」里已登录的 Provider（规范写法 provider::模型）；在下拉中选中只是改表单，需点下方「保存设置」落库，下一条对话才生效"
                >
                  <ModelInput
                    id="agent-edit-model"
                    value={editModel}
                    onChange={setEditModel}
                    options={modelOptions}
                  />
                </Field>
                <Field label="人设（系统提示词）" htmlFor="agent-edit-prompt">
                  <Textarea
                    id="agent-edit-prompt"
                    value={editPrompt}
                    onChange={(event) => setEditPrompt(event.target.value)}
                    placeholder="例如：你是一名严谨的工程师，回答先给结论…"
                    rows={4}
                  />
                </Field>
                <ToolPicker selected={editTools} onChange={setEditTools} />
                <RefListPicker
                  title="已加载 Skill"
                  items={skillItems}
                  selected={editSkillIds}
                  onChange={setEditSkillIds}
                  emptyText="还没有配置 Skill，去「Skills」面板新建；新建后回到这里勾选加载。"
                />
                <RefListPicker
                  title="已加载 MCP"
                  items={mcpItems}
                  selected={editMcpIds}
                  onChange={setEditMcpIds}
                  emptyText="还没有配置 MCP Server，去「MCP」面板新建；新建后回到这里勾选加载。"
                />
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    onClick={() => void saveEdit()}
                    disabled={
                      !editName.trim() ||
                      editTools.length === 0 ||
                      !canSaveEditRefs ||
                      submitting
                    }
                  >
                    {submitting && <Spinner className="size-3" />}
                    {submitting ? "保存中…" : "保存设置"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => refillEditForm(selectedAgent)}>
                    重置改动
                  </Button>
                  {isEditDirty && (
                    <span className="text-[11px] font-medium text-amber-600">
                      ● 有未保存的改动
                    </span>
                  )}
                  <span className="text-[11px] text-slate-400">
                    {toolSummary(selectedAgent)} · {refSummary(selectedAgent.skillIds.length, "Skill")} ·{" "}
                    {refSummary(selectedAgent.mcpIds.length, "MCP")}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-400">选择左侧 Agent 查看并编辑配置</p>
            )}
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除子 Agent「${deleteTarget?.name ?? ""}」？`}
        description="删除后无法恢复，主 Agent 将不能再通过 subagent 工具调用它。"
        confirmText="删除"
        destructive
        submitting={deleteTarget ? pendingDeleteId === deleteTarget.id : false}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void remove(deleteTarget);
        }}
      />
    </div>
  );
}
