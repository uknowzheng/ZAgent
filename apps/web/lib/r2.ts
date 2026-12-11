import { AwsClient } from "aws4fetch";
import { ZAgentError } from "@zagent/shared/errors";
import { serverEnv } from "./env";

const UPLOAD_TTL_SECONDS = 600;
const DOWNLOAD_TTL_SECONDS = 300;

function client(): AwsClient {
  return new AwsClient({
    accessKeyId: serverEnv.r2AccessKeyId,
    secretAccessKey: serverEnv.r2SecretAccessKey,
    service: "s3",
    region: "auto",
  });
}

function objectUrl(key: string): URL {
  const bucket = serverEnv.r2Bucket;
  const account = serverEnv.r2AccountId;
  const encodedKey = key
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return new URL(`https://${account}.r2.cloudflarestorage.com/${bucket}/${encodedKey}`);
}

async function presign(key: string, method: "PUT" | "GET", expiresIn: number): Promise<string> {
  const url = objectUrl(key);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const signed = await client().sign(url.toString(), {
    method,
    aws: { signQuery: true },
  });
  return signed.url;
}

/** 生成 R2 预签名上传 URL。 */
export async function presignUpload(key: string): Promise<string> {
  return presign(key, "PUT", UPLOAD_TTL_SECONDS);
}

/** 生成 R2 预签名下载 URL。 */
export async function presignDownload(key: string): Promise<string> {
  return presign(key, "GET", DOWNLOAD_TTL_SECONDS);
}

/** 删除对象（失败即视为存储错误）。 */
export async function deleteObject(key: string): Promise<void> {
  const url = objectUrl(key);
  const response = await client().fetch(url.toString(), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new ZAgentError("storage_error", `R2 delete failed: ${response.status}`, 502);
  }
}

/** 判断对象是否存在（用于登记时校验上传确实完成）。 */
export async function objectExists(key: string): Promise<boolean> {
  const info = await objectInfo(key);
  return info.exists;
}

/** 读取对象是否存在及大小（HeadObject）。 */
export async function objectInfo(key: string): Promise<{ exists: boolean; size: number | null }> {
  const url = objectUrl(key);
  const response = await client().fetch(url.toString(), { method: "HEAD" });
  if (!response.ok) return { exists: false, size: null };
  const length = response.headers.get("content-length");
  return { exists: true, size: length ? Number(length) : null };
}

/** 构造 R2 对象 key。 */
export function buildR2Key(workspaceId: string, fileId: string, name: string): string {
  const safeName = name
    .normalize("NFKD")
    .replace(/[^\w.\-\u4e00-\u9fa5]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
  return `ws/${workspaceId}/uploads/${fileId}-${safeName || "file"}`;
}
