import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EvidenceLine from "./EvidenceLine.jsx";
import DecisionsCard from "./DecisionsCard.jsx";
import ActionItemsCard from "./ActionItemsCard.jsx";
import { attachEvidence } from "../ai/services/evidence.js";
import { shortMeeting } from "../ai/golden/index.js";

afterEach(cleanup);

const segments = shortMeeting.segments;
const built = attachEvidence(
  {
    decisions: [{ text: "Ship the beta on 5 December", quote: "let's ship the beta on the fifth of December if the crash is fixed" }],
    action_items: [
      { task: "Fix the onboarding crash", owner: "Marcus", quote: "I will fix the onboarding crash by Wednesday" },
      { task: "Write the legal terms", owner: null, quote: "we should hire a lawyer in March" },
    ],
  },
  segments,
).value;
const [decision] = built.decisions;
const [fix, invented] = built.action_items;

describe("EvidenceLine", () => {
  it("shows a verified quote with who said it and when, and says no more than that", () => {
    render(<EvidenceLine item={fix} segments={segments} onJump={() => {}} />);
    expect(screen.getByText("I will fix the onboarding crash by Wednesday")).toBeInTheDocument();
    expect(screen.getByText("Found in the transcript")).toBeInTheDocument();
    expect(screen.getByText("Marcus")).toBeInTheDocument();
    expect(screen.getByText(fix.evidence.start >= 60 ? /\d+:\d\d/ : /^\d:\d\d$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/proves?|confirmed|guarantee/i);
  });

  it("offers a labelled button that hands the viewer the line to show", () => {
    const onJump = vi.fn();
    render(<EvidenceLine item={fix} segments={segments} onJump={onJump} />);
    const btn = screen.getByRole("button", { name: /Show the line at \d+:\d\d by Marcus in the transcript/ });
    userEvent.click(btn);
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenCalledWith({ first: 9, last: 9, start: fix.evidence.start, speaker: "Marcus" });
  });

  it("can be reached and used from the keyboard alone", () => {
    const onJump = vi.fn();
    render(<EvidenceLine item={fix} segments={segments} onJump={onJump} />);
    userEvent.tab();
    expect(screen.getByRole("button", { name: /Show the line/ })).toHaveFocus();
    userEvent.keyboard("{enter}");
    expect(onJump).toHaveBeenCalledTimes(1);
    userEvent.keyboard(" ");
    expect(onJump).toHaveBeenCalledTimes(2);
  });

  it("says 'Closest matching line' for a near match, never 'found'", () => {
    const near = { ...fix, evidence: { ...fix.evidence, match: "fuzzy" } };
    render(<EvidenceLine item={near} segments={segments} onJump={() => {}} />);
    expect(screen.getByText("Closest matching line")).toBeInTheDocument();
    expect(screen.queryByText("Found in the transcript")).toBeNull();
  });

  it("shows the source as plain text, with no button, when there is nowhere to jump (public demo)", () => {
    render(<EvidenceLine item={fix} segments={segments} />);
    expect(screen.getByText("Found in the transcript")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers no button when the transcript no longer has the line", () => {
    render(<EvidenceLine item={fix} segments={[{ speaker: "Nobody", start: 500, text: "different meeting" }]} onJump={() => {}} />);
    expect(screen.getByText("Found in the transcript")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says plainly when no matching line was found, and shows no quote", () => {
    expect(invented.evidence.status).toBe("unverified");
    render(<EvidenceLine item={invented} segments={segments} onJump={() => {}} />);
    expect(screen.getByText("No matching line found in the transcript.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/lawyer/)).toBeNull();
  });

  it("shows an old summary's quote exactly as before, with no source line", () => {
    const { container } = render(<EvidenceLine item={{ task: "t", quote: "an older quote" }} segments={segments} onJump={() => {}} />);
    expect(container.querySelector("q.hu-quote")).toHaveTextContent("an older quote");
    expect(container.querySelector(".hu-evidence-meta")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("treats a malformed evidence block like an old summary", () => {
    const { container } = render(<EvidenceLine item={{ text: "t", quote: "kept", evidence: { status: "verified", segment: "x" } }} segments={segments} onJump={() => {}} />);
    expect(container.querySelector("q.hu-quote")).toHaveTextContent("kept");
    expect(screen.queryByText(/Found in the transcript/)).toBeNull();
  });

  it("renders nothing without a quote or evidence, or without an item", () => {
    for (const item of [{ task: "t" }, { task: "t", quote: "" }, null, undefined]) {
      const { container, unmount } = render(<EvidenceLine item={item} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});

describe("cards pass the jump through", () => {
  it("a decision's button jumps to its line", () => {
    const onJump = vi.fn();
    render(<DecisionsCard decisions={[decision]} segments={segments} onJump={onJump} />);
    userEvent.click(within(screen.getByRole("region", { name: "Decisions" })).getByRole("button", { name: /Show the line/ }));
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ first: 8, last: 8, speaker: "Priya" }));
  });

  it("each action item has its own button, and an unverified one has none", () => {
    const onJump = vi.fn();
    render(<ActionItemsCard items={[fix, invented]} segments={segments} onJump={onJump} />);
    const card = screen.getByRole("region", { name: "Action items" });
    expect(within(card).getAllByRole("button")).toHaveLength(1);
    expect(within(card).getByText("No matching line found in the transcript.")).toBeInTheDocument();
    userEvent.click(within(card).getByRole("button"));
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ first: 9, speaker: "Marcus" }));
  });

  it("without a jump handler the cards show the source only", () => {
    render(
      <>
        <DecisionsCard decisions={[decision]} />
        <ActionItemsCard items={[fix]} />
      </>,
    );
    expect(screen.getAllByText("Found in the transcript")).toHaveLength(2);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
