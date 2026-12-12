/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pi-ai 内部用变量 specifier 动态 import node 内置模块，交给 Node 原生加载避免被 webpack 空上下文吞掉
  serverExternalPackages: ["@earendil-works/pi-ai"],
  // 允许 Playwright 用 127.0.0.1 访问 dev server（http://localhost 也行）
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
