import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Web 单元测试：只覆盖纯函数与加密往返，用 Node 环境。
 * 路径别名 `@/` 与 Next 的 tsconfig paths 保持一致由 vitest resolve 处理，
 * 测试文件直接使用相对路径导入 lib。
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts", "components/**/*.test.ts"],
  },
});
