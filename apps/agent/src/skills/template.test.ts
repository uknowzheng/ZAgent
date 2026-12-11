import { describe, expect, it } from "vitest";
import { interpolate, interpolateValue, isAllowedHost, resolvePath } from "./template.js";

describe("resolvePath", () => {
  const scope = {
    inputs: { city: "Kyoto", tags: ["a", "b"] },
    steps: { fetch: { status: 200, body: { temp: 21 } } },
  };

  it("resolves nested paths", () => {
    expect(resolvePath(scope, "inputs.city")).toBe("Kyoto");
    expect(resolvePath(scope, "steps.fetch.body.temp")).toBe(21);
  });

  it("resolves array indexes", () => {
    expect(resolvePath(scope, "inputs.tags.1")).toBe("b");
    expect(resolvePath(scope, "inputs.tags.9")).toBeUndefined();
  });

  it("returns undefined for missing segments", () => {
    expect(resolvePath(scope, "inputs.nope.deep")).toBeUndefined();
    expect(resolvePath(scope, "")).toBe(scope);
  });
});

describe("interpolate", () => {
  const scope = { inputs: { name: "Ada", count: 3 }, steps: { r: { ok: true } } };

  it("returns the raw value when the whole string is one placeholder", () => {
    expect(interpolate("{{inputs.count}}", scope)).toBe(3);
    expect(interpolate("{{steps.r}}", scope)).toEqual({ ok: true });
    expect(interpolate(" {{inputs.name}} ", scope)).toBe("Ada");
  });

  it("embeds values into surrounding text", () => {
    expect(interpolate("hi {{inputs.name}} x{{inputs.count}}", scope)).toBe("hi Ada x3");
    expect(interpolate("{{steps.r.ok}}!", scope)).toBe("true!");
  });

  it("stringifies objects embedded in text and blanks missing values", () => {
    expect(interpolate("data={{steps.r}}", scope)).toBe('data={"ok":true}');
    expect(interpolate("[{{inputs.missing}}]", scope)).toBe("[]");
  });

  it("leaves plain text untouched", () => {
    expect(interpolate("no placeholders", scope)).toBe("no placeholders");
  });
});

describe("interpolateValue", () => {
  it("walks nested objects and arrays", () => {
    const scope = { inputs: { id: 7 } };
    expect(
      interpolateValue(
        { a: "{{inputs.id}}", b: ["x{{inputs.id}}", { c: "{{inputs.id}}" }] },
        scope,
      ),
    ).toEqual({ a: 7, b: ["x7", { c: 7 }] });
  });

  it("passes non-strings through", () => {
    expect(interpolateValue(42, {})).toBe(42);
    expect(interpolateValue(null, {})).toBeNull();
    expect(interpolateValue(true, {})).toBe(true);
  });
});

describe("isAllowedHost", () => {
  it("allows exact matches and subdomains", () => {
    expect(isAllowedHost("api.example.com", ["api.example.com"])).toBe(true);
    expect(isAllowedHost("deep.api.example.com", ["example.com"])).toBe(true);
    expect(isAllowedHost("API.Example.COM", ["example.com"])).toBe(true);
    expect(isAllowedHost("api.example.com", [".example.com"])).toBe(true);
  });

  it("rejects lookalike domains and unrelated hosts", () => {
    expect(isAllowedHost("evil-example.com", ["example.com"])).toBe(false);
    expect(isAllowedHost("example.com.evil.com", ["example.com"])).toBe(false);
    expect(isAllowedHost("other.org", ["example.com"])).toBe(false);
    expect(isAllowedHost("example.com", [])).toBe(false);
  });
});
