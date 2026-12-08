"use client";

import { createContext, use, useMemo } from "react";
import { landingPathLocale } from "@/lib/landing-locale-path";
import { createLandingDict } from "./dictionary";
import type { LandingDict, Locale } from "./types";

type LocaleContextValue = {
  locale: Locale;
  t: LandingDict;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

/**
 * The marketing site is published in Simplified Chinese only, so there is no
 * language to switch: the provider normalises whatever locale the request
 * resolved to onto the one dictionary and hands the copy down. The document's
 * `<html lang>` is set server-side by the root layout from the same locale.
 */
export function LocaleProvider({
  children,
  initialLocale = "zh-Hans",
}: {
  children: React.ReactNode;
  initialLocale?: Locale;
}) {
  const locale = landingPathLocale(initialLocale);
  const t = createLandingDict(locale);
  const value = useMemo(() => ({ locale, t }), [locale, t]);

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = use(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used within LocaleProvider");
  return ctx;
}

/** The marketing-site locale when rendered inside it, null elsewhere. */
export function useOptionalLocale(): Locale | null {
  return use(LocaleContext)?.locale ?? null;
}
