"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { LoadingLine, Spinner } from "@/components/ui/Loading";

interface RunSummary {
  runId: string;
  sessionId: string;
  startedAt: string;
  endedAt?: string;
  status?: string;
  usage?: { inputTokens: number; outputTokens: number; costUsd: number };
}

interface RunDetail extends RunSummary {
  events: Array<{ type: string; seq: number; ts: string; data: unknown }>;
}

export default function DevPage() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** 正在加载详情的 runId（行内转圈）。 */
  const [openingRunId, setOpeningRunId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const result = await api.dev.runs();
        setRuns(result.items);
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载失败");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function openRun(runId: string) {
    if (openingRunId) return;
    setOpeningRunId(runId);
    try {
      setError(null);
      setDetail(await api.dev.run(runId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setOpeningRunId(null);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-6 py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-ink-900">开发面板</h1>
            <p className="text-sm text-slate-500">每轮 token 用量、工具调用与事件 trace（仅 dev）</p>
          </div>
          <Link href="/chat" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600">
            ← 返回对话
          </Link>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-2 text-sm text-red-600">
            {error}
          </div>
        )}

        <div className="mt-6 grid gap-4 lg:grid-cols-[320px_1fr]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="text-xs font-medium uppercase tracking-wide text-slate-400">最近运行</h2>
            {loading ? (
              <div className="mt-3">
                <LoadingLine />
              </div>
            ) : runs.length === 0 ? (
              <p className="mt-3 text-sm text-slate-400">还没有运行记录</p>
            ) : (
              <ul className="mt-3 space-y-1">
                {runs.map((run) => (
                  <li key={run.runId}>
                    <button
                      onClick={() => void openRun(run.runId)}
                      disabled={openingRunId === run.runId}
                      className={`w-full rounded-lg px-2 py-2 text-left text-sm disabled:opacity-70 ${
                        detail?.runId === run.runId ? "bg-brand-50 text-brand-700" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate font-mono text-[11px] text-slate-500">
                        {openingRunId === run.runId && (
                          <Spinner className="text-brand-600" />
                        )}
                        {run.runId.slice(0, 12)}
                      </span>
                      <span className="block text-xs text-slate-400">
                        {new Date(run.startedAt).toLocaleString()} · {run.status ?? "running"}
                      </span>
                      {run.usage && (
                        <span className="block text-[11px] text-slate-400">
                          {run.usage.inputTokens + run.usage.outputTokens} tokens
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="min-h-[400px] rounded-2xl border border-slate-200 bg-white p-4">
            {openingRunId ? (
              <LoadingLine text="加载运行详情…" />
            ) : !detail ? (
              <p className="text-sm text-slate-400">选择左侧一次运行查看详情</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <p className="font-mono text-xs text-slate-500">{detail.runId}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      session {detail.sessionId} · {detail.status ?? "unknown"}
                    </p>
                  </div>
                  {detail.usage && (
                    <div className="text-right text-xs text-slate-500">
                      <p>
                        input {detail.usage.inputTokens.toLocaleString()} · output{" "}
                        {detail.usage.outputTokens.toLocaleString()}
                      </p>
                      <p>${detail.usage.costUsd.toFixed(4)}</p>
                    </div>
                  )}
                </div>

                <ol className="mt-4 space-y-2">
                  {detail.events.map((event) => (
                    <li key={`${event.seq}-${event.type}`} className="rounded-lg border border-slate-100 p-2">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-600">
                          {event.type}
                        </span>
                        <span className="text-slate-400">#{event.seq}</span>
                        <span className="text-slate-400">{new Date(event.ts).toLocaleTimeString()}</span>
                      </div>
                      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap text-[11px] text-slate-500">
                        {JSON.stringify(event.data, null, 2)}
                      </pre>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
