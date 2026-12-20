import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep project instructions in the repository's root AGENTS.md only.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
