import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    // "1" shows the "Demo: all data is fake and resets" note. On by default for Vercel builds
    // (Vercel sets VERCEL=1 at build time); set STRIDE_DEMO_NOTE=0 there to hide it.
    STRIDE_DEMO_NOTE: process.env.STRIDE_DEMO_NOTE ?? (process.env.VERCEL ? "1" : "0"),
  },
};

export default nextConfig;
