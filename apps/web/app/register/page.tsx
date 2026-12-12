"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { describeAuthError } from "@/lib/auth-errors";
import { Spinner } from "@/components/ui/Loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";

type Feedback = { tone: "success" | "error"; message: string } | null;

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** 已提交注册，等待用户去邮箱完成验证。 */
  const [done, setDone] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<Feedback>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const supabase = supabaseBrowser();
      const trimmed = email.trim();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmed,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (signUpError) throw signUpError;

      // 若项目关闭了邮箱确认，会直接返回 session，正常进入工作区。
      if (data.session) {
        router.push("/chat");
        router.refresh();
        return;
      }

      setSentTo(trimmed);
      setResendFeedback(null);
      setDone(true);
    } catch (err) {
      setError(describeAuthError(err, "注册失败"));
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    if (!sentTo || resending) return;
    setResending(true);
    setResendFeedback(null);
    try {
      const supabase = supabaseBrowser();
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: sentTo,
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
        <h1 className="text-2xl font-semibold text-ink-900">
          {done ? "验证你的邮箱" : "创建账号"}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {done ? "还差一步，验证后即可登录工作台" : "注册后自动获得私有工作区"}
        </p>

        {done ? (
          <div className="mt-6 space-y-4">
            <Notice tone="success">
              验证邮件已发送至 <span className="font-medium">{sentTo}</span>
              。请打开邮箱点击确认链接，完成后回到这里登录。
            </Notice>

            <p className="text-xs leading-relaxed text-slate-500">
              没有收到？请检查垃圾邮件，或确认邮箱地址无误后重新发送。验证链接过期时也可以重新发送。
            </p>

            {resendFeedback && (
              <Notice
                tone={resendFeedback.tone}
                onClose={() => setResendFeedback(null)}
              >
                {resendFeedback.message}
              </Notice>
            )}

            <Button
              className="w-full"
              onClick={() => void resend()}
              disabled={resending}
            >
              {resending && <Spinner className="size-4" />}
              {resending ? "发送中…" : "重新发送验证邮件"}
            </Button>

            <Button asChild variant="outline" className="w-full">
              <Link href="/login">前往登录</Link>
            </Button>

            <button
              type="button"
              onClick={() => {
                setDone(false);
                setResendFeedback(null);
                setError(null);
              }}
              className="w-full text-center text-xs text-slate-400 transition hover:text-slate-600"
            >
              换一个邮箱重新注册
            </button>
          </div>
        ) : (
          <form className="mt-6 space-y-4" onSubmit={onSubmit}>
            <Field label="邮箱" htmlFor="register-email">
              <Input
                id="register-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
              />
            </Field>

            <Field label="密码" htmlFor="register-password" hint="至少 6 位">
              <Input
                id="register-password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="至少 6 位"
              />
            </Field>

            {error && (
              <Notice tone="error" onClose={() => setError(null)}>
                {error}
              </Notice>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading && <Spinner className="size-4" />}
              {loading ? "注册中…" : "注册"}
            </Button>
          </form>
        )}

        <p className="mt-4 text-center text-sm text-slate-500">
          已有账号？{" "}
          <Link href="/login" className="text-brand-600 hover:underline">
            登录
          </Link>
        </p>
      </Card>
    </main>
  );
}
