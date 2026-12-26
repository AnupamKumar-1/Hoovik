// Which privacy policy the summary controls use. Pure logic, so the rules are testable without React.
//
//  - a confidential meeting is always local-only and the person cannot pick a cloud policy;
//  - a policy the person picked is kept;
//  - otherwise the app default applies, except that a highly sensitive transcript starts on local-only.
import { POLICIES } from "./policy.js";
import { recommendPolicy } from "./sensitivity.js";
import { isDesktopChrome } from "./browser.js";

/** Display order in the selector: most private first. */
export const POLICY_ORDER = Object.freeze([POLICIES.LOCAL_ONLY, POLICIES.ASK_BEFORE_CLOUD, POLICIES.AUTO_FALLBACK, POLICIES.CLOUD_ONLY]);

export const DEFAULT_POLICY = POLICIES.ASK_BEFORE_CLOUD;

export function suggestedPolicy(chrome = isDesktopChrome()) {
  return chrome ? DEFAULT_POLICY : POLICIES.CLOUD_ONLY;
}

/** Can this policy be chosen for a meeting with this privacy setting? */
export function isPolicySelectable(policy, { confidential = false } = {}) {
  if (!POLICY_ORDER.includes(policy)) return false;
  return confidential ? policy === POLICIES.LOCAL_ONLY : true;
}

/**
 * chosen: the policy the person picked, or null/undefined if they have not picked one.
 * Returns { policy, defaulted, warnCloud, locked }:
 *   defaulted  true when sensitivity moved the preselection to local-only;
 *   warnCloud  true when the transcript looks sensitive, so cloud options deserve a warning;
 *   locked     true when the meeting is confidential and nothing else may be chosen.
 */
export function resolvePolicy({ chosen = null, confidential = false, level } = {}) {
  if (confidential) return { policy: POLICIES.LOCAL_ONLY, defaulted: false, warnCloud: false, locked: true };
  const userChose = POLICY_ORDER.includes(chosen);
  const rec = recommendPolicy({ level, preferred: userChose ? chosen : suggestedPolicy(), userChose });
  return { policy: rec.policy, defaulted: rec.defaulted, warnCloud: rec.warnCloud, locked: false };
}
