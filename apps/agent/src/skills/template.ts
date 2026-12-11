/**
 * Skill 模板与 JSON 路径工具（无副作用，便于单测）。
 *
 * 支持 `{{inputs.name}}` / `{{steps.fetch.body}}`；整串占位符返回原值，
 * 嵌入字符串时做 JSON 字符串化。禁止任意表达式执行。
 */
export type Scope = Record<string, unknown>;

export function resolvePath(scope: Scope, path: string): unknown {
  return path
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((current, segment) => {
      if (current === null || current === undefined) return undefined;
      if (Array.isArray(current)) return current[Number(segment)];
      if (typeof current === "object") return (current as Record<string, unknown>)[segment];
      return undefined;
    }, scope);
}

export function interpolate(template: string, scope: Scope): unknown {
  const whole = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(template.trim());
  if (whole) return resolvePath(scope, whole[1] ?? "");

  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, path: string) => {
    const value = resolvePath(scope, path);
    if (value === undefined || value === null) return "";
    return typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  });
}

export function interpolateValue(value: unknown, scope: Scope): unknown {
  if (typeof value === "string") return interpolate(value, scope);
  if (Array.isArray(value)) return value.map((item) => interpolateValue(item, scope));
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = interpolateValue(item, scope);
    }
    return output;
  }
  return value;
}

/** 域名白名单：精确匹配或子域匹配。 */
export function isAllowedHost(hostname: string, allowDomain: readonly string[]): boolean {
  return allowDomain.some((domain) => {
    const normalized = domain.replace(/^\./, "").toLowerCase();
    const host = hostname.toLowerCase();
    return host === normalized || host.endsWith(`.${normalized}`);
  });
}
