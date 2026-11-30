import { describe, it, expect } from "vitest";
import { DEFAULT_POLICY, POLICY_ORDER, isPolicySelectable, resolvePolicy } from "./policyChoice.js";
import { POLICIES } from "./policy.js";

describe("resolvePolicy", () => {
  it("defaults to local, ask before cloud", () => {
    expect(DEFAULT_POLICY).toBe(POLICIES.ASK_BEFORE_CLOUD);
    expect(resolvePolicy({ level: "low" })).toEqual({ policy: POLICIES.ASK_BEFORE_CLOUD, defaulted: false, warnCloud: false, locked: false });
    expect(resolvePolicy({}).policy).toBe(POLICIES.ASK_BEFORE_CLOUD);
  });

  it("keeps a policy the person chose", () => {
    for (const p of POLICY_ORDER) expect(resolvePolicy({ chosen: p, level: "low" }).policy).toBe(p);
  });

  it("ignores an unknown choice", () => {
    expect(resolvePolicy({ chosen: "anything-goes", level: "low" }).policy).toBe(POLICIES.ASK_BEFORE_CLOUD);
    expect(resolvePolicy({ chosen: 7 }).policy).toBe(POLICIES.ASK_BEFORE_CLOUD);
  });

  it("a confidential meeting is always local-only and locked, whatever was chosen", () => {
    for (const p of [null, ...POLICY_ORDER]) {
      expect(resolvePolicy({ chosen: p, confidential: true, level: "low" })).toEqual({ policy: POLICIES.LOCAL_ONLY, defaulted: false, warnCloud: false, locked: true });
    }
  });

  it("high sensitivity preselects local-only, but never overrides an explicit choice", () => {
    expect(resolvePolicy({ level: "high" })).toMatchObject({ policy: POLICIES.LOCAL_ONLY, defaulted: true, warnCloud: true });
    expect(resolvePolicy({ chosen: POLICIES.CLOUD_ONLY, level: "high" })).toMatchObject({ policy: POLICIES.CLOUD_ONLY, defaulted: false, warnCloud: true });
  });

  it("medium sensitivity warns but keeps the default", () => {
    expect(resolvePolicy({ level: "medium" })).toMatchObject({ policy: POLICIES.ASK_BEFORE_CLOUD, defaulted: false, warnCloud: true });
  });
});

describe("isPolicySelectable", () => {
  it("allows every known policy for a standard meeting", () => {
    for (const p of POLICY_ORDER) expect(isPolicySelectable(p)).toBe(true);
  });
  it("allows only local-only for a confidential meeting", () => {
    expect(POLICY_ORDER.filter((p) => isPolicySelectable(p, { confidential: true }))).toEqual([POLICIES.LOCAL_ONLY]);
  });
  it("rejects unknown policies", () => {
    expect(isPolicySelectable("nope")).toBe(false);
    expect(isPolicySelectable(undefined)).toBe(false);
  });
  it("lists the most private policy first", () => {
    expect(POLICY_ORDER[0]).toBe(POLICIES.LOCAL_ONLY);
    expect(POLICY_ORDER).toHaveLength(4);
  });
});
