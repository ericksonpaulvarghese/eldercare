import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@eldercare/shared"],
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};

export default nextConfig;
