import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  Bot,
  FolderTree,
  KeyRound,
  MessageSquare,
  MousePointerClick,
  Puzzle,
  type LucideIcon,
} from "lucide-react";
import { supabaseServer } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";

interface Feature {
  icon: LucideIcon;
  title: string;
  description: string;
}

const FEATURES: Feature[] = [
  {
    icon: MessageSquare,
    title: "聊天工作台",
    description: "多会话连续对话，图片与文件附件、粘贴即达，计划与执行两种模式，运行过程实时可见。",
  },
  {
    icon: FolderTree,
    title: "工作区与文件",
    description: "每个账号一份私有工作区，文件夹与会话树组织、拖拽整理，文件大小与配额都有上限保护。",
  },
  {
    icon: Puzzle,
    title: "Skills 与 MCP",
    description: "把常用流程写成声明式 Skill，或接入外部 MCP Server，按需绑定给不同的 Agent。",
  },
  {
    icon: Bot,
    title: "主 / 子 Agent",
    description: "配置主 Agent 的人格、模型与工具权限，还能预设子 Agent 由主 Agent 委派子任务。",
  },
  {
    icon: MousePointerClick,
    title: "结构化交互",
    description: "表单、选项、确认卡片直接出现在对话里，点选即完成，不用来回打字解释。",
  },
  {
    icon: KeyRound,
    title: "模型与第三方连接",
    description: "任意模型供应商的 API Key、GitHub 与飞书 Token 分别配置、加密保存，Agent 随取随用。",
  },
];

/**
 * 首页：简单介绍 + 登录/注册入口。
 * 已登录用户直接进入聊天界面；未登录用户停留在本页。
 */
export default async function HomePage() {
  let loggedIn = false;
  try {
    const supabase = await supabaseServer();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    loggedIn = Boolean(user);
  } catch {
    // 环境未配置或会话校验失败时按未登录展示，不阻断首页访问
  }
  if (loggedIn) redirect("/chat");

  return (
    <main className="min-h-screen bg-gradient-to-b from-brand-50 via-white to-white">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-base font-bold text-white">
            Z
          </span>
          <span className="text-lg font-semibold text-ink-900">ZAgent</span>
        </div>
        <nav className="flex items-center gap-2">
          <Button variant="ghost" asChild>
            <Link href="/login">登录</Link>
          </Button>
          <Button asChild>
            <Link href="/register">注册</Link>
          </Button>
        </nav>
      </header>

      <section className="mx-auto w-full max-w-6xl px-6 pb-16 pt-14 text-center sm:pt-20">
        <p className="inline-flex rounded-full bg-brand-100 px-3 py-1 text-xs font-medium text-brand-700">
          个人 AI Agent 工作台
        </p>
        <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold leading-tight text-ink-900 sm:text-5xl">
          把任务交给你的专属 Agent
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-slate-500">
          在自己的工作区里与 Agent 对话、整理文件、调用工具完成工作。模型、Skills、MCP 与权限全部由你配置，每个账号都有一份私有空间。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild>
            <Link href="/register">
              注册账号开始使用
              <ArrowRight className="size-4" />
            </Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href="/login">登录已有账号</Link>
          </Button>
        </div>
        <p className="mt-4 text-xs text-slate-400">
          注册即自动创建你的私有工作区 · 邮箱验证后即可登录
        </p>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 pb-20">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature) => (
            <article
              key={feature.title}
              className="rounded-2xl border border-brand-100 bg-white p-6 shadow-sm transition hover:border-brand-200 hover:shadow"
            >
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <feature.icon className="size-5" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-ink-900">{feature.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-500">{feature.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="border-t border-brand-100 bg-brand-50/60">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-4 px-6 py-10 text-center">
          <h2 className="text-xl font-semibold text-ink-900">登录后即可进入你的工作区</h2>
          <p className="text-sm text-slate-500">已有账号直接登录；还没有账号，先注册一个，邮箱验证通过后就能开始使用。</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button asChild>
              <Link href="/login">登录</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/register">注册账号</Link>
            </Button>
          </div>
        </div>
      </section>

      <footer className="mx-auto w-full max-w-6xl px-6 py-6 text-center text-xs text-slate-400">
        ZAgent · 个人 AI Agent 工作台
      </footer>
    </main>
  );
}
