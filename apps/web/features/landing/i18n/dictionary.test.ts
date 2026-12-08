// @vitest-environment node
import { describe, expect, it } from "vitest";
import { HERO_CARD_IDS } from "../site/demo/hero-demo";
import { createLandingDict } from "./dictionary";
import { toLandingDictionaryLocale } from "./types";

describe("createLandingDict", () => {
  it("serves the same Simplified Chinese copy for every locale", () => {
    const zh = createLandingDict("zh-Hans");
    for (const locale of ["en", "zh-Hant", "ko", "ja", "fr"] as const) {
      expect(toLandingDictionaryLocale(locale)).toBe("zh");
      expect(createLandingDict(locale)).toBe(zh);
    }
  });

  it("builds the dictionary once per isolate", () => {
    expect(createLandingDict("zh-Hans")).toBe(createLandingDict("zh-Hans"));
  });

  it("gives every hero card a title", () => {
    const t = createLandingDict("zh-Hans");
    for (const key of ["ship", "triage", "checks"] as const) {
      expect(Object.keys(t.demo.hero[key].cards).sort()).toEqual([...new Set(HERO_CARD_IDS[key])].sort());
    }
  });

  it("carries Chinese copy where the page shows text", () => {
    const t = createLandingDict("zh-Hans");
    expect(t.meta.home.title).toMatch(/[\u4e00-\u9fff]/);
    expect(t.home.hero.headline).toMatch(/[\u4e00-\u9fff]/);
    expect(t.site.nav.resources).toMatch(/[\u4e00-\u9fff]/);
    expect(t.site.cta.title).toMatch(/[\u4e00-\u9fff]/);
    expect(t.faq.items.length).toBeGreaterThan(0);
  });
});
