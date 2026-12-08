import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { buildAiVisitRecord, reportAiVisit, type AiVisitFormat } from "@multica/core/ai-traffic";
import { LOCALE_COOKIE, type SupportedLocale } from "@multica/core/i18n";
import {
  isSupportedLocale,
  MULTICA_LOCALE_HEADER,
  resolveLocaleFromSignals,
} from "./lib/locale-routing";
import {
  isLandingPath,
  landingPathLocale,
  localizeHref,
  splitLandingLocale,
  stripLandingLocale,
} from "./lib/landing-locale-path";
import { runtimeRewriteDestination } from "./config/runtime-urls";
import { isOfficialMarketingHost } from "./lib/public-host";

// Old workspace-scoped route segments that existed before the URL refactor
// (pre-#1131). Any URL with these as the FIRST segment is a legacy URL that
// needs to be rewritten to /{slug}/{route}/... so old bookmarks, deep links,
// and post-revert-and-reapply users don't hit 404.
const LEGACY_ROUTE_SEGMENTS = new Set([
  "issues",
  "projects",
  "agents",
  "squads",
  "inbox",
  "my-issues",
  "autopilots",
  "runtimes",
  "skills",
  "settings",
  "usage",
]);

function resolveLocale(req: NextRequest): SupportedLocale {
  return resolveLocaleFromSignals({
    cookieLocale: req.cookies.get(LOCALE_COOKIE)?.value,
    acceptLanguage: req.headers.get("accept-language"),
  });
}

// Forward the resolved locale to RSC layouts via the `x-multica-locale`
// request header. layout.tsx reads it through `await headers()`. The
// `request: { headers }` form is what makes the header land on the upstream
// request — without it the value would only sit on the response.
function nextWithLocale(req: NextRequest, locale = resolveLocale(req)): NextResponse {
  const headers = new Headers(req.headers);
  headers.set(MULTICA_LOCALE_HEADER, locale);
  const response = NextResponse.next({ request: { headers } });
  return isLandingPath(req.nextUrl.pathname) ? withEdgeCache(response, req) : response;
}

/**
 * Let Cloudflare cache a rendered marketing page at the edge.
 *
 * Without this the response carries Next's `private, no-store`, so the Worker
 * re-renders the whole React tree on every view — 370 KB of HTML and ~600 ms of
 * CPU for the home page, against the Free plan's 10 ms per-request budget, which
 * is what surfaces as "Error 1102 Worker exceeded CPU time limit". A marketing
 * page is anonymous and identical for every visitor of the same URL, so caching
 * it costs nothing in correctness: the locale is in the URL (`/`, `/zh`, `/ko`,
 * `/ja`) rather than only in a cookie, and anything personalized happens in the
 * client after hydration.
 *
 * App routes deliberately keep `private, no-store` — they carry session-scoped
 * data and must never be shared between visitors.
 */
function withEdgeCache(response: NextResponse, req: NextRequest): NextResponse {
  if (req.method === "GET") {
    response.headers.set(
      "Cache-Control",
      "public, s-maxage=3600, stale-while-revalidate=86400",
    );
  }
  return response;
}

// Kept as the classic `middleware.ts` (edge runtime) instead of Next 16's
// `proxy.ts` (nodejs runtime) so the Cloudflare Workers deployment
// (@opennextjs/cloudflare) can run it: the adapter only supports edge
// middleware and errors on node runtime proxies (opennextjs/opennextjs-
// cloudflare#1082). Routing behavior matches the official implementation.
// The marketing site has one URL per language: English at the root, the
// others under /zh, /ko and /ja (lib/landing-locale-path). Returns null for
// paths that are not marketing pages.
function routeLandingLocale(
  req: NextRequest,
  hasSession: boolean,
  lastSlug: string | undefined,
): NextResponse | null {
  const { pathname } = req.nextUrl;
  const prefixed = splitLandingLocale(pathname);
  if (prefixed) {
    // A workspace that took a language prefix as its slug before the prefix
    // was reserved keeps its bare root for its members.
    if (prefixed.path === "/" && hasSession && lastSlug === pathname.slice(1)) return null;
    const url = req.nextUrl.clone();
    url.pathname = prefixed.path;
    const headers = new Headers(req.headers);
    headers.set(MULTICA_LOCALE_HEADER, prefixed.locale);
    // `splitLandingLocale` only returns a prefix when the rest is a marketing
    // page, so this rewrite never covers an app route.
    return withEdgeCache(NextResponse.rewrite(url, { request: { headers } }), req);
  }
  if (!isLandingPath(pathname)) return null;

  // A remembered language choice goes to that language's URL. Without one the
  // root URL stays English — the same page crawlers index — and the page
  // offers the browser's language rather than switching to it.
  const cookie = req.cookies.get(LOCALE_COOKIE)?.value ?? null;
  const chosen = isSupportedLocale(cookie) ? landingPathLocale(cookie) : "en";
  if (chosen !== "en") {
    const url = req.nextUrl.clone();
    url.pathname = localizeHref(chosen, pathname);
    return NextResponse.redirect(url);
  }
  const resolved = resolveLocale(req);
  return nextWithLocale(req, landingPathLocale(resolved) === "en" ? resolved : "en");
}

/** Root files AI crawlers read; they pass through untouched and are only observed. */
const CRAWLER_FILES: Readonly<Record<string, AiVisitFormat>> = {
  "/llms.txt": "markdown",
  "/robots.txt": "text",
};

// AI visits to the public site, recorded on the official host only so
// self-hosted instances stay quiet; retained in PostHog when configured. `/docs` is logged by the docs app.
// `next start` reports its own bind address as `nextUrl.hostname`, so the
// Host header decides; a spoofed one can only add a log line.
function recordAiVisit(req: NextRequest, response: NextResponse, event?: NextFetchEvent) {
  const { pathname } = req.nextUrl;
  const host = req.headers.get("host")?.replace(/:\d+$/, "") ?? req.nextUrl.hostname;
  if (!isOfficialMarketingHost(host)) return;
  const format = CRAWLER_FILES[pathname] ?? (isLandingPath(stripLandingLocale(pathname)) ? "html" : null);
  if (!format) return;
  reportAiVisit(
    buildAiVisitRecord({
      app: "web",
      method: req.method,
      pathname,
      headers: req.headers,
      format,
      status: response.headers.has("location") ? response.status : null,
    }),
    { env: process.env, waitUntil: event && ((promise) => event.waitUntil(promise)) },
  );
}

// Next.js 16 names this `proxy`; kept as `middleware` for edge/Cloudflare.
// API surface (NextRequest / NextResponse / cookies / matcher) is identical.
export function middleware(req: NextRequest, event?: NextFetchEvent) {
  const { pathname } = req.nextUrl;
  const runtimeDestination = runtimeRewriteDestination(pathname, process.env);
  if (runtimeDestination) {
    const url = new URL(runtimeDestination);
    url.search = req.nextUrl.search;
    return NextResponse.rewrite(url);
  }

  const response = CRAWLER_FILES[pathname] ? NextResponse.next() : routeRequest(req);
  recordAiVisit(req, response, event);
  return response;
}

function routeRequest(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has("multica_logged_in");
  const lastSlug = req.cookies.get("last_workspace_slug")?.value;

  // --- Legacy URL redirect: /issues/... → /{slug}/issues/... ---
  // Old bookmarks and clients that hit us before the slug migration would
  // otherwise 404 since the route moved under [workspaceSlug].
  const firstSegment = pathname.split("/")[1] ?? "";
  if (LEGACY_ROUTE_SEGMENTS.has(firstSegment)) {
    const url = req.nextUrl.clone();

    if (!hasSession) {
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }

    if (lastSlug) {
      // Preserve deep-link path + query: /issues/abc → /{lastSlug}/issues/abc
      url.pathname = `/${lastSlug}${pathname}`;
      return NextResponse.redirect(url);
    }

    // Logged-in but no cookie yet (never opened a workspace, or the cookie was
    // cleared). Root is the wrong destination: the root-path rule below leaves
    // `/` on the public site for the official marketing hosts even with a
    // session, so bouncing there dead-ends on the landing page instead of
    // reaching the app. /login already resolves an authenticated visitor
    // against their workspace list — including pending invitations and the
    // no-workspace-yet case — and replaces to the right destination. Deep-link
    // path and query are dropped rather than passed as `next`: they are legacy
    // segments themselves, so feeding one back would land here again.
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // --- Root path: redirect logged-in users to their last workspace ---
  // The official cloud host also serves the public marketing site. Visiting
  // https://multica.ai/ must remain a public-site navigation even when a local
  // desktop/runtime session has fresh auth cookies; explicit app routes such
  // as /acme/issues and legacy /issues still route to the workspace app.
  if (
    pathname === "/" &&
    hasSession &&
    lastSlug &&
    !isOfficialMarketingHost(req.nextUrl.hostname)
  ) {
    const url = req.nextUrl.clone();
    url.pathname = `/${lastSlug}/issues`;
    return NextResponse.redirect(url);
  }

  const landing = routeLandingLocale(req, hasSession, lastSlug);
  if (landing) return landing;

  // --- Default: forward locale header to RSC, no redirect/rewrite ---
  // Covers logged-out root path, /login, /:slug/*, and everything else.
  return nextWithLocale(req);
}

export const config = {
  // i18n header must land on every page request, so we use the standard
  // negative-lookahead pattern from Next's i18n guide, plus explicit runtime
  // proxy routes whose upstream origins are resolved from process.env at
  // request time instead of being baked into next.config.js at build time.
  matcher: [
    "/v1/:path*",
    // Uploads stream through an App Router handler instead of Proxy's body clone.
    "/api",
    "/api/((?!upload-file(?:/|$)).*)",
    "/auth/:path*",
    "/docs/:path*",
    "/ws",
    "/collab",
    "/llms.txt",
    "/robots.txt",
    "/((?!api|v1|_next/static|_next/image|favicon.ico|.*\\.).*)",
  ],
};
