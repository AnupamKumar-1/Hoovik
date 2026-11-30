import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";
import AskMeetingPanel, { ALLOW_CONFIDENTIAL_ASK } from "./AskMeetingPanel.jsx";

afterEach(cleanup);

const seg = (speaker, start, text) => ({ speaker, start, end: start + 5, text });
const meeting = (over = {}) => ({
  _id: "m1",
  meetingCode: "ABC123",
  createdAt: "2026-11-01T10:00:00Z",
  privacy: "standard",
  metadata: { segments: [seg("Priya", 0, "The budget is approved at forty thousand dollars."), seg("Marcus", 8, "The migration is scheduled for March.")] },
  ...over,
});
const answerResult = {
  status: "done",
  answer: { found: true, text: "The budget is forty thousand dollars.", quotes: [], grounded: true },
  sources: [],
  meta: { source: "on-device" },
  receipt: null,
};
const CONSENT = { status: "consent-required", reason: "local-unavailable", error: { code: "LOCAL_UNAVAILABLE", message: "m" } };
const savedChat = [
  { id: "u1", role: "user", content: "How much is the budget?" },
  {
    id: "a1", role: "assistant", content: "Forty thousand dollars.", found: true,
    quotes: [{ text: "approved at forty thousand dollars", evidence: { status: "verified", segment: 0, start: 0, end: 5, speaker: "Priya" } }],
    provenance: { source: "on-device", policy: "local-only", mode: "only_on_device" },
  },
];
function fakeService(over = {}) {
  return {
    ask: vi.fn(async () => answerResult),
    history: vi.fn(async () => []),
    clearHistory: vi.fn(async () => {}),
    previewCloud: vi.fn(async () => ({ rows: [{ index: 0, start: 0, original: { speaker: "Question", text: "q" }, redacted: { speaker: "Question", text: "q" }, changed: false }], changedRows: 0, summary: { total: 0, byCategory: {} }, sensitivity: null, note: "n", sensitivityNote: "s" })),
    ...over,
  };
}
const pick = (code = "ABC123") => fireEvent.click(screen.getByRole("button", { name: new RegExp(code) }));
const type = (text) => fireEvent.change(screen.getByLabelText("Question about this meeting"), { target: { value: text } });

describe("AskMeetingPanel", () => {
  it("makes no network request: it never calls fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("no network expected"); });
    const service = fakeService();
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    type("How much is the budget?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(service.ask).toHaveBeenCalled());
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("shows an empty state with no meetings", () => {
    render(<AskMeetingPanel transcripts={[]} service={fakeService()} />);
    expect(screen.getByText("No transcripts yet")).toBeTruthy();
  });

  it("asks with the transcript's own segments, the default policy and the standard privacy setting", async () => {
    const service = fakeService();
    const t = meeting();
    render(<AskMeetingPanel transcripts={[t]} service={service} />);
    pick();
    type("  How much is the budget?  ");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(service.ask).toHaveBeenCalledTimes(1));
    const call = service.ask.mock.calls[0][0];
    expect(call).toMatchObject({ transcriptId: "m1", question: "How much is the budget?", policy: "ask-before-cloud", privacy: "standard", phase: "local", cloudConsent: false });
    expect(call.segments).toBe(t.metadata.segments);
  });

  it("Enter asks, Shift+Enter does not", async () => {
    const service = fakeService();
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    type("Hello?");
    const box = screen.getByLabelText("Question about this meeting");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(service.ask).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(service.ask).toHaveBeenCalledTimes(1));
  });

  it("a confidential meeting is asked about on the device only", async () => {
    expect(ALLOW_CONFIDENTIAL_ASK).toBe(true);
    const service = fakeService();
    render(<AskMeetingPanel transcripts={[meeting({ privacy: "confidential" })]} service={service} />);
    pick();
    type("Anything?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(service.ask).toHaveBeenCalled());
    expect(service.ask.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "confidential" });
    expect(screen.getByText(/can only be analysed on this device/i)).toBeTruthy();
  });

  it("renders the saved chat with verified quotes and where the answer was made", async () => {
    const service = fakeService({ history: vi.fn(async () => savedChat) });
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    expect(await screen.findByText("Forty thousand dollars.")).toBeTruthy();
    const quotes = screen.getByRole("list", { name: "Quotes from the transcript" });
    expect(within(quotes).getByText(/approved at forty thousand dollars/)).toBeTruthy();
    expect(within(quotes).getByText(/Priya, 0:00/)).toBeTruthy();
    expect(screen.getByText("Made on this device")).toBeTruthy();
  });

  it("a meeting with no transcript text cannot be asked about", () => {
    render(<AskMeetingPanel transcripts={[meeting({ metadata: { segments: [] } })]} service={fakeService()} />);
    pick();
    expect(screen.getByText(/No transcript content/)).toBeTruthy();
    expect(screen.getByLabelText("Question about this meeting").disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Ask" }).disabled).toBe(true);
  });

  it("consent: the dialog shows the preview, declining sends nothing, approving runs the cloud phase", async () => {
    const service = fakeService({ ask: vi.fn().mockResolvedValueOnce(CONSENT).mockResolvedValueOnce(CONSENT).mockResolvedValueOnce(answerResult) });
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    type("How much is the budget?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const dialog = await screen.findByRole("dialog", { name: /Send this question to the cloud/ });
    expect(within(dialog).getByText(/cannot be answered on this device/)).toBeTruthy();
    await waitFor(() => expect(service.previewCloud).toHaveBeenCalled());
    expect(service.ask).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep on this device" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(service.ask).toHaveBeenCalledTimes(1);

    type("How much is the budget?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const again = await screen.findByRole("dialog");
    await waitFor(() => expect(within(again).getByRole("button", { name: "Send this once" })).toBeTruthy());
    fireEvent.click(within(again).getByRole("button", { name: "Send this once" }));
    await waitFor(() => expect(service.ask).toHaveBeenCalledTimes(3));
    expect(service.ask.mock.calls[2][0]).toMatchObject({ phase: "cloud", cloudConsent: true });
  });

  it("explains an unavailable on-device model and how to turn it on", async () => {
    const service = fakeService({ ask: vi.fn(async () => ({ status: "unsupported", error: { code: "LOCAL_UNAVAILABLE", message: "The on-device model is not available in this browser." } })) });
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    // local-only is where unsupported ends up
    fireEvent.click(screen.getByText(/Where answers are made/));
    fireEvent.click(screen.getByRole("radio", { name: /Local only/i }));
    type("Q?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("On-device answers are not available here")).toBeTruthy();
    expect(within(alert).getByText(/chrome:\/\/flags/)).toBeTruthy();
  });

  it("a failed answer offers Try again", async () => {
    const service = fakeService({ ask: vi.fn().mockResolvedValueOnce({ status: "failed", error: { code: "MALFORMED_OUTPUT", message: "The model returned an answer that could not be used." } }).mockResolvedValueOnce(answerResult) });
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    type("Q?");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(service.ask).toHaveBeenCalledTimes(2));
  });

  it("Clear empties this meeting's saved chat", async () => {
    const service = fakeService({ history: vi.fn(async () => savedChat) });
    render(<AskMeetingPanel transcripts={[meeting()]} service={service} />);
    pick();
    await screen.findByText("Forty thousand dollars.");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(service.clearHistory).toHaveBeenCalledWith("m1"));
    await waitFor(() => expect(screen.queryByText("Forty thousand dollars.")).toBeNull());
  });
});
