"use client";

import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/Loading";

interface NamePromptDialogProps {
  open: boolean;
  title: string;
  label: string;
  placeholder?: string;
  confirmText?: string;
  /** 会话名可留空（用默认名）；文件夹名必填。 */
  allowEmpty?: boolean;
  /** 提交请求进行中：按钮转圈、全部操作禁用，防止重复提交。 */
  submitting?: boolean;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}

/**
 * 新建会话 / 文件夹的名称输入弹窗：遮罩或 Esc 取消，Enter 提交。
 * 提交是否成功由调用方关闭弹窗决定（失败时保持打开并提示）。
 */
export function NamePromptDialog({
  open,
  title,
  label,
  placeholder,
  confirmText = "创建",
  allowEmpty = false,
  submitting = false,
  onCancel,
  onSubmit,
}: NamePromptDialogProps) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;

  // 仅打开时初始化一次；父组件重渲染不应清空正在输入的名字。
  useEffect(() => {
    if (!open) return;
    setValue("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submittingRef.current) onCancelRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!open) return null;

  const trimmed = value.trim();
  const canSubmit = allowEmpty || trimmed.length > 0;

  function submit() {
    if (!canSubmit || submitting) return;
    onSubmit(trimmed);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onCancel();
      }}
    >
      <div className="w-[min(360px,92vw)] rounded-2xl bg-white p-5 shadow-xl">
        <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
        <label className="mt-4 block text-xs font-medium text-slate-500" htmlFor="zagent-name-prompt">
          {label}
        </label>
        <input
          id="zagent-name-prompt"
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          disabled={submitting}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-400 disabled:bg-slate-50"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={submitting}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 disabled:opacity-50"
          >
            取消
          </button>
          <button
            onClick={submit}
            disabled={!canSubmit || submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
          >
            {submitting && <Spinner />}
            {submitting ? `${confirmText}中…` : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
