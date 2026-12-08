import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { buildAiVisitRecord, reportAiVisit, type AiVisitFormat } from "@multica/core/ai-traffic";
import { LOCALE_COOKIE, type SupportedLocale } from "@multica/core/i18n";
import {
  MULTICA_LOCALE_HEADER,
  resolveLocaleFromSignals,
} from "./lib/locale-routing";
import {
  isLandingPath,
  splitRetiredLocale,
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
  return NextResponse.next({ request: { headers } });
}

// Kept as the classic `middleware.ts` (edge runtime) instead of Next 16's
// `proxy.ts` (nodejs runtime) so the Cloudflare Workers deployment
// (@opennextjs/cloudflare) can run it: the adapter only supports edge
// middleware and errors on node runtime proxies (opennextjs/opennextjs-
// cloudflare#1082). Routing behavior matches the official implementation.
//
// The marketing site is published in Simplified Chinese on unprefixed URLs
// (`/`, `/download`). It used to have one URL per language — English at the
// root, Chinese under /zh, Korean under /ko, Japanese under /ja — so those
// prefixes now only ever mark a retired URL. Returns null for paths that are
// not marketing pages.
function routeLandingLocale(
  req: NextRequest,
  hasSession: boolean,
  lastSlug: string | undefined,
): NextResponse | null {
  const { pathname } = req.nextUrl;
  const retired = splitRetiredLocale(pathname);
  if (retired) {
    // A workspace that took a language prefix as its slug before the prefix
    // was reserved keeps its bare root for its members.
    if (retired.path === "/" && hasSession && lastSlug === pathname.slice(1)) return null;
    const url = req.nextUrl.clone();
    url.pathname = retired.path;
    return NextResponse.redirect(url, 301);
  }
  if (!isLandingPath(pathname)) return null;

  // Every marketing page is Chinese, whatever language the visitor's cookie or
  // browser asks for; the header is what the RSC layouts read.
  return nextWithLocale(req, "zh-Hans");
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

  // --- Root path: the app's front door, not the marketing home page ---
  //
  // The marketing home page renders ~370 KB of HTML (262 inline SVGs) on every
  // view. Measured against the Workers Free plan that is ~600 ms of CPU per
  // request, against a 10 ms budget, so it surfaced as "Error 1102" whenever it
  // was not served from cache. Every other marketing page stays well inside the
  // budget, so only the root moves: it sends visitors into the app — their last
  // workspace when the cookies tell us, the login page otherwise — and the other
  // marketing routes (/about, /download, …) remain reachable at their own URLs.
  // The official marketing host is exempt: it keeps serving its public home page.
  if (pathname === "/" && !isOfficialMarketingHost(req.nextUrl.hostname)) {
    const url = req.nextUrl.clone();
    url.pathname = hasSession && lastSlug ? `/${lastSlug}/issues` : "/login";
    url.search = "";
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
