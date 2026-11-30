import { describe, it, expect, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import DecisionsCard from "./DecisionsCard.jsx";
import ActionItemsCard from "./ActionItemsCard.jsx";

afterEach(cleanup);

describe("DecisionsCard", () => {
  it("lists decisions with their supporting quote", () => {
    render(<DecisionsCard decisions={[{ text: "Beta stays free until 1 January", quote: "the beta stays free until the first of January" }, { text: "Ship on 5 December" }]} />);
    const card = screen.getByRole("region", { name: "Decisions" });
    expect(within(card).getAllByRole("listitem")).toHaveLength(2);
    expect(within(card).getByText("the beta stays free until the first of January")).toBeInTheDocument();
  });

  it("renders nothing for old summaries or bad data (backward compatible)", () => {
    for (const v of [undefined, null, [], "x", [{ text: "" }, null, { quote: "q" }]]) {
      const { container, unmount } = render(<DecisionsCard decisions={v} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});

describe("ActionItemsCard", () => {
  it("shows task, owner and deadline", () => {
    render(<ActionItemsCard items={[{ task: "Fix the onboarding crash", owner: "Marcus", deadline: "Wednesday", ownerGrounding: "anchored", quote: "I will fix the onboarding crash by Wednesday" }]} />);
    const card = screen.getByRole("region", { name: "Action items" });
    expect(within(card).getByText("Fix the onboarding crash")).toBeInTheDocument();
    expect(within(card).getByText("Owner: Marcus")).toBeInTheDocument();
    expect(within(card).getByText("Due: Wednesday")).toBeInTheDocument();
    expect(within(card).getByText("I will fix the onboarding crash by Wednesday")).toBeInTheDocument();
    expect(within(card).queryByText(/Please check/)).toBeNull();
  });

  it("says plainly when the owner or deadline was not stated, never guessing", () => {
    render(<ActionItemsCard items={[{ task: "Update the roadmap", owner: null }]} />);
    expect(screen.getByText("Owner not stated")).toBeInTheDocument();
    expect(screen.getByText("No deadline stated")).toBeInTheDocument();
  });

  it("flags an owner that is only named in the meeting, not tied to the task", () => {
    render(<ActionItemsCard items={[{ task: "Draft pricing page", owner: "Elena", ownerGrounding: "present" }]} />);
    expect(screen.getByText(/not clearly tied to this task\. Please check\./)).toBeInTheDocument();
  });

  it("renders nothing for old summaries or bad data (backward compatible)", () => {
    for (const v of [undefined, null, [], {}, [{ task: "" }, null, { owner: "x" }]]) {
      const { container, unmount } = render(<ActionItemsCard items={v} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
