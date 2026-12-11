import { SignJWT } from "jose";
import { serverEnv } from "./env";

export interface AgentTokenClaims {
  sub: string;
  ws: string;
}

/** 签发 5 分钟短期 JWT，供前端连接 Agent Worker。 */
export async function signAgentToken(claims: AgentTokenClaims): Promise<string> {
  const secret = new TextEncoder().encode(serverEnv.agentJwtSecret);
  return new SignJWT({ ws: claims.ws, typ: "agent" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setIssuer("zagent-bff")
    .setAudience("zagent-agent")
    .setExpirationTime("5m")
    .sign(secret);
}

/** 带 token 的 WebSocket 地址。 */
export function agentStreamUrl(workspaceId: string, token: string): string {
  const base = serverEnv.agentWorkerUrl.replace(/^http/, "ws");
  return `${base}/v1/workspaces/${workspaceId}/stream?token=${encodeURIComponent(token)}`;
}
