import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const revision = process.env.VERCEL_GIT_COMMIT_SHA ?? String(Date.now());

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  // App shell routes are client-rendered, so precaching them makes the whole app work offline.
  additionalPrecacheEntries: ["/", "/login", "/settings", "/stats", "/offline"].map((url) => ({ url, revision })),
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default withSerwist(nextConfig);
