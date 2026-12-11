import { serverEnv } from "./env";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function importKey(): Promise<CryptoKey> {
  const raw = serverEnv.tokenEncKey;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const decoded = Buffer.from(raw, "base64");
    const copy = new Uint8Array(decoded.byteLength);
    copy.set(decoded);
    bytes = copy;
  } catch {
    bytes = new TextEncoder().encode(raw);
  }
  if (bytes.length !== 32) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    bytes = new Uint8Array(digest);
  }
  return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** AES-GCM 加密，输出 base64(iv + ciphertext)。 */
export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await importKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), iv.length);
  return Buffer.from(out).toString("base64");
}

export async function decryptSecret(payload: string): Promise<string> {
  const key = await importKey();
  const bytes = Buffer.from(payload, "base64");
  const iv = bytes.subarray(0, 12);
  const cipher = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return decoder.decode(plain);
}
