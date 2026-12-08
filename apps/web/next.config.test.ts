// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { hasLocalMatch } from "next/dist/shared/lib/match-local-pattern";

vi.mock("dotenv", () => ({ config: vi.fn() }));
vi.mock("fumadocs-mdx/next", () => ({
  createMDX: () => (config: unknown) => config,
}));

import nextConfig from "./next.config";

describe("image optimization paths", () => {
  it.each([
    "/uploads/workspaces/workspace/attachment.png",
    "/api/attachments/attachment/download",
    "/api/attachments/attachment/signed-download?exp=1&sig=signature",
    "/images/hero.png?url=/uploads/workspaces/workspace/attachment.png",
  ])("rejects private or unexpected sources: %s", (url) => {
    expect(hasLocalMatch(nextConfig.images?.localPatterns, url)).toBe(false);
  });

  it.each(["/images/hero.png", "/usecases/team/screenshot.webp"])(
    "keeps landing images available: %s",
    (url) => {
      expect(hasLocalMatch(nextConfig.images?.localPatterns, url)).toBe(true);
    },
  );
});

describe("edge cache headers", () => {
  const headerRoutes = () => nextConfig.headers?.() ?? Promise.resolve([]);

  // A marketing page is anonymous and its language is in the URL, so the edge
  // may serve it without invoking the Worker. That is what keeps the site
  // inside the Workers Free plan's 10 ms CPU budget.
  it("marks marketing pages in every language as cacheable", async () => {
    const sources = (await headerRoutes()).map((route) => route.source);

    for (const source of ["/", "/about", "/zh", "/zh/download", "/ko", "/ja/usecases/:path*"]) {
      expect(sources).toContain(source);
    }
  });

  it("keeps app routes on Next's private, no-store default", async () => {
    const sources = (await headerRoutes()).map((route) => route.source);

    for (const source of ["/login", "/acme/issues", "/zh/issues", "/:workspaceSlug", "/api/:path*"]) {
      expect(sources).not.toContain(source);
    }
  });

  it("sets one hour of edge cache with a stale window", async () => {
    const rule = (await headerRoutes()).find((route) => route.source === "/zh");

    expect(rule?.headers).toEqual([
      { key: "Cache-Control", value: "public, s-maxage=3600, stale-while-revalidate=86400" },
    ]);
  });
});
