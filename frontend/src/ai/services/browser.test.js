import { describe, it, expect } from "vitest";
import { isDesktopChrome } from "./browser.js";
import { resolvePolicy, suggestedPolicy } from "./policyChoice.js";

const brands = (...names) => ({ userAgentData: { mobile: false, brands: names.map((brand) => ({ brand })) } });
const google = { vendor: "Google Inc." };

describe("isDesktopChrome", () => {
  it("accepts desktop Chrome", () => {
    expect(isDesktopChrome(brands("Chromium", "Google Chrome"))).toBe(true);
    expect(isDesktopChrome({ ...google, userAgent: "Macintosh Chrome/140.0 Safari/537.36" })).toBe(true);
  });

  it("rejects other browsers and mobile", () => {
    expect(isDesktopChrome(brands("Chromium", "Microsoft Edge"))).toBe(false);
    expect(isDesktopChrome(brands("Chromium", "Brave"))).toBe(false);
    expect(isDesktopChrome({ vendor: "Apple Computer, Inc.", userAgent: "Macintosh Version/26.0 Safari/605.1.15" })).toBe(false);
    expect(isDesktopChrome({ userAgent: "Macintosh Gecko/20100101 Firefox/140.0" })).toBe(false);
    expect(isDesktopChrome({ ...google, userAgent: "Android Chrome/140.0 Mobile" })).toBe(false);
    expect(isDesktopChrome({ ...google, userAgent: "Chrome/140.0 Edg/140.0" })).toBe(false);
    expect(isDesktopChrome({})).toBe(false);
  });

  it("suggests cloud outside Chrome, and keeps the person's choice and the sensitivity rule", () => {
    expect(suggestedPolicy(true)).toBe("ask-before-cloud");
    expect(suggestedPolicy(false)).toBe("cloud-only");
    expect(resolvePolicy({ chosen: "local-only" }).policy).toBe("local-only");
  });
});
