import { createZhDict } from "./zh";
import type { LandingDict, LandingDictionaryLocale, Locale } from "./types";

// The marketing site is published in Simplified Chinese only, so there is one
// dictionary and every locale reads it.
const dictionaryFactories: Record<LandingDictionaryLocale, () => LandingDict> = {
  zh: createZhDict,
};

// The dictionary is immutable once built (no call site assigns into it), so
// each isolate can build it once and share it. The page and the LocaleProvider
// both ask for it on every render, and so does the home page's JSON-LD path.
let cached: LandingDict | undefined;

export function createLandingDict(_locale: Locale): LandingDict {
  cached ??= dictionaryFactories.zh();
  return cached;
}
