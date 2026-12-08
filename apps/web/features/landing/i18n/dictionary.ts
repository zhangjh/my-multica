import { createEnDict } from "./en";
import { createJaDict } from "./ja";
import { createKoDict } from "./ko";
import { createZhDict } from "./zh";
import {
  toLandingDictionaryLocale,
  type LandingDict,
  type LandingDictionaryLocale,
  type Locale,
} from "./types";

const dictionaryFactories: Record<
  LandingDictionaryLocale,
  () => LandingDict
> = {
  en: createEnDict,
  ja: createJaDict,
  ko: createKoDict,
  zh: createZhDict,
};

// The dictionaries are immutable once built (no call site assigns into one), so
// each isolate can build a locale once and share it. The page and the
// LocaleProvider both ask for the same locale on every render, and so does the
// home page's JSON-LD path.
const dictionaries = new Map<LandingDictionaryLocale, LandingDict>();

// Locales without their own landing copy (e.g. French) reuse another dictionary.
export function createLandingDict(locale: Locale): LandingDict {
  const key = toLandingDictionaryLocale(locale);
  let dict = dictionaries.get(key);
  if (!dict) {
    dict = dictionaryFactories[key]();
    dictionaries.set(key, dict);
  }
  return dict;
}
