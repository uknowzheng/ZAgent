import { describe, expect, it } from "vitest";
import { skillManifestSchema } from "./skill-schema.js";

const validManifest = {
  name: "fetch-weather",
  version: 1,
  inputs: { city: { type: "string", required: true } },
  steps: [
    {
      id: "fetch",
      type: "http",
      method: "GET",
      url: "https://api.example.com/weather?city={{inputs.city}}",
      allowDomain: ["api.example.com"],
    },
    {
      id: "summarize",
      type: "llm",
      prompt: "Summarize: {{steps.fetch}}",
    },
    {
      id: "show",
      type: "output",
      from: "steps.summarize",
    },
  ],
};

describe("skillManifestSchema", () => {
  it("accepts a valid manifest", () => {
    const parsed = skillManifestSchema.parse(validManifest);
    expect(parsed.name).toBe("fetch-weather");
    expect(parsed.steps).toHaveLength(3);
  });

  it("applies defaults for version and inputs", () => {
    const parsed = skillManifestSchema.parse({
      name: "minimal",
      steps: [{ id: "out", type: "output", from: "inputs" }],
    });
    expect(parsed.version).toBe(1);
    expect(parsed.inputs).toEqual({});
  });

  it("rejects uppercase / invalid names", () => {
    const result = skillManifestSchema.safeParse({ ...validManifest, name: "FetchWeather" });
    expect(result.success).toBe(false);
  });

  it("rejects empty steps", () => {
    const result = skillManifestSchema.safeParse({ name: "empty", steps: [] });
    expect(result.success).toBe(false);
  });

  it("rejects duplicate step ids", () => {
    const result = skillManifestSchema.safeParse({
      name: "dup",
      steps: [
        { id: "a", type: "output", from: "inputs" },
        { id: "a", type: "output", from: "steps.a" },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("duplicate step id"))).toBe(
        true,
      );
    }
  });

  it("rejects http step without allowDomain", () => {
    const result = skillManifestSchema.safeParse({
      name: "no-allow",
      steps: [{ id: "h", type: "http", method: "GET", url: "https://x.example.com" }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects output step without from", () => {
    const result = skillManifestSchema.safeParse({
      name: "no-from",
      steps: [{ id: "o", type: "output" }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects unknown step type", () => {
    const result = skillManifestSchema.safeParse({
      name: "unknown-step",
      steps: [{ id: "x", type: "shell", command: "ls" }],
    });
    expect(result.success).toBe(false);
  });
});
