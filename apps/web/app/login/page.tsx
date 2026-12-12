"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { describeAuthError, isEmailNotConfirmed } from "@/lib/auth-errors";
import { Spinner } from "@/components/ui/Loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";

type Feedback = { tone: "success" | "error"; message: string } | null;

const CALLBACK_ERRORS: Record<string, string> = {
  verify: "邮箱验证失败或链接已过期，请重新发送验证邮件后再试。",
  missing_code: "验证链接不完整，请重新发送验证邮件后再试。",
  config: "邮件验证暂时不可用，请稍后重试或联系管理员。",
};

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [needsVerify, setNeedsVerify] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<Feedback>(null);

  // 邮箱验证回跳失败时会带上 ?error=verify / missing_code。
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const message = CALLBACK_ERRORS[params.get("error") ?? ""];
    if (!message) return;
    setError(message);
    setNeedsVerify(true);
    params.delete("error");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      query ? `${window.location.pathname}?${query}` : window.location.pathname,
    );
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setResendFeedback(null);
    try {
      const supabase = supabaseBrowser();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) throw signInError;
      router.push("/chat");
      router.refresh();
    } catch (err) {
      setNeedsVerify(isEmailNotConfirmed(err));
      setError(describeAuthError(err, "登录失败"));
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    const target = email.trim();
    if (!target || resending) return;
    setResending(true);
    setResendFeedback(null);
    try {
      const supabase = supabaseBrowser();
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: target,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (resendError) throw resendError;
      setResendFeedback({
        tone: "success",
        message: "验证邮件已重新发送，请查收（也检查一下垃圾邮件）。",
      });
    } catch (err) {
      setResendFeedback({
        tone: "error",
        message: describeAuthError(err, "验证邮件发送失败"),
      });
    } finally {
      setResending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-50 px-6 py-10">
      <Card className="w-full max-w-sm border-brand-100 p-8">
        <h1 className="text-2xl font-semibold text-ink-900">ZAgent</h1>
        <p className="mt-1 text-sm text-slate-500">登录你的个人 Agent 工作台</p>

        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          <Field label="邮箱" htmlFor="login-email">
            <Input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </Field>

          <Field label="密码" htmlFor="login-password">
            <Input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
            />
          </Field>

          {error && (
            <Notice
              tone="error"
              onClose={() => {
                setError(null);
                setNeedsVerify(false);
              }}
            >
              {error}
            </Notice>
          )}

          {needsVerify && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => void resend()}
              disabled={resending || !email.trim()}
            >
              {resending && <Spinner className="size-4" />}
              {resending ? "发送中…" : "重新发送验证邮件"}
            </Button>
          )}

          {resendFeedback && (
            <Notice
              tone={resendFeedback.tone}
              onClose={() => setResendFeedback(null)}
            >
              {resendFeedback.message}
            </Notice>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Spinner className="size-4" />}
            {loading ? "登录中…" : "登录"}
          </Button>
        </form>

        <p className="mt-4 text-center text-sm text-slate-500">
          还没有账号？{" "}
          <Link href="/register" className="text-brand-600 hover:underline">
            注册
          </Link>
        </p>
      </Card>
    </main>
  );
}
