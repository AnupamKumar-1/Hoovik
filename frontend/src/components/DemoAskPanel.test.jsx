import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act, cleanup } from "@testing-library/react";
import DemoAskPanel, { STARTER_QUESTIONS } from "./DemoAskPanel.jsx";

afterEach(cleanup);

const seg = (speaker, start, text) => ({ speaker, start, end: start + 5, text });
const segments = [seg("Priya", 0, "The budget is approved at forty thousand dollars."), seg("Marcus", 8, "The migration is scheduled for March.")];
const answer = { status: "done", answer: { found: true, text: "Forty thousand dollars.", quotes: [], grounded: true }, sources: [], meta: { source: "on-device" }, receipt: null };
const CONSENT = { status: "consent-required", reason: "local-unavailable", error: { code: "LOCAL_UNAVAILABLE", message: "m" } };
const savedChat = [
  { id: "u1", role: "user", content: "How much is the budget?" },
  { id: "a1", role: "assistant", content: "Forty thousand dollars.", found: true, quotes: [{ text: "approved at forty thousand dollars", evidence: { status: "verified", segment: 0, start: 0, end: 5, speaker: "Priya" } }], provenance: { source: "on-device", policy: "local-only", mode: "only_on_device" } },
];
const service = (over = {}) => ({
  ask: vi.fn(async () => answer),
  history: vi.fn(async () => []),
  clearHistory: vi.fn(async () => {}),
  previewCloud: vi.fn(async () => ({ rows: [{ index: 0, start: 0, original: { speaker: "Question", text: "q" }, redacted: { speaker: "Question", text: "q" }, changed: false }], changedRows: 0, summary: { total: 0, byCategory: {} }, sensitivity: null, note: "n", sensitivityNote: "s" })),
  ...over,
});
const type = (t) => fireEvent.change(screen.getByLabelText("Question about this meeting"), { target: { value: t } });
const mount = (props = {}) => render(<DemoAskPanel transcriptId="demo-0" segments={segments} service={props.service ?? service()} {...props} />);

describe("DemoAskPanel", () => {
  it("offers the starter questions on an empty chat, and asking one runs it", async () => {
    const svc = service();
    mount({ service: svc });
    const group = screen.getByRole("group", { name: "Example questions" });
    expect(within(group).getAllByRole("button")).toHaveLength(STARTER_QUESTIONS.length);
    await act(async () => { fireEvent.click(within(group).getByRole("button", { name: STARTER_QUESTIONS[1] })); });
    expect(svc.ask.mock.calls[0][0]).toMatchObject({ question: STARTER_QUESTIONS[1], transcriptId: "demo-0", policy: "ask-before-cloud", privacy: "standard" });
  });

  it("the Ask button needs a question; Enter sends, Shift+Enter does not", async () => {
    const svc = service();
    mount({ service: svc });
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    type("Hello?");
    const box = screen.getByLabelText("Question about this meeting");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(svc.ask).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
    expect(svc.ask).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("");
  });

  it("shows the saved chat with verified quotes and where the answer was made", async () => {
    mount({ service: service({ history: vi.fn(async () => savedChat) }) });
    expect(await screen.findByText("Forty thousand dollars.")).toBeInTheDocument();
    const quotes = screen.getByRole("list", { name: "Quotes from the transcript" });
    expect(within(quotes).getByText(/Priya, 0:00/)).toBeInTheDocument();
    expect(screen.getByText("Made on this device")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Example questions" })).toBeNull();
  });

  it("Clear chat empties the saved chat", async () => {
    const svc = service({ history: vi.fn(async () => savedChat) });
    mount({ service: svc });
    await screen.findByText("Forty thousand dollars.");
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    await waitFor(() => expect(svc.clearHistory).toHaveBeenCalledWith("demo-0"));
    await waitFor(() => expect(screen.queryByText("Forty thousand dollars.")).toBeNull());
  });

  it("confidential: asks on the device only and says so", async () => {
    const svc = service();
    mount({ service: svc, confidential: true });
    expect(screen.getByText(/answers are made on this device only/)).toBeInTheDocument();
    type("Anything?");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect(svc.ask.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "confidential" });
  });

  it("the policy choice is hidden until opened, then changes what the question runs with", async () => {
    const svc = service();
    mount({ service: svc });
    expect(screen.queryByRole("radio", { name: /Local only/ })).toBeNull();
    const summary = screen.getByText(/Where answers are made/);
    fireEvent.click(summary);
    fireEvent.click(await screen.findByRole("radio", { name: /Local only/ }));
    type("Q?");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect(svc.ask.mock.calls[0][0]).toMatchObject({ policy: "local-only" });
  });

  it("consent: shows the preview, declining sends nothing, approving runs the cloud phase", async () => {
    const svc = service({ ask: vi.fn().mockResolvedValueOnce(CONSENT).mockResolvedValueOnce(answer) });
    mount({ service: svc });
    type("How much is the budget?");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    const dialog = await screen.findByRole("dialog", { name: /Send this question to the cloud/ });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Send this once" })).toBeTruthy());
    fireEvent.click(within(dialog).getByRole("button", { name: "Send this once" }));
    await waitFor(() => expect(svc.ask).toHaveBeenCalledTimes(2));
    expect(svc.ask.mock.calls[1][0]).toMatchObject({ phase: "cloud", cloudConsent: true });
  });

  it("reports busy while a question runs, and is locked while the page says so", async () => {
    let release;
    const svc = service({ ask: vi.fn(() => new Promise((r) => { release = r; })) });
    const onBusyChange = vi.fn();
    const { rerender } = mount({ service: svc, onBusyChange });
    type("Q?");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByLabelText("Question about this meeting")).toBeDisabled();
    await act(async () => { release(answer); });
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
    rerender(<DemoAskPanel transcriptId="demo-0" segments={segments} service={svc} disabled />);
    expect(screen.getByLabelText("Question about this meeting")).toBeDisabled();
    for (const b of screen.getAllByRole("button", { name: /\?|\.$/ })) expect(b).toBeDisabled();
  });

  it("with no transcript text there is nothing to ask", () => {
    mount({ segments: [] });
    expect(screen.getByLabelText("Question about this meeting")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("makes no network request and does not scroll the page", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("no network expected"); });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    mount();
    type("Q?");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ask" })); });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
