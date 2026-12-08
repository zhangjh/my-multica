import type { NextConfig } from "next";
import { config } from "dotenv";
import { resolve } from "path";
import {
  resolveDevDocsUrl,
  resolveDevRemoteApiUrl,
  resolveDocsUrl,
  resolveRemoteApiUrl,
} from "./config/runtime-urls";
import { LANDING_ROUTES } from "./lib/landing-locale-path";
import { createMDX } from "fumadocs-mdx/next";

// Load root .env so local next.config.ts rewrites see REMOTE_API_URL / DOCS_URL.
// Production requests use proxy.ts runtime rewrites, which read process.env
// when the Next.js server runs instead of baking these URLs at build time.
config({ path: resolve(__dirname, "../../.env") });

// `next dev` falls back to the conventional localhost upstreams; builds use
// the strict resolvers so prebuilt images keep unset upstreams unproxied.
const isDev = process.env.NODE_ENV === "development";
const remoteApiUrl = isDev
  ? resolveDevRemoteApiUrl(process.env)
  : resolveRemoteApiUrl(process.env);
const docsUrl = isDev
  ? resolveDevDocsUrl(process.env)
  : resolveDocsUrl(process.env);

// Parse hostnames from CORS_ALLOWED_ORIGINS so that Next.js dev server
// allows cross-origin HMR / webpack requests (e.g. from Tailscale IPs).
const allowedDevOrigins = process.env.CORS_ALLOWED_ORIGINS
  ? process.env.CORS_ALLOWED_ORIGINS.split(",")
      .map((origin) => {
        try {
          return new URL(origin.trim()).host;
        } catch {
          return origin.trim();
        }
      })
      .filter(Boolean)
  : undefined;

// Marketing pages are anonymous and identical for every visitor of the same
// URL — the site is published in Simplified Chinese only, so the language is
// not even part of the URL (`/`, `/download`). Anything personalized happens in
// the client after hydration. Marking them cacheable lets Cloudflare serve them
// from the edge without invoking the Worker at all.
//
// Without this every view re-renders ~370 KB of HTML inside the Worker, which
// costs ~600 ms of CPU against the Workers Free plan's 10 ms per-request
// budget and surfaces as "Error 1102 Worker exceeded CPU time limit". App
// routes are deliberately absent from this list and keep Next's
// `private, no-store`, so session-scoped pages are never shared between
// visitors.
const MARKETING_CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400";

// Cloudflare refuses to cache any response whose `Vary` lists a value other
// than `Accept-Encoding` — it bypasses the cache entirely, so the Cache Rule
// never gets to apply and the Worker keeps rendering every view. Next marks
// every App Router page with its RSC variants (`rsc`,
// `next-router-state-tree`, …), which is exactly that case. Collapsing `Vary`
// to the encoding is safe here because RSC requests are told apart by their own
// `?_rsc=` URL and by the `RSC` header, which the edge cache rule excludes.
const MARKETING_HEADERS = [
  { key: "Cache-Control", value: MARKETING_CACHE_CONTROL },
  { key: "Vary", value: "Accept-Encoding" },
];

function marketingCacheSources(): string[] {
  const sources = new Set<string>(["/"]);
  for (const route of LANDING_ROUTES) {
    sources.add(`/${route}`);
    sources.add(`/${route}/:path*`);
  }
  return [...sources];
}

const nextConfig: NextConfig = {
  ...(process.env.STANDALONE === "true" ? { output: "standalone" as const } : {}),
  // Otherwise `next dev` writes a generic apps/web/AGENTS.md; agent guidance
  // lives in the root AGENTS.md.
  agentRules: false,
  transpilePackages: ["@multica/core", "@multica/ui", "@multica/views", "@multica/ee"],
  experimental: {
    // Workspace pages are client components over TanStack Query, so a route's
    // RSC payload is the same on every visit. Reusing a visited or prefetched
    // one for 30s lets a click (an Inbox notification, back to an issue just
    // read) render without a server round trip first (MUL-9538).
    staleTimes: { dynamic: 30 },
  },
  ...(allowedDevOrigins && allowedDevOrigins.length > 0
    ? { allowedDevOrigins }
    : {}),
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 80, 85],
    // Cloudflare Workers (@opennextjs/cloudflare) has no sharp-based image
    // optimizer; `unoptimized` keeps /_next/image serving the original bytes
    // and drops the IMAGES binding requirement. Only applied for the
    // Cloudflare build target so the self-host Node image keeps resizing.
    ...(process.env.DEPLOY_TARGET === "cloudflare"
      ? { unoptimized: true }
      : {}),
    localPatterns: [
      { pathname: "/images/**", search: "" },
      { pathname: "/usecases/**", search: "" },
    ],
  },
  async headers() {
    return marketingCacheSources().map((source) => ({
      source,
      headers: MARKETING_HEADERS,
    }));
  },
  async rewrites() {
    return {
      // Run before file-system routes so /docs isn't shadowed by the
      // [workspaceSlug] dynamic segment.
      beforeFiles: docsUrl
        ? [
            {
              source: "/docs",
              destination: `${docsUrl}/docs`,
            },
            {
              source: "/docs/:path*",
              destination: `${docsUrl}/docs/:path*`,
            },
          ]
        : [],
      afterFiles: remoteApiUrl
        ? [
            {
              source: "/v1/:path*",
              destination: `${remoteApiUrl}/v1/:path*`,
            },
            {
              source: "/api/:path*",
              destination: `${remoteApiUrl}/api/:path*`,
            },
            {
              source: "/ws",
              destination: `${remoteApiUrl}/ws`,
            },
            {
              source: "/collab",
              destination: `${remoteApiUrl}/collab`,
            },
            {
              source: "/health",
              destination: `${remoteApiUrl}/health`,
            },
            {
              source: "/auth/:path*",
              destination: `${remoteApiUrl}/auth/:path*`,
            },
          ]
        : [],
      fallback: [],
    };
  },
};

const withMDX = createMDX();

export default withMDX(nextConfig);
