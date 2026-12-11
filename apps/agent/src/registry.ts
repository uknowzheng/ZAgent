import { defineExtension, hook, ToolTask } from "@earendil-works/pi-durable";
import { isToolAllowedByMainAgent } from "./agent-config.js";
import type { AgentRuntimeContext } from "./context.js";

/**
 * 主 Agent 工具开关（设置「Agent 设置」里配置）：modelTools 已把禁用工具
 * 从模型可见清单中去掉，这里再兜底拦截——模型幻觉出禁用工具名或嵌套调用时，
 * 以 block 形式返回模型可读错误，而不是真正执行。
 */
export function createToolGuard(runtime: AgentRuntimeContext) {
  return defineExtension({
    name: "tool-guard",
    hooks: [
      hook(ToolTask, {
        beforeTool: (call: { name?: string }) => {
          const name = call?.name;
          if (name && !isToolAllowedByMainAgent(name, runtime.mainAgentToolNames)) {
            return {
              block: `工具「${name}」未在「Agent 设置」中为${runtime.mainAgentName ?? "主 Agent"}启用，请改用已启用的工具或告知用户去设置中开启。`,
            };
          }
          return undefined;
        },
      }),
    ],
  });
}

/**
 * Skill 执行 AOP 拦截点。
 * 目前只留钩子；M6 接入审计、权限、限流、配额。
 */
export const SkillGuard = defineExtension({
  name: "skill-guard",
  hooks: [
    hook(ToolTask, {
      beforeTool: (call: { name?: string }) => {
        if (call?.name === "skill.run") {
          // TODO(M6):
          //   1. 记录审计日志（workspace / user / skill / inputs）
          //   2. 权限判断
          //   3. 配额与限流
          //   4. 未来代码型 Skill 的沙箱策略
        }
        return undefined;
      },
      afterTool: () => {
        // TODO(M6): 结果脱敏 / 埋点 / 成本统计
        return undefined;
      },
    }),
  ],
});
