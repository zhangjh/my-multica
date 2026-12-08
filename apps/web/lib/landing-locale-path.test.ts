import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isReservedSlug } from "@multica/core/paths";
import {
  LANDING_ROUTES,
  RETIRED_LOCALE_PREFIXES,
  landingAlternates,
  landingPathLocale,
  localizeHref,
  splitRetiredLocale,
  stripLandingLocale,
} from "./landing-locale-path";

describe("landing locale paths", () => {
  it("lists every route under app/(landing)", () => {
    const dir = join(__dirname, "../app/(landing)");
    const routes = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect([...LANDING_ROUTES].sort()).toEqual(routes.sort());
  });

  it("keeps every retired prefix reserved as a workspace slug", () => {
    for (const prefix of RETIRED_LOCALE_PREFIXES) expect(isReservedSlug(prefix)).toBe(true);
  });

  it("redirects retired language URLs to the page they now live on", () => {
    expect(splitRetiredLocale("/zh")).toEqual({ path: "/" });
    expect(splitRetiredLocale("/ko/download")).toEqual({ path: "/download" });
    expect(splitRetiredLocale("/ja/usecases/auto-data-analysis")).toEqual({
      path: "/usecases/auto-data-analysis",
    });
  });

  it("leaves app and unprefixed URLs alone", () => {
    expect(splitRetiredLocale("/download")).toBeNull();
    expect(splitRetiredLocale("/zh/issues")).toBeNull();
    expect(splitRetiredLocale("/zhong/download")).toBeNull();
    expect(stripLandingLocale("/acme/issues")).toBe("/acme/issues");
    expect(stripLandingLocale("/zh/about")).toBe("/about");
  });

  it("renders the site in Simplified Chinese for every locale", () => {
    for (const locale of ["en", "zh-Hans", "zh-Hant", "ko", "ja", "fr"] as const) {
      expect(landingPathLocale(locale)).toBe("zh-Hans");
    }
  });

  it("leaves internal links unprefixed", () => {
    expect(localizeHref("zh-Hans", "/")).toBe("/");
    expect(localizeHref("zh-Hans", "/download?started=mac#top")).toBe("/download?started=mac#top");
    expect(localizeHref("ko", "/usecases/x")).toBe("/usecases/x");
    expect(localizeHref("ja", "/login")).toBe("/login");
    expect(localizeHref("ja", "/docs/ja")).toBe("/docs/ja");
    expect(localizeHref("ja", "https://github.com/multica-ai/multica")).toBe("https://github.com/multica-ai/multica");
  });

  it("declares one language, pointing at the page's own URL", () => {
    expect(landingAlternates("/", "https://www.multica.ai")).toEqual({
      "zh-Hans": "https://www.multica.ai/",
    });
    expect(landingAlternates("/download")).toEqual({ "zh-Hans": "/download" });
  });
});
