export const CHROME_HINT = "Use desktop Chrome for the on-device feature.";

export function isDesktopChrome(nav = globalThis.navigator) {
  const ua = nav?.userAgent ?? "";
  if (nav?.userAgentData?.mobile || /Android|Mobile|iPhone|iPad|iPod/i.test(ua)) return false;
  const brands = nav?.userAgentData?.brands;
  if (brands?.length) return brands.some((b) => b.brand === "Google Chrome");
  return nav?.vendor === "Google Inc." && /Chrome\//.test(ua) && !/Edg\/|OPR\//.test(ua);
}
