import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import PrivacySelector from "./PrivacySelector.jsx";
import { POLICY_INFO } from "../ai/services/policy.js";

afterEach(cleanup);

describe("PrivacySelector", () => {
  it("offers all four policies with their plain-language descriptions, in a labelled group", () => {
    render(<PrivacySelector value="ask-before-cloud" onChange={() => {}} />);
    expect(screen.getByRole("group", { name: "Where should the analysis run?" })).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.value)).toEqual(["local-only", "ask-before-cloud", "auto-fallback", "cloud-only"]);
    for (const info of Object.values(POLICY_INFO)) {
      expect(screen.getByText(info.description)).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: new RegExp(info.label) })).toBeInTheDocument();
    }
    expect(screen.getByRole("radio", { name: /Local, ask before cloud/ })).toBeChecked();
  });

  it("reports the chosen policy", () => {
    const onChange = vi.fn();
    render(<PrivacySelector value="ask-before-cloud" onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    expect(onChange).toHaveBeenCalledWith("local-only");
  });

  it("marks the ask-before-cloud option as suggested", () => {
    render(<PrivacySelector value="local-only" onChange={() => {}} />);
    expect(screen.getByText("Suggested")).toBeInTheDocument();
  });

  it("confidential: only local-only can be chosen, and it says why", () => {
    const onChange = vi.fn();
    render(<PrivacySelector value="local-only" onChange={onChange} confidential />);
    const enabled = screen.getAllByRole("radio").filter((r) => !r.disabled).map((r) => r.value);
    expect(enabled).toEqual(["local-only"]);
    expect(screen.getByText(/confidential, so it can only be analysed on this device/)).toBeInTheDocument();
    expect(screen.queryByText("Suggested")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /^Cloud/ }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("explains a sensitivity-based preselection, and says it is only an estimate", () => {
    render(<PrivacySelector value="local-only" onChange={() => {}} sensitivity={{ level: "high", reasons: ["2 id-like numbers"] }} defaulted />);
    expect(screen.getByText(/looks high sensitivity \(2 id-like numbers\)\. Local only is preselected\./)).toBeInTheDocument();
    expect(screen.getByText(/rough estimate and can be wrong/)).toBeInTheDocument();
  });

  it("warns on medium sensitivity without claiming a preselection", () => {
    render(<PrivacySelector value="ask-before-cloud" onChange={() => {}} sensitivity={{ level: "medium", reasons: [] }} />);
    expect(screen.getByText(/looks medium sensitivity\. Keeping it on this device is the safer choice\./)).toBeInTheDocument();
  });

  it("shows no sensitivity note for low sensitivity", () => {
    render(<PrivacySelector value="ask-before-cloud" onChange={() => {}} sensitivity={{ level: "low", reasons: [] }} />);
    expect(screen.queryByText(/sensitivity/i)).toBeNull();
  });

  it("can be disabled as a whole", () => {
    render(<PrivacySelector value="local-only" onChange={() => {}} disabled />);
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
  });
});

describe("PrivacySelector outside Chrome", () => {
  it("suggests only Cloud and says to use Chrome", () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "userAgentData");
    Object.defineProperty(navigator, "userAgentData", { configurable: true, value: { mobile: false, brands: [{ brand: "Microsoft Edge" }] } });
    try {
      render(<PrivacySelector value="cloud-only" onChange={() => {}} />);
      expect(screen.getAllByText("Suggested")).toHaveLength(1);
      expect(screen.getByRole("radio", { name: /^Cloud Suggested/ })).toBeChecked();
      expect(screen.getByText("Use desktop Chrome for the on-device feature.")).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, "userAgentData", original);
    }
  });
});
