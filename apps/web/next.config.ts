import type { NextConfig } from "next";
import { createRequire } from "node:module";
import createNextIntlPlugin from "next-intl/plugin";
import { readFileSync } from "fs";
import { join } from "path";

const withNextIntl = createNextIntlPlugin();

// Read version from root package.json
const rootPkg = JSON.parse(
  readFileSync(join(__dirname, "../../package.json"), "utf-8"),
);

// API URL configuration
// - For local dev (default): http://localhost:3001
// - For Docker/custom: set API_URL env variable
// - Can use absolute URL (with protocol) or relative path
const apiUrl = process.env.API_URL || "http://localhost:3001";
const API_DESTINATION = apiUrl.endsWith('/api')
  ? `${apiUrl}/:path*` 
  : `${apiUrl}/api/:path*`;

// A local frontend can proxy HTTP to a remote collector. Its WebSocket must
// use that host too, rather than silently trying the developer's own machine.
let devWsHost = "";
if (process.env.NODE_ENV === "development" && process.env.API_URL) {
  try {
    const hostname = new URL(apiUrl).hostname;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) devWsHost = hostname;
  } catch {
    // Relative API paths continue to use the browser's host.
  }
}

// Base Next.js config
const nextConfig: NextConfig = {
  // Allow access from the LAN IP in dev mode (Next.js blocks cross-origin
  // dev resources by default, which breaks browser loading via the board's IP)
  allowedDevOrigins: [process.env.DEV_HOST || '192.168.1.160'],
  reactStrictMode: true,
  devIndicators: false,
  images: {
    localPatterns: [
      { pathname: "/**", search: "" },
      // The page logo uses a version query to refresh cached fork branding.
      { pathname: "/logo.png" },
    ],
  },
  output: 'standalone',
  outputFileTracingRoot: join(__dirname, '../..'),
  env: {
    NEXT_PUBLIC_APP_VERSION: rootPkg.version || "0.0.0",
    // NOTE: NEXT_PUBLIC_WS_PORT is a build-time variable baked into the JS bundle.
    // At runtime (e.g. Docker), use WS_EXTERNAL_PORT env var instead — it is written
    // into runtime-config.js by docker-start.sh and read via window.__RUNTIME_CONFIG__.
    NEXT_PUBLIC_WS_PORT: process.env.NEXT_PUBLIC_WS_PORT || "3002",
    NEXT_PUBLIC_WS_HOST: process.env.NEXT_PUBLIC_WS_HOST || devWsHost,
  },
  // Turbopack configuration (formerly experimental.turbopack)
  turbopack: {
    // Enable filesystem caching for faster rebuilds
    resolveAlias: {
      // Handle any Node.js native module imports in client code
    },
  },
  async rewrites() {
    return [
      {
        source: "/manifest.json",
        destination: "/manifest.webmanifest",
      },
      {
        source: "/api/:path*",
        destination: API_DESTINATION,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=0, must-revalidate",
          },
          {
            key: "Service-Worker-Allowed",
            value: "/",
          },
        ],
      },
      {
        // runtime-config.js is rewritten at container start with the real
        // external ports / URLs (docker-start.sh). It must never be cached or
        // the browser keeps using the stale build-time default, ignoring
        // WS_EXTERNAL_PORT / API_EXTERNAL_PORT. See issue #61.
        source: "/runtime-config.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate",
          },
        ],
      },
    ];
  },
};

// Apply PWA in production only
// Note: PWA plugin uses webpack, so we need to use --webpack flag for production builds
let finalConfig = withNextIntl(nextConfig);

if (process.env.NODE_ENV === "production") {
  try {
    const withPWA = createRequire(import.meta.url)("@ducanh2912/next-pwa");
    finalConfig = withPWA({
      dest: "public",
      register: true,
      skipWaiting: true,
      disable: false,
      // Never precache runtime-config.js — it is rewritten at container start
      // with the real ports/URLs and must always be fetched fresh (issue #61).
      buildExcludes: [/middleware-manifest.json$/, /runtime-config\.js$/],
    })(finalConfig);
  } catch {
    // PWA not available, use base config
  }
}

export default finalConfig;
