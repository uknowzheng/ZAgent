/**
 * Worker 侧密钥解密（与 apps/web/lib/crypto.ts 保持一致）：
 * TOKEN_ENC_KEY 作为 base64 32 字节 AES-GCM key；长度不符时取 SHA-256。
 */
import type { Env } from "./env.js";

const decoder = new TextDecoder();

function decodeBase64(raw: string): Uint8Array {
  const binary = atob(raw);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function importKey(env: Env, usages: Array<"encrypt" | "decrypt">): Promise<CryptoKey> {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(env.TOKEN_ENC_KEY);
  } catch {
    bytes = new TextEncoder().encode(env.TOKEN_ENC_KEY);
  }
  if (bytes.length !== 32) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    bytes = new Uint8Array(digest);
  }
  return crypto.subtle.importKey("raw", bytes as unknown as ArrayBuffer, { name: "AES-GCM" }, false, usages);
}

const encoder = new TextEncoder();

/** 加密 `iv(12) + ciphertext` 的 base64 载荷（与 apps/web/lib/crypto.ts 一致，供 OAuth 刷新回写）。 */
export async function encryptSecret(env: Env, plaintext: string): Promise<string> {
  const key = await importKey(env, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as ArrayBuffer },
    key,
    encoder.encode(plaintext),
  );
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), iv.length);
  return encodeBase64(out);
}

/** 解密 `iv(12) + ciphertext` 的 base64 载荷。 */
export async function decryptSecret(env: Env, payload: string): Promise<string> {
  const key = await importKey(env, ["decrypt"]);
  const bytes = decodeBase64(payload);
  const iv = bytes.subarray(0, 12);
  const cipher = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as unknown as ArrayBuffer },
    key,
    cipher as unknown as ArrayBuffer,
  );
  return decoder.decode(plain);
}
