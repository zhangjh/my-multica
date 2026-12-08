// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseInlineLinks } from "./inline-links";
import { createLandingDict } from "../i18n/dictionary";

describe("parseInlineLinks", () => {
  it("returns plain text untouched", () => {
    expect(parseInlineLinks("No links here.")).toEqual([
      { type: "text", text: "No links here." },
    ]);
  });

  it("splits links at any position in the sentence", () => {
    expect(
      parseInlineLinks("See [Licensing](/licensing) or [Discord](https://x.y)."),
    ).toEqual([
      { type: "text", text: "See " },
      { type: "link", label: "Licensing", href: "/licensing" },
      { type: "text", text: " or " },
      { type: "link", label: "Discord", href: "https://x.y" },
      { type: "text", text: "." },
    ]);
    expect(parseInlineLinks("[授权说明](/licensing)里写清楚了。")).toEqual([
      { type: "link", label: "授权说明", href: "/licensing" },
      { type: "text", text: "里写清楚了。" },
    ]);
  });
});

describe("trust pages copy", () => {
  const t = createLandingDict("zh-Hans");

  it("links the privacy consent to the privacy policy", () => {
    expect(t.contactSales.consent.privacyLinkHref).toBe("/privacy");
  });

  it("keeps the placeholder legal entity out of the copy", () => {
    expect(JSON.stringify(t)).not.toContain("Multica, Inc");
  });

  it("links licensing from the FAQ", () => {
    expect(t.faq.items.some((i) => i.answer.includes("](/licensing)"))).toBe(true);
  });

  it("gives the licensing and privacy pages their own content", () => {
    expect(t.licensing.scenarios.items.length).toBeGreaterThan(0);
    expect(t.privacy.sections.length).toBeGreaterThan(0);
    expect(t.licensing.title).toMatch(/[\u4e00-\u9fff]/);
    expect(t.privacy.title).toMatch(/[\u4e00-\u9fff]/);
  });
});
