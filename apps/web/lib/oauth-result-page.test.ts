import { describe, expect, it } from "vitest";
import { oauthResultResponse } from "./oauth-result-page";

describe("oauthResultResponse", () => {
  it("renders a success page that notifies the opener and tries to close itself", async () => {
    const res = oauthResultResponse({
      origin: "http://localhost:3000",
      provider: "github",
      result: "ok",
    });
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("授权成功");
    expect(html).toContain("GitHub");
    expect(html).toContain("window.opener.postMessage");
    expect(html).toContain("zagent:oauth-result");
    expect(html).toContain('"result":"ok"');
    expect(html).toContain("window.close()");
    // 关不掉时的兜底回跳链接（同标签页直达也能回应用）。
    expect(html).toContain("/chat?settings=oauth&amp;oauth=ok&amp;provider=github");
  });

  it("escapes provider messages so they cannot break out of the inline script", async () => {
    const res = oauthResultResponse({
      origin: "http://localhost:3000",
      provider: "feishu",
      result: "error",
      message: "</script><script>alert(1)</script>",
    });
    const html = await res.text();
    expect(html).toContain("授权失败");
    expect(html).not.toContain("</script><script>alert(1)</script>");
    expect(html).toContain("\\u003c/script>");
  });
});
