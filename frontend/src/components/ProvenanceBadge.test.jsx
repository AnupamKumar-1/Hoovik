import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import ProvenanceBadge from "./ProvenanceBadge.jsx";

afterEach(cleanup);

// Badge wording is stable text the product makes claims with, so it is pinned here.
describe("ProvenanceBadge", () => {
  it("on-device summary", () => {
    const { container } = render(<ProvenanceBadge provenance={{ source: "on-device", policy: "local-only", chunkCount: 1 }} />);
    expect(screen.getByText("Made on this device")).toBeInTheDocument();
    expect(screen.getByText("Policy: Local only")).toBeInTheDocument();
    expect(container.firstChild).toHaveAttribute("data-source", "on-device");
  });

  it("cloud summary, with how many items were replaced before sending", () => {
    render(<ProvenanceBadge provenance={{ source: "cloud", policy: "ask-before-cloud", chunkCount: 3, redaction: { total: 1 } }} />);
    expect(screen.getByText("Made in the cloud (Google Gemini)")).toBeInTheDocument();
    expect(screen.getByText("Policy: Local, ask before cloud · 3 parts · 1 item replaced before sending")).toBeInTheDocument();
  });

  it("pluralises the replaced-items count and omits it for zero", () => {
    const { rerender } = render(<ProvenanceBadge provenance={{ source: "cloud", policy: "cloud-only", redaction: { total: 4 } }} />);
    expect(screen.getByText(/4 items replaced before sending/)).toBeInTheDocument();
    rerender(<ProvenanceBadge provenance={{ source: "cloud", policy: "cloud-only", redaction: { total: 0 } }} />);
    expect(screen.queryByText(/replaced before sending/)).toBeNull();
  });

  it("accepts the SDK's spelling of the source", () => {
    render(<ProvenanceBadge provenance={{ source: "in_cloud", policy: "cloud-only" }} />);
    expect(screen.getByText("Made in the cloud (Google Gemini)")).toBeInTheDocument();
  });

  it("a summary without provenance gets no badge unless it is flagged as legacy, and then claims nothing about its source", () => {
    const { container, rerender } = render(<ProvenanceBadge provenance={undefined} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ProvenanceBadge provenance={null} legacy />);
    expect(screen.getByText("Earlier summary (source not recorded)")).toBeInTheDocument();
    expect(container.firstChild).toHaveAttribute("data-source", "unrecorded");
  });

  it("an unreadable provenance block shows nothing rather than a guess", () => {
    for (const provenance of [{}, { source: "mars" }, { source: 3 }]) {
      const { container, unmount } = render(<ProvenanceBadge provenance={provenance} legacy />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
