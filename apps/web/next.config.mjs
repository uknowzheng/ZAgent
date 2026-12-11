/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 允许 Playwright 用 127.0.0.1 访问 dev server（http://localhost 也行）
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
