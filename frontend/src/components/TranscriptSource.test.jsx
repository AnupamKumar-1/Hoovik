import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import TranscriptSource from "./TranscriptSource.jsx";
import { SAMPLES } from "../ai/demo/samples.js";
import { PASTE_LIMITS } from "../ai/demo/pasteParser.js";

afterEach(cleanup);

const setup = (props = {}) => {
  const onSample = vi.fn();
  const onPasted = vi.fn();
  render(<TranscriptSource selectedId="short" onSample={onSample} onPasted={onPasted} {...props} />);
  return { onSample, onPasted, area: () => screen.getByLabelText("Or paste your own"), use: () => screen.getByRole("button", { name: "Use pasted text" }) };
};

describe("TranscriptSource: samples", () => {
  it("lists every sample as a radio with its description and size, with the current one checked", () => {
    setup();
    expect(screen.getAllByRole("radio")).toHaveLength(SAMPLES.length);
    expect(screen.getByRole("radio", { name: /Founders sync/ })).toBeChecked();
    expect(screen.getByText(/Contains emails, phone numbers and IDs/)).toBeInTheDocument();
    expect(screen.getAllByText(/\d characters$/).length).toBe(SAMPLES.length);
  });

  it("reports the sample that was chosen", () => {
    const { onSample } = setup();
    fireEvent.click(screen.getByRole("radio", { name: /Very long meeting/ }));
    expect(onSample).toHaveBeenCalledTimes(1);
    expect(onSample.mock.calls[0][0]).toMatchObject({ id: "long" });
  });

  it("no sample is checked while pasted text is in use", () => {
    setup({ selectedId: null });
    for (const r of screen.getAllByRole("radio")) expect(r).not.toBeChecked();
  });

  it("says the samples are made up", () => {
    setup();
    expect(screen.getByText(/made up for this demo/)).toBeInTheDocument();
  });
});

describe("TranscriptSource: pasting", () => {
  it("cannot be used until there is text", () => {
    const { use, area } = setup();
    expect(use()).toBeDisabled();
    fireEvent.change(area(), { target: { value: "   " } });
    expect(use()).toBeDisabled();
    fireEvent.change(area(), { target: { value: "A: hello" } });
    expect(use()).toBeEnabled();
  });

  it("parses the text and hands the segments over", () => {
    const { use, area, onPasted } = setup();
    fireEvent.change(area(), { target: { value: "Priya: Ship Friday.\nMarcus: Fine." } });
    fireEvent.click(use());
    expect(onPasted).toHaveBeenCalledTimes(1);
    const r = onPasted.mock.calls[0][0];
    expect(r.segments.map((s) => s.speaker)).toEqual(["Priya", "Marcus"]);
    expect(r.labelled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains the format and that no mood is shown for pasted text", () => {
    setup();
    expect(screen.getByText(/Name: what they said/)).toBeInTheDocument();
    expect(screen.getByText(/no mood is shown/)).toBeInTheDocument();
    expect(screen.getByLabelText("Or paste your own")).toHaveAccessibleDescription(/Name: what they said/);
  });

  it("has a length cap on the box", () => {
    const { area } = setup();
    expect(area()).toHaveAttribute("maxlength", String(PASTE_LIMITS.maxChars));
  });
});

describe("TranscriptSource: locked while running", () => {
  it("disables the samples, the box and the button", () => {
    const { area, use } = setup({ disabled: true });
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
    expect(area()).toBeDisabled();
    expect(use()).toBeDisabled();
  });
});

describe("TranscriptSource: refused paste", () => {
  const tooMuch = "a".repeat(PASTE_LIMITS.maxChars + 1);

  it("shows why, ties the message to the box, and does not hand anything over", () => {
    const { use, area, onPasted } = setup();
    fireEvent.change(area(), { target: { value: tooMuch } });
    fireEvent.click(use());
    expect(onPasted).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("too much text");
    expect(area()).toHaveAttribute("aria-invalid", "true");
    expect(area()).toHaveAccessibleDescription(/too much text/);
  });

  it("the message goes away as soon as the text is edited", () => {
    const { use, area } = setup();
    fireEvent.change(area(), { target: { value: tooMuch } });
    fireEvent.click(use());
    fireEvent.change(area(), { target: { value: "A: short now" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(area()).not.toHaveAttribute("aria-invalid");
  });

  it("a good paste after a refused one clears the message", () => {
    const { use, area, onPasted } = setup();
    fireEvent.change(area(), { target: { value: tooMuch } });
    fireEvent.click(use());
    fireEvent.change(area(), { target: { value: "A: fine" } });
    fireEvent.click(use());
    expect(onPasted).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("TranscriptSource: without handlers", () => {
  it("does not throw when a sample is chosen or text is used", () => {
    render(<TranscriptSource selectedId="short" />);
    fireEvent.click(screen.getByRole("radio", { name: /Vague follow-ups/ }));
    fireEvent.change(screen.getByLabelText("Or paste your own"), { target: { value: "A: hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Use pasted text" }));
  });
});
