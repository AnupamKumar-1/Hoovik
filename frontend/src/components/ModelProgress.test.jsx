import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import ModelProgress from "./ModelProgress.jsx";

afterEach(cleanup);
const st = (o) => ({ status: "idle", progress: null, chunk: null, ...o });

describe("ModelProgress", () => {
  it("renders nothing unless a run is in progress", () => {
    for (const status of ["idle", "done", "failed", "consent-required", "unsupported", "too-long"]) {
      const { container, unmount } = render(<ModelProgress state={st({ status })} policy="local-only" />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
    const { container } = render(<ModelProgress state={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a real percentage with reassuring copy when the browser reports download progress", () => {
    render(<ModelProgress state={st({ status: "initialising", progress: 0.4 })} policy="local-only" />);
    expect(screen.getByText("Getting the on-device model ready… 40%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Model download" })).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText(/happens once and it stays on your device/)).toBeInTheDocument();
  });

  it("does not invent a percentage when none was reported", () => {
    render(<ModelProgress state={st({ status: "initialising", progress: null })} policy="ask-before-cloud" />);
    expect(screen.getByText("Getting ready…")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText(/may need to download its model/)).toBeInTheDocument();
  });

  it("shows which part is being analysed for long meetings", () => {
    render(<ModelProgress state={st({ status: "generating", chunk: { index: 2, total: 3 } })} policy="ask-before-cloud" />);
    expect(screen.getByText("Analysing part 2 of 3")).toBeInTheDocument();
  });

  it("uses a plain message for a single part", () => {
    render(<ModelProgress state={st({ status: "generating", chunk: { index: 1, total: 1 } })} policy="ask-before-cloud" />);
    expect(screen.getByText("Analysing the meeting…")).toBeInTheDocument();
  });

  it("says 'running on this device' only for the local-only policy", () => {
    const { rerender } = render(<ModelProgress state={st({ status: "generating" })} policy="local-only" />);
    expect(screen.getByText(/Running on this device\./)).toBeInTheDocument();
    rerender(<ModelProgress state={st({ status: "generating" })} policy="auto-fallback" />);
    expect(screen.queryByText(/Running on this device/)).toBeNull();
  });

  it("is a polite live status region marked busy", () => {
    render(<ModelProgress state={st({ status: "generating" })} policy="local-only" />);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveAttribute("aria-busy", "true");
  });
});
