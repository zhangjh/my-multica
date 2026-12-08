import type { SupportedLocale } from "@multica/core/i18n";

/*
 * The marketing site is published in Simplified Chinese only: every page lives
 * on its unprefixed URL (`/`, `/download`, `/usecases/:slug`).
 *
 * It used to be translated into English (at the root), Korean and Japanese
 * (under `/ko` and `/ja`), with Simplified Chinese under `/zh`. Those prefixes
 * are now retired: `splitRetiredLocale` recognises them so the middleware can
 * 301 old bookmarks, inbound links and search results to the unprefixed page
 * instead of 404ing them. The prefixes stay reserved as workspace slugs, so the
 * redirect never fires for a workspace that happens to own one.
 */

/** The site's only language. */
export type LandingPathLocale = "zh-Hans";

/** `hreflang` value (BCP 47) for the site's URL. */
export const HREFLANG: Record<LandingPathLocale, string> = { "zh-Hans": "zh-Hans" };

/** First path segments served by `app/(landing)`, besides the root. */
export const LANDING_ROUTES: ReadonlySet<string> = new Set([
  "about",
  "blog",
  "careers",
  "changelog",
  "contact-sales",
  "customers",
  "download",
  "homepage",
  "licensing",
  "press",
  "pricing",
  "privacy",
  "product",
  "security",
  "solutions",
  "usecases",
]);

/**
 * Language prefixes the site used to serve before it became Chinese-only.
 * `/zh` used to be Chinese and `/ko`, `/ja` Korean and Japanese; all three now
 * redirect to the unprefixed page.
 */
export const RETIRED_LOCALE_PREFIXES: ReadonlySet<string> = new Set(["zh", "ko", "ja"]);

function firstSegment(pathname: string): string {
  return pathname.split("/")[1] ?? "";
}

/** Whether an unprefixed path is a marketing page. */
export function isLandingPath(pathname: string): boolean {
  return pathname === "/" || LANDING_ROUTES.has(firstSegment(pathname));
}

/**
 * The page a retired language-prefixed URL pointed at (`/zh/download` →
 * `/download`). Null when the path has no retired prefix or the rest is not a
 * marketing page, so a workspace slug that shadows one is left alone.
 */
export function splitRetiredLocale(pathname: string): { path: string } | null {
  const prefix = firstSegment(pathname);
  if (!RETIRED_LOCALE_PREFIXES.has(prefix)) return null;
  const path = pathname.slice(prefix.length + 1) || "/";
  return isLandingPath(path) ? { path } : null;
}

/** The marketing site's language — Simplified Chinese, whatever locale is asked for. */
export function landingPathLocale(_locale: SupportedLocale): LandingPathLocale {
  return "zh-Hans";
}

/**
 * An internal href in `locale`'s URL space. The site has a single language and
 * no prefixes, so every internal href is already final.
 */
export function localizeHref(_locale: SupportedLocale, href: string): string {
  return href;
}

/** The page path behind a marketing URL, with a retired language prefix removed. */
export function stripLandingLocale(pathname: string): string {
  return splitRetiredLocale(pathname)?.path ?? pathname;
}

/** Every language's URL for a page. There is one, so `hreflang` is a single entry. */
export function landingAlternates(path: string, origin = ""): Record<string, string> {
  return { [HREFLANG["zh-Hans"]]: origin + path };
}
