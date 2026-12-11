import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { Models } from "@earendil-works/pi-ai/models";
import type { SkillManifest, SkillStep } from "@zagent/shared/skill";
import type { Env } from "../env.js";
import type { AgentRuntimeContext } from "../context.js";
import { renderA2ui } from "../a2ui/renderer.js";
import { getChatModel } from "../chat-model.js";
import {
  interpolate,
  interpolateValue,
  isAllowedHost,
  resolvePath,
  type Scope,
} from "./template.js";
import {
  describeSkillInputs,
  isSkillLoadedForAgent,
  loadAgentSkills,
} from "../agent-config.js";

interface SkillRunOptions {
  env: Env;
  models: Models;
  runtime: AgentRuntimeContext;
}

interface SkillRunResult {
  result: unknown;
  steps: Record<string, unknown>;
  a2ui: unknown[];
}

const HTTP_TIMEOUT_MS = 20_000;
const MAX_HTTP_TEXT = 100_000;

/** 从 Supabase REST 读取启用的 Skill 定义。 */
export async function loadSkillManifest(
  env: Env,
  workspaceId: string,
  name: string,
): Promise<SkillManifest> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("skill storage is not configured on the agent worker");
  }

  const url =
    `${env.SUPABASE_URL}/rest/v1/skills?workspace_id=eq.${workspaceId}` +
    `&name=eq.${encodeURIComponent(name)}&enabled=eq.true&select=manifest`;
  const response = await fetch(url, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new Error(`skill lookup failed: ${response.status}`);
  }
  const rows = (await response.json()) as Array<{ manifest?: SkillManifest }>;
  const manifest = rows[0]?.manifest;
  if (!manifest) throw new Error(`skill not found or disabled: ${name}`);
  return manifest;
}

/** 执行一个声明式 Skill。 */
export async function runSkill(
  manifest: SkillManifest,
  inputs: Record<string, unknown>,
  options: SkillRunOptions,
): Promise<SkillRunResult> {
  const scope: Scope = { inputs, steps: {} as Record<string, unknown> };
  const steps = scope.steps as Record<string, unknown>;
  const a2ui: unknown[] = [];

  for (const step of manifest.steps) {
    steps[step.id] = await runStep(step, scope, options);
    if (step.type === "a2ui") {
      const rendered = steps[step.id] as { messages?: unknown[] } | undefined;
      if (rendered?.messages?.length) a2ui.push(...rendered.messages);
    }
  }

  const outputStep = manifest.steps.find((step) => step.type === "output");
  const result = outputStep ? resolvePath(scope, outputStep.from) : steps;
  return { result, steps, a2ui };
}

async function runStep(step: SkillStep, scope: Scope, options: SkillRunOptions): Promise<unknown> {
  switch (step.type) {
    case "http": {
      return runHttpStep(step, scope);
    }
    case "llm": {
      return runLlmStep(step, scope, options);
    }
    case "transform": {
      const base = step.from ? resolvePath(scope, step.from) : scope;
      const value = interpolate(step.expression, { ...scope, value: base });
      return value;
    }
    case "a2ui": {
      return renderA2ui(
        {
          instruction: step.instruction ?? "Render the relevant data.",
          data: scope.inputs,
        },
        options.models,
        options.runtime,
      );
    }
    case "output": {
      return resolvePath(scope, step.from);
    }
    default:
      throw new Error(`unsupported step type`);
  }
}

async function runHttpStep(
  step: Extract<SkillStep, { type: "http" }>,
  scope: Scope,
): Promise<unknown> {
  const urlText = String(interpolate(step.url, scope));
  const url = new URL(urlText);
  if (!isAllowedHost(url.hostname, step.allowDomain)) {
    throw new Error(`domain not allowed: ${url.hostname}`);
  }

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(step.headers ?? {})) {
    headers[key] = String(interpolate(value, scope));
  }

  let body: string | undefined;
  if (step.body !== undefined && step.method !== "GET") {
    const resolved = interpolateValue(step.body, scope);
    body = typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    if (!headers["content-type"] && !headers["Content-Type"]) {
      headers["content-type"] = "application/json";
    }
  }

  const response = await fetch(url, {
    method: step.method,
    headers,
    body,
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`http ${response.status}: ${text.slice(0, 500)}`);
  }

  const limited = text.length > MAX_HTTP_TEXT ? `${text.slice(0, MAX_HTTP_TEXT)}…` : text;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(limited) as unknown;
    } catch {
      return limited;
    }
  }
  return limited;
}

async function runLlmStep(
  step: Extract<SkillStep, { type: "llm" }>,
  scope: Scope,
  options: SkillRunOptions,
): Promise<string> {
  const prompt = String(interpolate(step.prompt, scope));
  const model = getChatModel(options.models, step.model);
  if (!model) throw new Error(`model unavailable: ${step.model ?? "default"}`);

  const message = await options.models.completeSimple(model, {
    messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
  });

  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function toJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export type NormalizeSkillInputsResult =
  | { ok: true; inputs: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * 按 manifest.inputs 归一化 skill.run 入参：补默认值、校验必填、做基础类型转换
 *（模型常把数字传成字符串、布尔传成 "true"，这里宽容转换；实在转换不了才报错）。
 * 未在 manifest 里声明的额外入参原样保留（模板可能引用）。
 */
export function normalizeSkillInputs(
  manifest: SkillManifest,
  inputs: Record<string, unknown>,
): NormalizeSkillInputsResult {
  const out: Record<string, unknown> = { ...inputs };
  const errors: string[] = [];

  for (const [key, def] of Object.entries(manifest.inputs ?? {})) {
    let value = out[key];
    if ((value === undefined || value === null) && def.default !== undefined) {
      value = def.default;
      out[key] = value;
    }
    if (value === undefined || value === null) {
      if (def.required) errors.push(`\`${key}\` is required (${def.type})`);
      continue;
    }

    switch (def.type) {
      case "string": {
        if (typeof value === "string") break;
        if (typeof value === "number" || typeof value === "boolean") {
          out[key] = String(value);
          break;
        }
        errors.push(`\`${key}\` must be a string`);
        break;
      }
      case "number": {
        if (typeof value === "number" && Number.isFinite(value)) break;
        if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
          out[key] = Number(value);
          break;
        }
        errors.push(`\`${key}\` must be a number`);
        break;
      }
      case "boolean": {
        if (typeof value === "boolean") break;
        if (value === "true" || value === "false") {
          out[key] = value === "true";
          break;
        }
        errors.push(`\`${key}\` must be a boolean`);
        break;
      }
      case "json": {
        break;
      }
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      error: `Invalid inputs for skill "${manifest.name}": ${errors.join("; ")}`,
    };
  }
  return { ok: true, inputs: out };
}

function skillNotLoadedResult(name: string, runtime: AgentRuntimeContext) {
  const loadedNames = (runtime.loadedSkills ?? []).map((skill) => skill.name);
  return {
    output: [
      {
        type: "text" as const,
        text:
          `Skill "${name}" is not loaded for this agent. ` +
          (loadedNames.length > 0
            ? `Loaded skills: ${loadedNames.join(", ")}. Use skill.list for details.`
            : "No skills are loaded for this agent."),
      },
    ],
    isError: true,
    details: { skill: name, loadedSkills: loadedNames } as never,
  };
}

/** skill.list / skill.run 工具 + AOP 拦截点（SkillGuard 监听 skill.run）。 */
export function createSkillExtension(env: Env, runtime: AgentRuntimeContext) {
  const list = defineTool({
    name: "skill.list",
    description:
      "List the skills loaded for this agent, with each skill's description and inputs. Call this to discover what skill.run can run.",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      const workspaceId = runtime.workspaceId;
      if (!workspaceId) {
        return {
          output: [{ type: "text" as const, text: "workspace context not ready" }],
          isError: true,
        };
      }

      // 已设范围时用本轮加载清单；未设范围（历史行为）则现查工作区全部已启用 Skill。
      const loaded =
        runtime.loadedSkills ?? (await loadAgentSkills(env, workspaceId, []));
      if (!loaded) {
        return {
          output: [{ type: "text" as const, text: "skill storage is not configured" }],
          isError: true,
        };
      }
      if (loaded.length === 0) {
        return {
          output: [{ type: "text" as const, text: "No skills are loaded for this agent." }],
          details: { skills: [] } as never,
        };
      }

      const lines = loaded.map((skill) => {
        const desc = skill.description ? `: ${skill.description}` : "";
        return `- ${skill.name}${desc}${describeSkillInputs(skill.manifest)}`;
      });
      return {
        output: [{ type: "text" as const, text: lines.join("\n") }],
        details: toJson({
          skills: loaded.map((skill) => ({
            name: skill.name,
            description: skill.description,
            inputs: skill.manifest?.inputs ?? {},
          })),
        }) as never,
      };
    },
  });

  const tool = defineTool({
    name: "skill.run",
    description:
      "Run a skill loaded for this agent (see Loaded capabilities or skill.list), by name, and return its output.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Skill name as loaded for this agent." },
        inputs: { type: "object", description: "Skill input values." },
      },
      required: ["name"],
    },
    execute: async (args: { name: string; inputs?: Record<string, unknown> }, api, _context) => {
      const workspaceId = runtime.workspaceId;
      if (!workspaceId) throw new Error("workspace context not ready");

      // 范围校验：只能运行已加载到当前 Agent 的 Skill（未设范围时放行，兼容历史行为）。
      if (!isSkillLoadedForAgent(runtime.loadedSkills, args.name)) {
        return skillNotLoadedResult(args.name, runtime);
      }

      try {
        const manifest = await loadSkillManifest(env, workspaceId, args.name);
        // 已加载清单里的 manifest 仅作提示；执行以刚查到的为准（防清单与库不一致）。
        const normalized = normalizeSkillInputs(manifest, args.inputs ?? {});
        if (!normalized.ok) {
          return {
            output: [{ type: "text" as const, text: normalized.error }],
            isError: true,
            details: { skill: args.name } as never,
          };
        }
        const { result, steps, a2ui } = await runSkill(manifest, normalized.inputs, {
          env,
          models: api.models,
          runtime,
        });

        const text =
          typeof result === "string" ? result : (JSON.stringify(result) ?? String(result));
        return {
          output: [{ type: "text" as const, text }],
          details: toJson({
            skill: args.name,
            result,
            steps,
            ...(a2ui.length ? { a2ui } : {}),
          }) as never,
        };
      } catch (error) {
        return {
          output: [
            {
              type: "text" as const,
              text: `skill.run failed: ${error instanceof Error ? error.message : "unknown error"}`,
            },
          ],
          isError: true,
          details: { skill: args.name } as never,
        };
      }
    },
  });

  return defineExtension({
    name: "skills",
    tools: [list, tool],
  });
}
