import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";

const h = vi.hoisted(() => ({ configured: false, summarize: null }));
vi.mock("../lib/firebase.js", () => ({ isFirebaseConfigured: () => h.configured }));
vi.mock("../ai/services/hybrid.js", () => ({ getHybridService: () => ({ summarize: (...a) => h.summarize(...a) }) }));

import TranscriptViewer from "./TranscriptViewer.jsx";
import { shortMeeting } from "../ai/golden/index.js";

const baseT = (extra = {}) => ({ _id: "t1", meetingCode: "AB12CD", createdAt: "2026-11-28T10:00:00Z", metadata: { segments: shortMeeting.segments }, ...extra });
// A summary saved before provenance was recorded: no decisions, action items or provenance.
const oldSummary = { summary: "An earlier summary.", key_points: ["one"], insights: {} };
const localAnalysis = {
  summary: "On-device wrote this.",
  key_points: [],
  insights: {},
  decisions: [{ text: "Ship the beta on 5 December", quote: "let's ship the beta on the fifth of December" }],
  action_items: [{ task: "Fix the onboarding crash", owner: "Marcus", deadline: "Wednesday", ownerGrounding: "anchored" }],
  provenance: { source: "on-device", policy: "local-only", mode: "only_on_device", chunkCount: 1, receipt: null, redaction: null },
};
const ok = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const openSummary = () => fireEvent.click(screen.getByRole("button", { name: /AI Summary/ }));

let fetchMock;
beforeEach(() => {
  h.configured = false;
  h.summarize = vi.fn(async () => ({ status: "done", analysis: localAnalysis }));
  fetchMock = vi.fn(async () => ok({ success: true }));
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TranscriptViewer without Firebase configured", () => {
  it("says AI summaries are not set up, offers no way to make one, and makes no request", () => {
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    openSummary();
    expect(screen.getByText("AI summaries are not set up on this deployment.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Generate/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Regenerate|Analyse again/ })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Groq/i)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.summarize).not.toHaveBeenCalled();
  });

  it("an earlier saved summary still shows, with an honest badge, next to the notice", () => {
    render(<TranscriptViewer t={baseT({ aiSummary: oldSummary })} onClose={() => {}} />);
    openSummary();
    expect(screen.getByText("An earlier summary.")).toBeInTheDocument();
    expect(screen.getByText("Earlier summary (source not recorded)")).toBeInTheDocument();
    expect(screen.getByText("AI summaries are not set up on this deployment.")).toBeInTheDocument();
    expect(screen.queryByText(/Groq/i)).toBeNull();
    expect(screen.queryByRole("region", { name: "Decisions" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Action items" })).toBeNull();
  });

  it("a confidential meeting behaves the same: nothing can be generated", () => {
    render(<TranscriptViewer t={baseT({ privacy: "confidential" })} onClose={() => {}} />);
    openSummary();
    expect(screen.queryByRole("button", { name: /Generate/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the tab has no provider pill", () => {
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    expect(document.querySelector(".tv-tab-pill")).toBeNull();
  });
});

describe("TranscriptViewer with Firebase configured", () => {
  beforeEach(() => { h.configured = true; });

  it("shows the privacy controls and the one way to make a summary", () => {
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    openSummary();
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(screen.getByRole("switch", { name: /Confidential meeting/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
    expect(screen.queryByText(/Groq|deep analysis/i)).toBeNull();
    expect(screen.queryByText("AI summaries are not set up on this deployment.")).toBeNull();
  });

  it("makes a summary, shows it with its provenance badge, decisions and action items, then saves it", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: true, transcript: { _id: "t1", aiSummary: localAnalysis, privacy: "standard" } }));
    const onSummaryGenerated = vi.fn();
    render(<TranscriptViewer t={baseT()} onClose={() => {}} onSummaryGenerated={onSummaryGenerated} />);
    openSummary();
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));

    expect(await screen.findByText("On-device wrote this.")).toBeInTheDocument();
    expect(screen.getByText("Made on this device")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Decisions" })).getByText("Ship the beta on 5 December")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Action items" })).getByText("Owner: Marcus")).toBeInTheDocument();

    expect(h.summarize).toHaveBeenCalledTimes(1);
    expect(h.summarize.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "standard", phase: "local", cloudConsent: false });

    await waitFor(() => expect(screen.getByText("Saved to this meeting.")).toBeInTheDocument());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/transcripts\/t1\/summary$/);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body).aiSummary.provenance.source).toBe("on-device");
    expect(onSummaryGenerated).toHaveBeenCalledWith(expect.objectContaining({ _id: "t1" }));
    // The finished summary collapses the setup.
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("a failed save keeps the summary on screen and says it is not saved", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: false, message: "Too many summary saves. Try again later." }, 429));
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    openSummary();
    fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));
    expect(await screen.findByText("On-device wrote this.")).toBeInTheDocument();
    expect(await screen.findByText(/Too many summary saves\. Try again later\. The summary is shown here only\./)).toBeInTheDocument();
    expect(screen.getByText("On-device wrote this.")).toBeInTheDocument();
  });

  it("a confidential meeting: only local-only can be chosen", () => {
    render(<TranscriptViewer t={baseT({ privacy: "confidential" })} onClose={() => {}} />);
    openSummary();
    expect(screen.getByRole("switch", { name: /Confidential meeting/ })).toBeChecked();
    expect(screen.getAllByRole("radio").filter((r) => !r.disabled).map((r) => r.value)).toEqual(["local-only"]);
  });

  it("marking a meeting confidential saves it, tells the parent, and limits the choice to local-only", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: true, privacy: "confidential" }));
    const onPrivacyChanged = vi.fn();
    render(<TranscriptViewer t={baseT()} onClose={() => {}} onPrivacyChanged={onPrivacyChanged} />);
    openSummary();
    fireEvent.click(screen.getByRole("switch", { name: /Confidential meeting/ }));
    await waitFor(() => expect(onPrivacyChanged).toHaveBeenCalledWith({ _id: "t1", privacy: "confidential" }));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/transcripts\/t1\/privacy$/);
    expect(JSON.parse(init.body)).toEqual({ privacy: "confidential" });
    expect(screen.getByRole("switch")).toBeChecked();
    expect(screen.getAllByRole("radio").filter((r) => !r.disabled).map((r) => r.value)).toEqual(["local-only"]);
  });

  it("a refused privacy change leaves the meeting as it was and shows the reason", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: false, message: "Not authorized" }, 403));
    const onPrivacyChanged = vi.fn();
    render(<TranscriptViewer t={baseT()} onClose={() => {}} onPrivacyChanged={onPrivacyChanged} />);
    openSummary();
    fireEvent.click(screen.getByRole("switch"));
    expect(await screen.findByText("Not authorized")).toBeInTheDocument();
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(onPrivacyChanged).not.toHaveBeenCalled();
    expect(screen.getAllByRole("radio").filter((r) => !r.disabled)).toHaveLength(4);
  });

  it("an earlier saved summary gets an honest badge and can be analysed again", () => {
    render(<TranscriptViewer t={baseT({ aiSummary: oldSummary })} onClose={() => {}} />);
    openSummary();
    expect(screen.getByText("An earlier summary.")).toBeInTheDocument();
    expect(screen.getByText("Earlier summary (source not recorded)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Analyse again…" })).toBeInTheDocument();
  });

  it("never calls a server-side summary route: the only summary request is the save (PATCH)", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: true, transcript: { _id: "t1", aiSummary: localAnalysis, privacy: "standard" } }));
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    openSummary();
    fireEvent.click(screen.getByRole("button", { name: "Generate summary" }));
    await screen.findByText("On-device wrote this.");
    await waitFor(() => expect(screen.getByText("Saved to this meeting.")).toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(fetchMock.mock.calls.every(([u]) => !/groq/i.test(String(u)))).toBe(true);
  });

  it("the transcript tab is untouched", () => {
    render(<TranscriptViewer t={baseT()} onClose={() => {}} />);
    expect(screen.getByPlaceholderText("Search transcript…")).toBeInTheDocument();
    expect(screen.getAllByText(/Priya/).length).toBeGreaterThan(0);
  });
});
