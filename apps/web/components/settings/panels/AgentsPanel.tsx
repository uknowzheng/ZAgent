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
import { PanelLoading, Spinner } from "@/components/ui/Loading";

const MODEL_SUGGESTIONS = [
  "meta/muse-ember-1.1:free",
  "openrouter/free",
  "openai/gpt-4.1-mini",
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
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">
          启用工具（{selected.length}/{AGENT_TOOLS.length}）
        </p>
        <div className="flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => onChange(AGENT_TOOLS.map((tool) => tool.name))}
            className="text-brand-600 hover:underline"
          >
            全选（不限制）
          </button>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {AGENT_TOOL_GROUPS.map((group) => (
          <div key={group}>
            <p className="text-[11px] font-medium text-slate-400">{group}</p>
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              {AGENT_TOOLS.filter((tool) => tool.group === group).map((tool) => {
                const checked = selectedSet.has(tool.name);
                return (
                  <label
                    key={tool.name}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-100 px-2.5 py-2 hover:border-brand-100"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => toggle(tool.name, event.target.checked)}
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
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-600">
          {title}（已选 {selected.length}/{enabledCount} 个已启用）
        </p>
        <button
          type="button"
          onClick={() => onChange(items.filter((item) => item.enabled).map((item) => item.id))}
          className="text-xs text-brand-600 hover:underline"
        >
          全选已启用（不限制）
        </button>
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-400">{emptyText}</p>
      ) : (
        <div className="mt-2 space-y-1">
          {items.map((item) => (
            <label
              key={item.id}
              className={`flex items-start gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5 ${
                item.enabled ? "cursor-pointer hover:border-brand-100" : "opacity-55"
              }`}
            >
              <input
                type="checkbox"
                checked={selectedSet.has(item.id)}
                disabled={!item.enabled}
                onChange={(event) => toggle(item.id, event.target.checked)}
                className="mt-0.5"
                aria-label={item.name}
              />
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-slate-700">
                  {item.name}
                  {!item.enabled && (
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                      已停用
                    </span>
                  )}
                </span>
                <span className="block truncate text-[11px] text-slate-400">{item.sub}</span>
              </span>
            </label>
          ))}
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
  value,
  onChange,
  listKey,
}: {
  value: string;
  onChange: (value: string) => void;
  listKey: string;
}) {
  const datalistId = `agent-model-options-${listKey}`;
  return (
    <>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="模型（可选，留空用平台默认；如 meta/muse-ember-1.1:free）"
        list={datalistId}
        className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
      />
      <datalist id={datalistId}>
        {MODEL_SUGGESTIONS.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
    </>
  );
}

export function AgentsPanel() {
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在删除的子 Agent id：对应行按钮显示转圈并禁用。 */
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // 新建子 Agent 表单
  const [newName, setNewName] = useState("");
  const [newModel, setNewModel] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [newTools, setNewTools] = useState<string[]>(() =>
    AGENT_TOOLS.map((tool) => tool.name),
  );
  const [newSkillIds, setNewSkillIds] = useState<string[]>([]);
  const [newMcpIds, setNewMcpIds] = useState<string[]>([]);

  // 编辑表单（主 / 子共用)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [editTools, setEditTools] = useState<string[]>([]);
  const [editSkillIds, setEditSkillIds] = useState<string[]>([]);
  const [editMcpIds, setEditMcpIds] = useState<string[]>([]);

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

  const editingAgent = useMemo(
    () => agents.find((agent) => agent.id === editingId) ?? null,
    [agents, editingId],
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
        setNotice(error instanceof Error ? error.message : "加载失败");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function startEdit(agent: AgentConfig) {
    setEditingId(agent.id);
    setEditName(agent.name);
    setEditModel(agent.model ?? "");
    setEditPrompt(agent.systemPrompt ?? "");
    setEditTools(resolveAgentToolNames(agent.toolNames));
    // 已存名单为空 = 加载全部已启用项（与运行时语义一致）
    setEditSkillIds(resolveSelectedIds(agent.skillIds, skills));
    setEditMcpIds(resolveSelectedIds(agent.mcpIds, mcpServers));
    setNotice(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditName("");
    setEditModel("");
    setEditPrompt("");
    setEditTools([]);
    setEditSkillIds([]);
    setEditMcpIds([]);
  }

  const canSaveNewRefs =
    canSaveSelection(newSkillIds, skills.length) &&
    canSaveSelection(newMcpIds, mcpServers.length);
  const canSaveEditRefs =
    canSaveSelection(editSkillIds, skills.length) &&
    canSaveSelection(editMcpIds, mcpServers.length);

  async function createAgent() {
    if (!newName.trim() || newTools.length === 0 || !canSaveNewRefs || submitting) return;
    setSubmitting(true);
    try {
      await api.agents.create({
        name: newName.trim(),
        model: newModel.trim() || null,
        systemPrompt: newPrompt.trim() || null,
        toolNames: toStoredToolNames(newTools),
        skillIds: toStoredIds(newSkillIds, skills),
        mcpIds: toStoredIds(newMcpIds, mcpServers),
      });
      setNewName("");
      setNewModel("");
      setNewPrompt("");
      setNewTools(AGENT_TOOLS.map((tool) => tool.name));
      // refresh() 会把新建表单重置为全部已启用项
      setNotice("子 Agent 已创建");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "创建失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEdit() {
    if (
      !editingAgent ||
      !editName.trim() ||
      editTools.length === 0 ||
      !canSaveEditRefs ||
      submitting
    )
      return;
    setSubmitting(true);
    try {
      const kindLabel = editingAgent.kind === "main" ? "主 Agent" : "子 Agent";
      await api.agents.update(editingAgent.id, {
        name: editName.trim(),
        model: editModel.trim() || null,
        systemPrompt: editPrompt.trim() || null,
        toolNames: toStoredToolNames(editTools),
        skillIds: toStoredIds(editSkillIds, skills),
        mcpIds: toStoredIds(editMcpIds, mcpServers),
      });
      setNotice(
        editingAgent.kind === "main"
          ? `「${editName.trim()}」已保存，下一条对话起生效`
          : `${kindLabel}「${editName.trim()}」已更新`,
      );
      cancelEdit();
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function remove(agent: AgentConfig) {
    if (agent.kind === "main" || pendingDeleteId === agent.id) return;
    if (!window.confirm(`删除子 Agent「${agent.name}」？`)) return;
    setPendingDeleteId(agent.id);
    try {
      await api.agents.remove(agent.id);
      if (editingId === agent.id) cancelEdit();
      setNotice(`子 Agent「${agent.name}」已删除`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      setPendingDeleteId(null);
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
        <h2 className="text-sm font-medium text-slate-700">Agent 列表</h2>
        <p className="mt-1 text-xs text-slate-400">
          默认有一个主 Agent（不可删除），可设置人设、模型、启用工具，以及加载哪些 Skill / MCP
          Server（全选已启用 = 加载全部），保存后下一条对话生效；
          子 Agent 由主 Agent 通过 subagent 工具调用，可用 agentName 指定按其自身配置执行。
        </p>

        <ul className="mt-4 space-y-2">
          {agents.map((agent) => {
            const isMain = agent.kind === "main";
            const isEditing = editingId === agent.id;
            return (
              <li
                key={agent.id}
                className={`flex items-center justify-between rounded-xl border px-4 py-3 ${
                  isMain ? "border-brand-100 bg-brand-50/40" : "border-slate-100"
                } ${isEditing ? "ring-1 ring-brand-300" : ""}`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-700">
                    {agent.name}
                    <span
                      className={`ml-2 rounded px-1.5 py-0.5 text-[10px] ${
                        isMain
                          ? "bg-brand-100 text-brand-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {isMain ? "主 Agent" : "子 Agent"}
                    </span>
                  </p>
                  <p className="truncate text-xs text-slate-400">
                    {agent.model ?? "默认模型"} · {toolSummary(agent)} ·{" "}
                    {refSummary(agent.skillIds.length, "Skill")} ·{" "}
                    {refSummary(agent.mcpIds.length, "MCP")}
                    {agent.systemPrompt
                      ? ` · ${agent.systemPrompt.length > 40 ? `${agent.systemPrompt.slice(0, 40)}…` : agent.systemPrompt}`
                      : " · 未设置人设（系统提示词）"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-xs">
                  <button
                    onClick={() => startEdit(agent)}
                    className="text-brand-600 hover:underline"
                  >
                    编辑
                  </button>
                  {!isMain && (
                    <button
                      onClick={() => void remove(agent)}
                      disabled={pendingDeleteId === agent.id}
                      className="inline-flex items-center gap-1 text-red-500 hover:underline disabled:opacity-50"
                    >
                      {pendingDeleteId === agent.id && <Spinner className="h-3 w-3" />}
                      {pendingDeleteId === agent.id ? "删除中…" : "删除"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
          {agents.length === 0 && (
            <li className="text-xs text-slate-400">还没有 Agent 配置，刷新后应出现默认主 Agent</li>
          )}
        </ul>

        {editingAgent ? (
          <div className="mt-4 space-y-2 rounded-xl border border-dashed border-brand-200 p-3">
            <p className="text-xs font-medium text-slate-600">
              编辑{editingAgent.kind === "main" ? "主 Agent" : "子 Agent"}「{editingAgent.name}」
              {editingAgent.kind === "main" && (
                <span className="ml-2 font-normal text-slate-400">
                  人设 / 模型 / 工具保存后，下一条对话开始生效
                </span>
              )}
            </p>
            <input
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
              placeholder="名称"
              maxLength={64}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
            <ModelInput value={editModel} onChange={setEditModel} listKey="edit" />
            <textarea
              value={editPrompt}
              onChange={(event) => setEditPrompt(event.target.value)}
              placeholder="人设（系统提示词）：例如你是一名严谨的工程师，回答先给结论…"
              rows={4}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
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
            <div className="flex items-center gap-2">
              <button
                onClick={() => void saveEdit()}
                disabled={
                  !editName.trim() || editTools.length === 0 || !canSaveEditRefs || submitting
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
              >
                {submitting && <Spinner />}
                {submitting ? "保存中…" : "保存设置"}
              </button>
              <button
                onClick={cancelEdit}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
              >
                取消编辑
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-2 rounded-xl border border-dashed border-slate-200 p-3">
            <p className="text-xs font-medium text-slate-600">新建子 Agent</p>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="子 Agent 名称"
              maxLength={64}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
            <ModelInput value={newModel} onChange={setNewModel} listKey="new" />
            <textarea
              value={newPrompt}
              onChange={(event) => setNewPrompt(event.target.value)}
              placeholder="人设（系统提示词）"
              rows={3}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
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
            <button
              onClick={() => void createAgent()}
              disabled={!newName.trim() || newTools.length === 0 || !canSaveNewRefs || submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
            >
              {submitting && <Spinner />}
              {submitting ? "创建中…" : "新增子 Agent"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
