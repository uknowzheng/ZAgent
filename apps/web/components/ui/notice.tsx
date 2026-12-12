import * as React from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";

import { cn } from "@/lib/utils";

type NoticeTone = "info" | "success" | "error";

const toneStyles: Record<NoticeTone, string> = {
  info: "border-brand-100 bg-white text-slate-600",
  success: "border-brand-200 bg-brand-50 text-brand-700",
  error: "border-red-200 bg-red-50 text-red-600",
};

const toneIcons: Record<NoticeTone, React.ReactNode> = {
  info: <Info className="size-4 shrink-0" />,
  success: <CircleCheck className="size-4 shrink-0" />,
  error: <CircleAlert className="size-4 shrink-0" />,
};

/** 面板内提示条：成功 / 错误 / 普通信息，可选关闭。 */
export function Notice({
  children,
  tone = "info",
  onClose,
  className,
}: {
  children: React.ReactNode;
  tone?: NoticeTone;
  onClose?: () => void;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3.5 py-2 text-sm",
        toneStyles[tone],
        className,
      )}
    >
      {toneIcons[tone]}
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭提示"
          className="rounded p-0.5 text-current/60 hover:bg-black/5 hover:text-current"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
