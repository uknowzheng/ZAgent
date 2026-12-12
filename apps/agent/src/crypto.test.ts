import { describe, expect, it } from "vitest";
import type { Env } from "./env.js";
import { decryptSecret, encryptSecret } from "./crypto.js";

const KEY_BYTES = new TextEncoder().encode("0123456789abcdef0123456789abcdef"); // 32 bytes
const KEY_B64 = btoa(String.fromCharCode(...KEY_BYTES));

/** Replicates the Web BFF encryptSecret format: base64(iv(12) || AES-GCM ciphertext). */
async function encryptLikeWebBff(plaintext: string, keyMaterial: Uint8Array): Promise<string> {
  let keyBytes = keyMaterial;
  if (keyBytes.length !== 32) {
    keyBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", keyBytes));
  }
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as unknown as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as ArrayBuffer },
    key,
    new TextEncoder().encode(plaintext),
  );
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), iv.length);
  let binary = "";
  for (const byte of out) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function envWithKey(tokenEncKey: string): Env {
  return { TOKEN_ENC_KEY: tokenEncKey } as Env;
}

describe("decryptSecret (agent side)", () => {
  it("decrypts a payload produced with the 32-byte base64 key", async () => {
    const payload = await encryptLikeWebBff('{"Authorization":"Bearer x"}', KEY_BYTES);
    await expect(decryptSecret(envWithKey(KEY_B64), payload)).resolves.toBe(
      '{"Authorization":"Bearer x"}',
    );
  });

  it("derives the key via SHA-256 for non-32-byte secrets", async () => {
    const passphrase = new TextEncoder().encode("correct horse battery staple");
    const payload = await encryptLikeWebBff("secret-headers", passphrase);
    await expect(
      decryptSecret(envWithKey("correct horse battery staple"), payload),
    ).resolves.toBe("secret-headers");
  });

  it("rejects when decrypted with the wrong key", async () => {
    const payload = await encryptLikeWebBff("top-secret", KEY_BYTES);
    const otherKey = btoa(String.fromCharCode(...new TextEncoder().encode("f".repeat(32))));
    await expect(decryptSecret(envWithKey(otherKey), payload)).rejects.toThrow();
  });

  it("encryptSecret output decrypts back (OAuth refresh write path)", async () => {
    const credential = JSON.stringify({ type: "oauth", access: "a", refresh: "r", expires: 1 });
    const payload = await encryptSecret(envWithKey(KEY_B64), credential);
    await expect(decryptSecret(envWithKey(KEY_B64), payload)).resolves.toBe(credential);
  });
});
