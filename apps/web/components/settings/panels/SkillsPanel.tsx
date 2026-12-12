"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import type { Skill } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import {
  parseManifestText,
  parseSkillImport,
  skillStepsSummary,
  validateSkillManifest,
} from "@/lib/settings-forms";
import { cn } from "@/lib/utils";
import { PanelLoading, Spinner } from "@/components/ui/Loading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGroup } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** 可下载的示例模板：与 docs/spec/05 的 github-pr-summary 一致，去掉 a2ui 步方便直接试跑。 */
const TEMPLATE_MANIFEST = {
  name: "github-pr-summary",
  description: "汇总指定仓库最近的 PR（模板，改成你的用途）",
  version: 1,
  inputs: {
    repo: { type: "string", required: true, description: "owner/name" },
    limit: { type: "number", default: 10 },
  },
  steps: [
    {
      id: "fetch",
      type: "http",
      method: "GET",
      url: "https://api.github.com/repos/{{inputs.repo}}/pulls?state=open&per_page={{inputs.limit}}",
      auth: "github",
      allowDomain: ["api.github.com"],
      headers: { Accept: "application/vnd.github+json" },
    },
    {
      id: "digest",
      type: "llm",
      prompt: "请汇总这些 PR 的要点：\n{{steps.fetch.body}}",
      maxOutputTokens: 2000,
    },
    {
      id: "out",
      type: "output",
      from: "{{steps.digest.text}}",
    },
  ],
};

const TEMPLATE_TEXT = JSON.stringify(TEMPLATE_MANIFEST, null, 2);
const NAME_PATTERN = /^[a-z0-9][a-z0-9-_]*$/;
const MAX_IMPORT_BYTES = 256 * 1024;

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Skill 设置：左侧是 Skill 列表，右侧是新建 / 编辑配置（与 Agent 设置同一两栏布局）。
 * 导入 JSON 文件 / 拖拽会切到右侧新建表单，核对后保存即创建。
 */
export function SkillsPanel() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  /** 正在请求中的行 id（启停 / 删除）：对应按钮显示转圈并禁用。 */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  /** 左列表选中项；null 时默认落到第一个 Skill（没有 Skill 时显示新建表单）。 */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 右侧是否处于「新建 Skill」表单。 */
  const [creating, setCreating] = useState(false);

  const [skillName, setSkillName] = useState("");
  const [skillManifest, setSkillManifest] = useState(TEMPLATE_TEXT);
  const [dragActive, setDragActive] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Skill | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const selectedSkill = useMemo(
    () =>
      creating
        ? null
        : (skills.find((skill) => skill.id === selectedId) ?? skills[0] ?? null),
    [skills, selectedId, creating],
  );
  const isEditing = selectedSkill !== null;

  const validation = useMemo(
    () => parseManifestText(skillManifest),
    [skillManifest],
  );

  const effectiveName =
    skillName.trim() || (validation.ok ? validation.manifest.name : "");
  const nameError =
    effectiveName && !NAME_PATTERN.test(effectiveName)
      ? "名称只能用小写字母、数字、连字符或下划线开头（最长 64）"
      : null;
  const canSubmit = validation.ok && Boolean(effectiveName) && !nameError && !submitting;

  // 新建表单里清单有合法 name 且名称框还没填时，自动带入。
  useEffect(() => {
    if (!isEditing && !skillName && validation.ok) {
      setSkillName(validation.manifest.name);
    }
  }, [isEditing, skillName, validation]);

  const refresh = useCallback(async () => {
    try {
      const result = await api.skills.list();
      setSkills(result.items);
    } catch (error) {
      notify(error instanceof Error ? error.message : "加载失败", "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 用 Skill 已存配置回填右侧表单（选中切换与「重置改动」共用）。 */
  function refillForm(skill: Skill) {
    setSkillName(skill.name);
    setSkillManifest(JSON.stringify(skill.manifest, null, 2));
  }

  // 选中 Skill 变化（或列表刷新）时回填右侧编辑表单。
  useEffect(() => {
    if (!selectedSkill) return;
    refillForm(selectedSkill);
    // refillForm 每次渲染重建，仅依赖选中对象即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSkill, creating]);

  function selectSkill(skill: Skill) {
    setCreating(false);
    setSelectedId(skill.id);
    setNotice(null);
  }

  function resetCreateForm() {
    setCreating(true);
    setSelectedId(null);
    setSkillName("");
    setSkillManifest(TEMPLATE_TEXT);
  }

  function startCreate() {
    setNotice(null);
    resetCreateForm();
  }

  function cancelCreate() {
    setCreating(false);
    setSelectedId(null);
  }

  async function handleImportFile(file: File) {
    if (file.size > MAX_IMPORT_BYTES) {
      notify(`文件超过 ${MAX_IMPORT_BYTES / 1024}KB，无法导入`, "error");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      notify("读取文件失败", "error");
      return;
    }
    const result = parseSkillImport(text);
    if (!result.ok) {
      notify(`导入失败：${result.error}`, "error");
      return;
    }
    resetCreateForm();
    setSkillManifest(JSON.stringify(result.manifest, null, 2));
    setSkillName(result.suggestedName);
    notify(
      `已导入「${file.name}」：${result.manifest.name}（${result.manifest.steps.length} 步），核对后点击保存`,
      "success",
    );
  }

  async function submitSkill() {
    if (!validation.ok || !effectiveName || submitting) return;
    const checked = validateSkillManifest({
      ...validation.manifest,
      name: effectiveName,
    });
    if (!checked.ok) {
      notify(`校验未通过：${checked.error}`, "error");
      return;
    }
    setSubmitting(true);
    try {
      if (selectedSkill) {
        await api.skills.update(selectedSkill.id, {
          description: checked.manifest.description ?? null,
          manifest: checked.manifest,
        });
        notify(`Skill「${effectiveName}」已更新`, "success");
      } else {
        const created = await api.skills.create({
          name: effectiveName,
          description: checked.manifest.description,
          manifest: checked.manifest,
        });
        setCreating(false);
        setSelectedId(created.id);
        notify(`Skill「${effectiveName}」已创建`, "success");
      }
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败";
      notify(
        message.includes("already exists")
          ? `同名 Skill「${effectiveName}」已存在，换个名称或点列表里的「编辑」`
          : message,
        "error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleSkill(skill: Skill) {
    if (pendingIds.has(skill.id)) return;
    setPending(skill.id, true);
    try {
      await api.skills.update(skill.id, { enabled: !skill.enabled });
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "更新失败", "error");
    } finally {
      setPending(skill.id, false);
    }
  }

  async function remove(skill: Skill) {
    if (pendingIds.has(skill.id)) return;
    setPending(skill.id, true);
    try {
      await api.skills.remove(skill.id);
      if (selectedId === skill.id) setSelectedId(null);
      notify(`Skill「${skill.name}」已删除`, "success");
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "删除失败", "error");
    } finally {
      setPending(skill.id, false);
      setDeleteTarget(null);
    }
  }

  if (loading) return <PanelLoading />;

  const showCreate = !selectedSkill;

  return (
    <div className="space-y-4">
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="flex flex-col md:flex-row">
          {/* 左侧：Skill 列表 */}
          <div className="shrink-0 border-b border-slate-100 bg-brand-50/40 p-3 md:w-56 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-medium text-slate-700">Skill 列表</h2>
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
              点选后在右侧编辑配置；新建 / 导入也在右侧完成
            </p>

            <ul className="mt-2 space-y-1">
              {skills.length === 0 && (
                <li className="px-1 py-2 text-[11px] text-slate-400">
                  还没有 Skill —— 点「+ 新建」从模板或导入开始
                </li>
              )}
              {skills.map((skill) => {
                const active = selectedSkill?.id === skill.id;
                const steps = skillStepsSummary(skill.manifest);
                return (
                  <li key={skill.id}>
                    <button
                      onClick={() => selectSkill(skill)}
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
                          {skill.name}
                        </span>
                        <Badge variant={skill.enabled ? "success" : "secondary"}>
                          {skill.enabled ? "已启用" : "已停用"}
                        </Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                        {skill.description ?? "无描述"}
                        {steps ? ` · ${steps}` : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* 右侧：新建 / 编辑配置 */}
          <div className="min-w-0 flex-1 p-5">
            {selectedSkill ? (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-medium text-slate-700">
                    {selectedSkill.name}
                    <Badge variant={selectedSkill.enabled ? "success" : "secondary"}>
                      {selectedSkill.enabled ? "已启用" : "已停用"}
                    </Badge>
                  </h3>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {selectedSkill.description ?? "无描述"}
                    {skillStepsSummary(selectedSkill.manifest)
                      ? ` · ${skillStepsSummary(selectedSkill.manifest)}`
                      : ""}
                    {" · 保存后覆盖原配置，下一条对话生效"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      downloadJson(`${selectedSkill.name}.skill.json`, {
                        name: selectedSkill.name,
                        description: selectedSkill.description ?? undefined,
                        manifest: selectedSkill.manifest,
                      })
                    }
                  >
                    导出
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void toggleSkill(selectedSkill)}
                    disabled={pendingIds.has(selectedSkill.id)}
                  >
                    {pendingIds.has(selectedSkill.id) && <Spinner className="size-3" />}
                    {selectedSkill.enabled ? "停用" : "启用"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setDeleteTarget(selectedSkill)}
                    disabled={pendingIds.has(selectedSkill.id)}
                  >
                    删除
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium text-slate-700">新建 Skill</h3>
                  <p className="mt-1 text-[11px] text-slate-400">
                    声明式工作流（http / llm / transform / a2ui / output）。可以手写
                    JSON、导入 `.skill.json` 文件，或拖拽文件到编辑区。
                  </p>
                </div>
                {skills.length > 0 && (
                  <Button variant="ghost" size="xs" onClick={cancelCreate}>
                    取消
                  </Button>
                )}
              </div>
            )}

            <FieldGroup
              className={cn(
                "mt-3 space-y-3 transition",
                dragActive && "border-brand-300 bg-brand-50",
              )}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragActive(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void handleImportFile(file);
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleImportFile(file);
                    event.target.value = "";
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="size-3.5" />
                  导入 JSON 文件
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadJson("skill-template.json", TEMPLATE_MANIFEST)}
                >
                  <Download className="size-3.5" />
                  下载模板
                </Button>
                <span className="text-[11px] text-slate-400">
                  {dragActive
                    ? "松开鼠标即可导入"
                    : `也可以把 .json 文件拖到这里（最大 ${MAX_IMPORT_BYTES / 1024}KB）`}
                </span>
              </div>

              <Field
                label="Skill 名称"
                htmlFor="skill-name"
                error={nameError}
                hint="小写字母 / 数字 / 连字符，导入清单后会自动带入"
              >
                <Input
                  id="skill-name"
                  value={skillName}
                  onChange={(event) => setSkillName(event.target.value)}
                  placeholder="skill-name（小写字母/数字/连字符）"
                  disabled={isEditing}
                />
              </Field>

              <Field label="Manifest JSON" htmlFor="skill-manifest">
                <Textarea
                  id="skill-manifest"
                  value={skillManifest}
                  onChange={(event) => setSkillManifest(event.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="font-mono text-xs"
                />
              </Field>

              {validation.ok ? (
                <p className="text-[11px] text-brand-600">
                  ✓ 格式有效 · {validation.manifest.steps.length} 步（
                  {validation.manifest.steps.map((s) => s.type).join(" → ")}）
                </p>
              ) : (
                <p className="text-[11px] text-red-500">{validation.error}</p>
              )}

              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => void submitSkill()} disabled={!canSubmit}>
                  {submitting && <Spinner className="size-3" />}
                  {submitting ? "保存中…" : isEditing ? "保存修改" : "新增 Skill"}
                </Button>
                {selectedSkill && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => refillForm(selectedSkill)}
                  >
                    重置改动
                  </Button>
                )}
              </div>
            </FieldGroup>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除 Skill「${deleteTarget?.name ?? ""}」？`}
        description="删除后无法恢复，已绑定该 Skill 的 Agent 下次对话将不再加载。"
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
