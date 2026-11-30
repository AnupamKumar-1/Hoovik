import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";

vi.mock("../lib/firebase.js", () => ({ isFirebaseConfigured: () => false }));

import TranscriptViewer from "./TranscriptViewer.jsx";
import { attachEvidence } from "../ai/services/evidence.js";
import { shortMeeting } from "../ai/golden/index.js";

const segments = shortMeeting.segments;

const summaryWith = (decisions, actionItems = []) => ({
  summary: "A short sync.",
  key_points: [],
  insights: {},
  ...attachEvidence({ decisions, action_items: actionItems }, segments).value,
});
const baseT = (aiSummary) => ({ _id: "t1", meetingCode: "AB12CD", createdAt: "2026-11-28T10:00:00Z", metadata: { segments }, aiSummary });

const openSummary = () => fireEvent.click(screen.getByRole("button", { name: /AI Summary/ }));
const segEl = (i) => document.querySelector(`[data-segment="${i}"]`);
const jumpButtons = () => screen.queryAllByRole("button", { name: /Show the line at/ });

let scroll;
beforeEach(() => {
  vi.useFakeTimers();
  scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete Element.prototype.scrollIntoView;
});

describe("TranscriptViewer: opening a decision's or action item's line", () => {
  it("switches to the transcript, scrolls to the line, highlights it and moves focus there", () => {
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Ship on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }]))} onClose={() => {}} />);
    openSummary();
    expect(screen.getByRole("region", { name: "Decisions" })).toBeInTheDocument();
    fireEvent.click(jumpButtons()[0]);

    // transcript tab is showing
    expect(screen.getByPlaceholderText("Search transcript…")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Decisions" })).toBeNull();

    const el = segEl(8);
    expect(el).not.toBeNull();
    expect(el).toHaveTextContent("let's ship the beta on the fifth of December if the crash is fixed");
    expect(el).toHaveClass("tv-seg--flash");
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(el);
    expect(scroll.mock.calls[0][0]).toMatchObject({ block: "center" });
    expect(el).toHaveFocus();
  });

  it("drops the highlight after a moment but keeps focus and the line in place", () => {
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Ship on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }]))} onClose={() => {}} />);
    openSummary();
    fireEvent.click(jumpButtons()[0]);
    expect(segEl(8)).toHaveClass("tv-seg--flash");
    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(segEl(8)).not.toHaveClass("tv-seg--flash");
    expect(segEl(8)).toHaveFocus();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("highlights every line of a quote that spans two turns, and no others", () => {
    const quote = "draft the pricing page copy by Friday. One more thing from the calls";
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Pricing copy", quote }]))} onClose={() => {}} />);
    openSummary();
    fireEvent.click(jumpButtons()[0]);
    expect(segEl(10)).toHaveClass("tv-seg--flash");
    expect(segEl(11)).toHaveClass("tv-seg--flash");
    expect(segEl(10)).toHaveFocus();
    expect(document.querySelectorAll(".tv-seg--flash")).toHaveLength(2);
  });

  it("clears a search and filters that would hide the line", () => {
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Ship on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }]))} onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText("Search transcript…"), { target: { value: "analytics" } });
    fireEvent.click(screen.getAllByTitle(/Marcus \(/)[0]); // speaker filter that excludes Priya
    openSummary();
    fireEvent.click(jumpButtons()[0]);
    expect(screen.getByPlaceholderText("Search transcript…")).toHaveValue("");
    expect(segEl(8)).toHaveClass("tv-seg--flash");
  });

  it("works again for a second item, moving the highlight", () => {
    const t = baseT(
      summaryWith(
        [{ text: "Ship on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }],
        [{ task: "Fix the onboarding crash", owner: "Marcus", quote: "I will fix the onboarding crash by Wednesday" }],
      ),
    );
    render(<TranscriptViewer t={t} onClose={() => {}} />);
    openSummary();
    fireEvent.click(jumpButtons()[0]);
    expect(segEl(8)).toHaveClass("tv-seg--flash");
    openSummary();
    fireEvent.click(jumpButtons()[1]);
    expect(segEl(9)).toHaveClass("tv-seg--flash");
    expect(segEl(8)).toBeNull(); // only the group holding the opened line is drawn line by line
    expect(segEl(9)).toHaveFocus();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("offers no jump for an unverified item, and says so", () => {
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Hire a lawyer", quote: "we should hire a lawyer in March" }]))} onClose={() => {}} />);
    openSummary();
    expect(jumpButtons()).toHaveLength(0);
    expect(screen.getByText("No matching line found in the transcript.")).toBeInTheDocument();
  });

  it("offers no jump when the saved position no longer matches this transcript", () => {
    const saved = summaryWith([{ text: "Ship on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }]);
    saved.decisions[0].evidence = { ...saved.decisions[0].evidence, speaker: "Someone Else", start: 900, end: 901 };
    render(<TranscriptViewer t={baseT(saved)} onClose={() => {}} />);
    openSummary();
    expect(jumpButtons()).toHaveLength(0);
    expect(screen.getByText("Found in the transcript")).toBeInTheDocument();
  });

  it("leaves the transcript drawn as before when nothing was opened", () => {
    render(<TranscriptViewer t={baseT(summaryWith([{ text: "Ship", quote: "let's ship the beta on the fifth of December if the crash is fixed" }]))} onClose={() => {}} />);
    expect(document.querySelector("[data-segment]")).toBeNull();
    expect(document.querySelectorAll(".tv-paragraph").length).toBeGreaterThan(0);
  });

  it("an old summary without evidence renders as it did, with no source line or button", () => {
    const old = { summary: "Old one.", key_points: [], insights: {}, decisions: [{ text: "Ship it", quote: "older quote" }], action_items: [{ task: "Do it", owner: "Ana" }] };
    render(<TranscriptViewer t={baseT(old)} onClose={() => {}} />);
    openSummary();
    expect(screen.getByText("older quote")).toBeInTheDocument();
    expect(jumpButtons()).toHaveLength(0);
    expect(screen.queryByText(/Found in the transcript|No matching line/)).toBeNull();
  });
});
