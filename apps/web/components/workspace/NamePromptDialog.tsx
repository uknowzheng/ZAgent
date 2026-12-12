"use client";

import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/Loading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";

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

  // 仅打开时初始化一次；父组件重渲染不应清空正在输入的名字。
  useEffect(() => {
    if (open) setValue("");
  }, [open]);

  const trimmed = value.trim();
  const canSubmit = allowEmpty || trimmed.length > 0;

  function submit() {
    if (!canSubmit || submitting) return;
    onSubmit(trimmed);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onCancel();
      }}
    >
      <DialogContent
        className="w-[min(360px,92vw)] max-w-none"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">{label}</DialogDescription>

        <Field label={label} htmlFor="zagent-name-prompt" className="mt-1">
          <Input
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
          />
        </Field>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={submitting}>
            取消
          </Button>
          <Button size="sm" onClick={submit} disabled={!canSubmit || submitting}>
            {submitting && <Spinner className="size-3" />}
            {submitting ? `${confirmText}中…` : confirmText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
