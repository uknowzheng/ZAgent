import { afterAll, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto";

const originalKey = process.env.TOKEN_ENC_KEY;

afterAll(() => {
  if (originalKey === undefined) delete process.env.TOKEN_ENC_KEY;
  else process.env.TOKEN_ENC_KEY = originalKey;
});

describe("encryptSecret / decryptSecret", () => {
  it("round-trips with a 32-byte base64 key", async () => {
    process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
    const payload = await encryptSecret('{"Authorization":"Bearer abc"}');
    expect(payload).not.toContain("Bearer");
    await expect(decryptSecret(payload)).resolves.toBe('{"Authorization":"Bearer abc"}');
  });

  it("produces different payloads for the same plaintext (random IV)", async () => {
    process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
    const a = await encryptSecret("same");
    const b = await encryptSecret("same");
    expect(a).not.toBe(b);
    await expect(decryptSecret(a)).resolves.toBe("same");
    await expect(decryptSecret(b)).resolves.toBe("same");
  });

  it("round-trips with a passphrase key (SHA-256 derived)", async () => {
    process.env.TOKEN_ENC_KEY = "dev-only-passphrase";
    const payload = await encryptSecret("headers-json");
    await expect(decryptSecret(payload)).resolves.toBe("headers-json");
  });

  it("rejects decryption with the wrong key", async () => {
    process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 1).toString("base64");
    const payload = await encryptSecret("top-secret");
    process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 2).toString("base64");
    await expect(decryptSecret(payload)).rejects.toThrow();
  });

  it("rejects tampered payloads", async () => {
    process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 3).toString("base64");
    const payload = await encryptSecret("integrity-check");
    const tampered = Buffer.from(payload, "base64");
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    await expect(decryptSecret(tampered.toString("base64"))).rejects.toThrow();
  });
});
