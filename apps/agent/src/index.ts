import { jwtVerify } from "jose";
import type { Env } from "./env.js";

export { WorkspaceAgent } from "./workspace-agent.js";

interface Claims {
  sub: string;
  ws: string;
}

const CORS = {
  "access-control-allow-origin": "https://app.zagent.dev",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });
}

async function verifyToken(token: string, secret: string): Promise<Claims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
    if (typeof payload.sub !== "string" || typeof payload.ws !== "string") return null;
    return { sub: payload.sub, ws: payload.ws };
  } catch {
    return null;
  }
}

function bearer(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length);
}

/**
 * Worker 入口：
 *   - 校验短期 JWT（sub=userId, ws=workspaceId）
 *   - 校验路径中的 workspaceId 与 JWT 一致
 *   - 路由到对应 Durable Object
 */
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);

    // /v1/workspaces/:ws/...
    if (parts[0] !== "v1" || parts[1] !== "workspaces" || !parts[2]) {
      return json({ error: { code: "not_found", message: "unknown route" } }, 404);
    }

    const workspaceId = parts[2];
    const token = url.searchParams.get("token") ?? bearer(req);
    const claims = token ? await verifyToken(token, env.AGENT_JWT_SECRET) : null;

    if (!claims) {
      return json({ error: { code: "unauthorized", message: "invalid token" } }, 401);
    }
    if (claims.ws !== workspaceId) {
      return json({ error: { code: "forbidden", message: "workspace mismatch" } }, 403);
    }

    const id = env.WORKSPACE.idFromName(workspaceId);
    return env.WORKSPACE.get(id).fetch(req);
  },
};
