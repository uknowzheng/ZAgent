"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Skill } from "@zagent/shared/types";
import { api } from "@/lib/client-api";
import {
  parseManifestText,
  parseSkillImport,
  skillStepsSummary,
  validateSkillManifest,
} from "@/lib/settings-forms";
import { PanelLoading, Spinner } from "@/components/ui/Loading";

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

export function SkillsPanel() {
  const [skills, setSkills] = useState<Skill[]>([]);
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState("");
  const [skillManifest, setSkillManifest] = useState(TEMPLATE_TEXT);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  // 清单里有合法 name 且名称框还没填时，自动带入。
  useEffect(() => {
    if (!editingId && !skillName && validation.ok) {
      setSkillName(validation.manifest.name);
    }
  }, [editingId, skillName, validation]);

  const refresh = useCallback(async () => {
    try {
      const result = await api.skills.list();
      setSkills(result.items);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleImportFile(file: File) {
    if (file.size > MAX_IMPORT_BYTES) {
      setNotice(`文件超过 ${MAX_IMPORT_BYTES / 1024}KB，无法导入`);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setNotice("读取文件失败");
      return;
    }
    const result = parseSkillImport(text);
    if (!result.ok) {
      setNotice(`导入失败：${result.error}`);
      return;
    }
    setEditingId(null);
    setSkillManifest(JSON.stringify(result.manifest, null, 2));
    setSkillName(result.suggestedName);
    setNotice(
      `已导入「${file.name}」：${result.manifest.name}（${result.manifest.steps.length} 步），核对后点击保存`,
    );
  }

  function resetForm() {
    setEditingId(null);
    setSkillName("");
    setSkillManifest(TEMPLATE_TEXT);
  }

  function startEdit(skill: Skill) {
    setEditingId(skill.id);
    setSkillName(skill.name);
    setSkillManifest(JSON.stringify(skill.manifest, null, 2));
    setNotice(`正在编辑「${skill.name}」，保存后覆盖原配置`);
  }

  async function submitSkill() {
    if (!validation.ok || !effectiveName) return;
    const checked = validateSkillManifest({
      ...validation.manifest,
      name: effectiveName,
    });
    if (!checked.ok) {
      setNotice(`校验未通过：${checked.error}`);
      return;
    }
    setSubmitting(true);
    try {
      if (editingId) {
        await api.skills.update(editingId, {
          description: checked.manifest.description ?? null,
          manifest: checked.manifest,
        });
        setNotice(`Skill「${effectiveName}」已更新`);
      } else {
        await api.skills.create({
          name: effectiveName,
          description: checked.manifest.description,
          manifest: checked.manifest,
        });
        setNotice(`Skill「${effectiveName}」已创建`);
      }
      resetForm();
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败";
      setNotice(
        message.includes("already exists")
          ? `同名 Skill「${effectiveName}」已存在，换个名称或点列表里的「编辑」`
          : message,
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
      setNotice(error instanceof Error ? error.message : "更新失败");
    } finally {
      setPending(skill.id, false);
    }
  }

  async function remove(skill: Skill) {
    if (pendingIds.has(skill.id)) return;
    if (!window.confirm(`删除 Skill「${skill.name}」？`)) return;
    setPending(skill.id, true);
    try {
      await api.skills.remove(skill.id);
      if (editingId === skill.id) resetForm();
      setNotice(`Skill「${skill.name}」已删除`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除失败");
    } finally {
      setPending(skill.id, false);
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
        <h2 className="text-sm font-medium text-slate-700">Skills</h2>
        <p className="mt-1 text-xs text-slate-400">
          声明式工作流（http / llm / transform / a2ui / output）。可以手写 JSON、
          导入导出的 `.skill.json` 文件，或拖拽文件到编辑区。
        </p>

        <ul className="mt-4 space-y-2">
          {skills.length === 0 && (
            <li className="text-xs text-slate-400">
              还没有 Skill —— 在下方编辑区导入模板或粘贴清单后新增
            </li>
          )}
          {skills.map((skill) => {
            const steps = skillStepsSummary(skill.manifest);
            return (
              <li
                key={skill.id}
                className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-700">{skill.name}</p>
                  <p className="truncate text-xs text-slate-400">
                    {skill.description ?? "无描述"}
                    {steps ? ` · ${steps}` : ""} · {skill.enabled ? "已启用" : "已停用"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-xs">
                  <button
                    onClick={() => startEdit(skill)}
                    className="text-brand-600 hover:underline"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() =>
                      downloadJson(`${skill.name}.skill.json`, {
                        name: skill.name,
                        description: skill.description ?? undefined,
                        manifest: skill.manifest,
                      })
                    }
                    className="text-brand-600 hover:underline"
                  >
                    导出
                  </button>
                  <button
                    onClick={() => void toggleSkill(skill)}
                    disabled={pendingIds.has(skill.id)}
                    className="inline-flex items-center gap-1 text-brand-600 hover:underline disabled:opacity-50"
                  >
                    {pendingIds.has(skill.id) && <Spinner className="h-3 w-3" />}
                    {skill.enabled ? "停用" : "启用"}
                  </button>
                  <button
                    onClick={() => void remove(skill)}
                    disabled={pendingIds.has(skill.id)}
                    className="inline-flex items-center gap-1 text-red-500 hover:underline disabled:opacity-50"
                  >
                    {pendingIds.has(skill.id) && <Spinner className="h-3 w-3" />}
                    删除
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <div
          className={`mt-4 space-y-2 rounded-xl border border-dashed p-3 transition ${
            dragActive ? "border-brand-400 bg-brand-50" : "border-slate-200"
          }`}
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
            <button
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
            >
              导入 JSON 文件
            </button>
            <button
              onClick={() => downloadJson("skill-template.json", TEMPLATE_MANIFEST)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
            >
              下载模板
            </button>
            <span className="text-[11px] text-slate-400">
              {dragActive ? "松开鼠标即可导入" : `也可以把 .json 文件拖到这里（最大 ${MAX_IMPORT_BYTES / 1024}KB）`}
            </span>
          </div>

          <input
            value={skillName}
            onChange={(event) => setSkillName(event.target.value)}
            placeholder="skill-name（小写字母/数字/连字符）"
            disabled={editingId !== null}
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm disabled:bg-slate-50 disabled:text-slate-400"
          />
          {nameError && <p className="text-[11px] text-red-500">{nameError}</p>}

          <textarea
            value={skillManifest}
            onChange={(event) => setSkillManifest(event.target.value)}
            rows={10}
            spellCheck={false}
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs"
          />
          {validation.ok ? (
            <p className="text-[11px] text-brand-600">
              ✓ 格式有效 · {validation.manifest.steps.length} 步（
              {validation.manifest.steps.map((s) => s.type).join(" → ")}）
            </p>
          ) : (
            <p className="text-[11px] text-red-500">{validation.error}</p>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={() => void submitSkill()}
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
            >
              {submitting && <Spinner />}
              {submitting ? "保存中…" : editingId ? "保存修改" : "新增 Skill"}
            </button>
            {editingId && (
              <button
                onClick={resetForm}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
              >
                取消编辑
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
