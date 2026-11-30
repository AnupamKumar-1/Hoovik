import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({ configured: true, summarize: null }));
vi.mock("../lib/firebase.js", () => ({ isFirebaseConfigured: () => h.configured }));
vi.mock("../ai/services/hybrid.js", () => ({ getHybridService: () => ({ summarize: (...a) => h.summarize(...a) }) }));

import DemoPage from "./Demo.jsx";
import { clearRecords, recordRun } from "../ai/services/telemetry.js";

const analysis = (extra = {}) => ({
  summary: "A short summary of the meeting.",
  key_points: ["One key point"],
  insights: {
    dominant_emotion: "joy",
    emotion_distribution: { joy: 100 },
    emotional_moments: [{ emotion: "joy", text: "Great news", start: 3 }],
    speaker_stats: { Priya: { turns: 2, word_count: 20, dominant_emotion: "joy" }, Marcus: { turns: 1, word_count: 9, dominant_emotion: "joy" } },
    top_topics: [],
    discrepancies: [],
    total_words: 29,
    speaking_pace_wpm: 120,
    total_duration_sec: 60,
  },
  decisions: [{ text: "Ship the beta on 5 December" }],
  action_items: [{ task: "Fix the onboarding crash", owner: "Marcus", deadline: "Wednesday", ownerGrounding: "anchored" }],
  provenance: { source: "on-device", policy: "local-only", mode: "only_on_device", chunkCount: 1, receipt: null, redaction: null },
  ...extra,
});
const done = (a = analysis()) => ({ status: "done", analysis: a, meta: { source: "on-device" } });
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const answerResult = (text = "The beta ships on 5 December.") => ({
  status: "done",
  answer: { found: true, text, quotes: [{ text: "ship the beta", evidence: { status: "verified", segment: 0, start: 3, end: 8, speaker: "Priya" } }], grounded: true },
  sources: [],
  meta: { source: "on-device" },
  receipt: null,
});
const fakeAskService = (over = {}) => {
  let chat = [];
  return {
    ask: vi.fn(async ({ question }) => {
      chat = [...chat, { id: `u${chat.length}`, role: "user", content: question }, { id: `a${chat.length}`, role: "assistant", content: "The beta ships on 5 December.", found: true, quotes: [{ text: "ship the beta", evidence: { status: "verified", segment: 0, start: 3, end: 8, speaker: "Priya" } }], provenance: { source: "on-device", policy: "ask-before-cloud", mode: "prefer_on_device" } }];
      return answerResult();
    }),
    history: vi.fn(async () => chat),
    clearHistory: vi.fn(async () => { chat = []; }),
    previewCloud: vi.fn(async () => null),
    ...over,
  };
};
const renderPage = (askService = fakeAskService()) => render(<MemoryRouter><DemoPage askService={askService} /></MemoryRouter>);
const typeQuestion = (text) => fireEvent.change(screen.getByLabelText("Question about this meeting"), { target: { value: text } });
const ask = () => act(async () => { click("Ask"); });
const SAMPLE_RADIOS = /Founders sync|Agenda meeting|Contract call|Vague follow-ups|One very long turn|Very long meeting/;
const sampleRadios = () => screen.getAllByRole("radio", { name: SAMPLE_RADIOS });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const generate = () => act(async () => { click("Generate summary"); });

let fetchMock;
beforeEach(() => {
  h.configured = true;
  h.summarize = vi.fn(async () => done());
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  clearRecords();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DemoPage: layout", () => {
  it("has one h1, a main landmark, and the three steps in order", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("main")).toBeInTheDocument();
    const h2 = screen.getAllByRole("heading", { level: 2 }).map((n) => n.textContent);
    expect(h2.slice(0, 2)).toEqual(["1. Pick a transcript", "2. Choose where it runs"]);
    expect(h2).toContain("4. Ask this meeting");
    expect(h2).toContain("Run metrics");
  });

  it("links home and to sign in, and sets the page title", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Hoovik home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth");
    expect(document.title).toBe("Live demo | Hoovik");
  });

  it("says nothing is saved and that the samples are made up", () => {
    renderPage();
    expect(screen.getByText(/does not save your transcript or summary\. Sample meetings are made up/)).toBeInTheDocument();
  });

  it("starts on the first sample with the same controls the signed-in viewer has", () => {
    renderPage();
    expect(screen.getByRole("radio", { name: /Founders sync/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Local, ask before cloud/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
    expect(screen.getByRole("switch", { name: /Confidential meeting/ })).toBeInTheDocument();
    expect(screen.getByText(/Transcript: 21 turns/)).toBeInTheDocument();
  });

  it("no longer shows the on-device setup instructions", () => {
    renderPage();
    expect(screen.queryByText("Run it on your device")).toBeNull();
    expect(screen.queryByText("chrome://flags/#gemma4-for-built-in-ai")).toBeNull();
    expect(document.querySelector(".dm-howto")).toBeNull();
  });

  it("does not name the on-device model or promise a download time", () => {
    renderPage();
    expect(document.body.textContent).not.toMatch(/Gemini Nano/i);
    expect(document.body.textContent).not.toMatch(/about 5 minutes/);
  });

  it("links to the Ask and metrics sections", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Ask this meeting" })).toHaveAttribute("href", "#dm-ask");
    expect(screen.getByRole("link", { name: "Run metrics" })).toHaveAttribute("href", "#dm-metrics");
    expect(document.getElementById("dm-ask")).not.toBeNull();
    expect(document.getElementById("dm-metrics")).not.toBeNull();
  });
});

describe("DemoPage: tabs", () => {
  const tab = (name) => screen.getByRole("tab", { name });
  const renderSettled = () => act(async () => { renderPage(); });
  const paneOff = (id) => document.getElementById(id).classList.contains("dm-pane--off");

  it("starts on the Summary tab with the Q&A pane hidden", async () => {
    await renderSettled();
    expect(tab("Summary")).toHaveAttribute("aria-selected", "true");
    expect(tab("Meeting Q&A")).toHaveAttribute("aria-selected", "false");
    expect(paneOff("dm-pane-summary")).toBe(false);
    expect(paneOff("dm-pane-ask")).toBe(true);
  });

  it("the Meeting Q&A tab shows the Ask pane and hides the summary pane", async () => {
    await renderSettled();
    fireEvent.click(tab("Meeting Q&A"));
    expect(tab("Meeting Q&A")).toHaveAttribute("aria-selected", "true");
    expect(tab("Summary")).toHaveAttribute("aria-selected", "false");
    expect(paneOff("dm-pane-ask")).toBe(false);
    expect(paneOff("dm-pane-summary")).toBe(true);
  });

  it("the Summary tab brings the summary pane back", async () => {
    await renderSettled();
    fireEvent.click(tab("Meeting Q&A"));
    fireEvent.click(tab("Summary"));
    expect(tab("Summary")).toHaveAttribute("aria-selected", "true");
    expect(paneOff("dm-pane-summary")).toBe(false);
    expect(paneOff("dm-pane-ask")).toBe(true);
  });

  it("the Ask this meeting link in the header opens the Q&A tab", async () => {
    await renderSettled();
    fireEvent.click(screen.getByRole("link", { name: "Ask this meeting" }));
    expect(tab("Meeting Q&A")).toHaveAttribute("aria-selected", "true");
    expect(paneOff("dm-pane-ask")).toBe(false);
  });
});

describe("DemoPage: without Firebase configuration", () => {
  beforeEach(() => { h.configured = false; });

  it("shows a clear notice instead of the run controls, and still offers samples and metrics", () => {
    renderPage();
    expect(screen.getByText("Analysis is not set up on this deployment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate summary" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText("Questions are not set up on this deployment")).toBeInTheDocument();
    expect(screen.queryByLabelText("Question about this meeting")).toBeNull();
    expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Run metrics" })).toBeInTheDocument();
  });
});

describe("DemoPage: running", () => {
  it("runs with the chosen policy, as a standard transcript, with no cloud consent", async () => {
    renderPage();
    await generate();
    expect(h.summarize).toHaveBeenCalledTimes(1);
    expect(h.summarize.mock.calls[0][0]).toMatchObject({ policy: "ask-before-cloud", privacy: "standard", phase: "local", cloudConsent: false });
    expect(h.summarize.mock.calls[0][0].segments.length).toBe(21);
  });

  it("shows the finished summary with its badge, decisions and action items", async () => {
    renderPage();
    await generate();
    expect(screen.getByRole("heading", { name: "3. Summary" })).toBeInTheDocument();
    expect(screen.getByText("A short summary of the meeting.")).toBeInTheDocument();
    expect(screen.getByText("Made on this device")).toBeInTheDocument();
    expect(screen.getByText("Ship the beta on 5 December")).toBeInTheDocument();
    expect(screen.getByText("Fix the onboarding crash")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Analyse again…" })).toBeInTheDocument();
  });

  it("makes no network request of its own and saves nothing", async () => {
    renderPage();
    await generate();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it("shows sample emotion data, because the samples carry it", async () => {
    renderPage();
    await generate();
    expect(screen.getByText("EMOTIONAL BREAKDOWN")).toBeInTheDocument();
    expect(screen.getByText("mood")).toBeInTheDocument();
  });

  it("locks the transcript choice while a run is in progress, then unlocks it", async () => {
    const gate = deferred();
    h.summarize = vi.fn(() => gate.promise);
    renderPage();
    click("Generate summary");
    for (const r of sampleRadios()) expect(r).toBeDisabled();
    expect(screen.getByLabelText("Or paste your own")).toBeDisabled();
    await act(async () => { gate.resolve(done()); await gate.promise; });
    expect(screen.getByRole("radio", { name: /Agenda meeting/ })).toBeEnabled();
    expect(screen.getByLabelText("Or paste your own")).toBeEnabled();
  });

  it("choosing another sample clears the old summary and starts clean", async () => {
    renderPage();
    await generate();
    expect(screen.getByText("A short summary of the meeting.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Vague follow-ups/ }));
    expect(screen.queryByText("A short summary of the meeting.")).toBeNull();
    expect(screen.queryByRole("heading", { name: "3. Summary" })).toBeNull();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
    expect(screen.getByText(/Transcript: 8 turns/)).toBeInTheDocument();
  });

  it("the long sample goes to the service as is, so the too-long state is the real one", async () => {
    h.summarize = vi.fn(async () => ({ status: "too-long", error: { code: "TOO_LONG", message: "This meeting is too long to analyse on this device." } }));
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /Very long meeting/ }));
    await generate();
    expect(screen.getByRole("alert")).toHaveTextContent("This meeting is too long");
    expect(h.summarize.mock.calls[0][0].segments.length).toBeGreaterThan(100);
  });

  it("a failed run shows the problem and no summary", async () => {
    h.summarize = vi.fn(async () => ({ status: "failed", error: { code: "MALFORMED_OUTPUT", message: "The model returned something unusable." } }));
    renderPage();
    await generate();
    expect(screen.getByRole("alert")).toHaveTextContent("The summary could not be made");
    expect(screen.queryByRole("heading", { name: "3. Summary" })).toBeNull();
  });

  it("the confidential switch is local to the page and locks the policy to local only", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("switch", { name: /Confidential meeting/ }));
    await screen.findByText("On");
    expect(screen.getByRole("switch")).toBeChecked();
    expect(screen.getByRole("radio", { name: /Local only/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Local, ask before cloud/ })).toBeDisabled();
    await generate();
    expect(h.summarize.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "confidential" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("DemoPage: pasted text", () => {
  const paste = (text) => {
    fireEvent.change(screen.getByLabelText("Or paste your own"), { target: { value: text } });
    click("Use pasted text");
  };

  it("analyses the pasted turns and unselects every sample", async () => {
    renderPage();
    paste("Priya: We ship on Friday.\nMarcus: I will fix the crash by Wednesday.");
    for (const r of sampleRadios()) expect(r).not.toBeChecked();
    expect(sampleRadios()).toHaveLength(6);
    expect(screen.getByText(/Transcript: 2 turns/)).toBeInTheDocument();
    await generate();
    const { segments } = h.summarize.mock.calls[0][0];
    expect(segments.map((s) => s.speaker)).toEqual(["Priya", "Marcus"]);
  });

  it("shows no mood or emotion cards for pasted text, since there is no emotion data", async () => {
    renderPage();
    paste("Priya: We ship on Friday.\nMarcus: I will fix the crash by Wednesday.");
    await generate();
    expect(screen.getByText("A short summary of the meeting.")).toBeInTheDocument();
    expect(screen.queryByText("mood")).toBeNull();
    expect(screen.queryByText("EMOTIONAL BREAKDOWN")).toBeNull();
    expect(screen.queryByText("NOTABLE MOMENTS")).toBeNull();
    const speakerCards = document.querySelectorAll(".tv-speaker-card");
    expect(speakerCards.length).toBe(2);
    for (const c of speakerCards) expect(c.textContent).not.toMatch(/Joy|Neutral/);
  });

  it("says so when no speaker names were found", () => {
    renderPage();
    paste("We should ship on Friday and fix the crash first.");
    expect(screen.getByText(/No speaker names were found/)).toBeInTheDocument();
  });

  it("does not show that note when names were found", () => {
    renderPage();
    paste("Priya: Hello there.");
    expect(screen.queryByText(/No speaker names were found/)).toBeNull();
  });

  it("an empty paste is refused with a message and nothing changes", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Or paste your own"), { target: { value: " " } });
    expect(screen.getByRole("button", { name: "Use pasted text" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Founders sync/ })).toBeChecked();
  });

  it("going back to a sample after pasting restores the sample", () => {
    renderPage();
    paste("Priya: Hello there.");
    fireEvent.click(screen.getByRole("radio", { name: /Founders sync/ }));
    expect(screen.getByRole("radio", { name: /Founders sync/ })).toBeChecked();
    expect(screen.getByText(/Transcript: 21 turns/)).toBeInTheDocument();
  });

  it("a sensitive paste starts on local only, and says why", () => {
    renderPage();
    paste("Maria: Email me at maria.lopez@northwind-legal.example or call +1 (415) 555-0137.\nRahul: My passport number is 884-22-1907 and the settlement is $48,500. This is privileged.");
    expect(screen.getByRole("radio", { name: /Local only/ })).toBeChecked();
    expect(screen.getByText(/Local only is preselected/)).toBeInTheDocument();
  });
});

describe("DemoPage: ask this meeting", () => {
  it("is shown with the transcript on the page, starter questions and no network request", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "4. Ask this meeting" })).toBeInTheDocument();
    expect(screen.getByLabelText("Question about this meeting")).toBeEnabled();
    expect(screen.getByRole("group", { name: "Example questions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks with the page's transcript, the default policy and the standard privacy setting", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    typeQuestion("  When does the beta ship?  ");
    await ask();
    expect(svc.ask).toHaveBeenCalledTimes(1);
    const call = svc.ask.mock.calls[0][0];
    expect(call).toMatchObject({ question: "When does the beta ship?", policy: "ask-before-cloud", privacy: "standard", phase: "local", cloudConsent: false });
    expect(call.segments.length).toBe(21);
    expect(call.transcriptId).toMatch(/^demo-/);
  });

  it("shows the answer with its verified quote and where it was made", async () => {
    renderPage();
    typeQuestion("When does the beta ship?");
    await ask();
    expect(await screen.findByText("The beta ships on 5 December.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Quotes from the transcript" })).getByText(/ship the beta/)).toBeInTheDocument();
    expect(screen.getByText("Made on this device")).toBeInTheDocument();
  });

  it("a starter question asks straight away", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    await act(async () => { click("What were the main decisions?"); });
    expect(svc.ask.mock.calls[0][0]).toMatchObject({ question: "What were the main decisions?" });
  });

  it("works without making a summary first", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    typeQuestion("Who owns the crash fix?");
    await ask();
    expect(svc.ask).toHaveBeenCalledTimes(1);
    expect(h.summarize).not.toHaveBeenCalled();
  });

  it("the confidential switch also makes questions on-device only", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    fireEvent.click(screen.getByRole("switch", { name: /Confidential meeting/ }));
    await screen.findByText("On");
    expect(screen.getByText(/answers are made on this device only/)).toBeInTheDocument();
    typeQuestion("Anything?");
    await ask();
    expect(svc.ask.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "confidential" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("locks the transcript choice while a question is running, then unlocks it", async () => {
    const gate = deferred();
    const svc = fakeAskService({ ask: vi.fn(() => gate.promise) });
    renderPage(svc);
    typeQuestion("When does the beta ship?");
    click("Ask");
    for (const r of sampleRadios()) expect(r).toBeDisabled();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeDisabled();
    await act(async () => { gate.resolve(answerResult()); await gate.promise; });
    expect(screen.getByRole("radio", { name: /Agenda meeting/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
  });

  it("choosing another transcript starts an empty chat on the new one", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    typeQuestion("When does the beta ship?");
    await ask();
    expect(await screen.findByText("The beta ships on 5 December.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Vague follow-ups/ }));
    expect(screen.queryByText("The beta ships on 5 December.")).toBeNull();
    typeQuestion("Who owns what?");
    await ask();
    const [first, second] = svc.ask.mock.calls.map((c) => c[0]);
    expect(second.transcriptId).not.toBe(first.transcriptId);
    expect(second.segments.length).toBe(8);
  });

  it("asks about pasted text too", async () => {
    const svc = fakeAskService();
    renderPage(svc);
    fireEvent.change(screen.getByLabelText("Or paste your own"), { target: { value: "Priya: We ship on Friday.\nMarcus: I will fix the crash by Wednesday." } });
    click("Use pasted text");
    typeQuestion("What did Marcus promise?");
    await ask();
    expect(svc.ask.mock.calls[0][0].segments.map((x) => x.speaker)).toEqual(["Priya", "Marcus"]);
  });

  it("with the real service, keeps the chat in memory and never touches IndexedDB or storage", async () => {
    const open = vi.fn(() => { throw new Error("IndexedDB must not be used on the demo page"); });
    vi.stubGlobal("indexedDB", { open });
    render(<MemoryRouter><DemoPage /></MemoryRouter>);
    await act(async () => {});
    expect(open).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("DemoPage: metrics", () => {
  it("shows a run recorded by the service, live", async () => {
    h.summarize = vi.fn(async () => {
      recordRun({ requestId: "run-1", policy: "ask-before-cloud", source: "on-device", status: "done", success: true, latencyMs: 3100, inputChars: 1900, chunkCount: 1, aiRequests: 0, verdict: "local-verified" });
      return done();
    });
    renderPage();
    expect(screen.getByText(/No runs yet/)).toBeInTheDocument();
    await generate();
    const table = screen.getByRole("table");
    expect(within(table).getByText("3.1 s")).toBeInTheDocument();
    expect(within(table).getByText("Stayed on device")).toBeInTheDocument();
  });

  it("labels each run as a summary or a question", async () => {
    renderPage();
    act(() => {
      recordRun({ requestId: "s-1", policy: "local-only", source: "on-device", status: "done", success: true });
      recordRun({ requestId: "q-1", task: "rag", policy: "local-only", source: "on-device", status: "done", success: true });
    });
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Summary")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Ask")).toBeInTheDocument();
  });
});

describe("DemoPage: preview", () => {
  it("shows a limited preview of a long transcript and says how much is not shown", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /Very long meeting/ }));
    const details = document.querySelector(".dm-preview");
    expect(details.querySelectorAll("li").length).toBe(8);
    expect(within(details).getByText(/…and \d+ more turns\./)).toBeInTheDocument();
  });

  it("cuts a very long turn in the preview", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /One very long turn/ }));
    const items = [...document.querySelectorAll(".dm-turns li")];
    expect(items.some((li) => li.textContent.endsWith("…"))).toBe(true);
    expect(Math.max(...items.map((li) => li.textContent.length))).toBeLessThan(400);
  });

  it("says 'turn' for a single turn", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Or paste your own"), { target: { value: "Priya: Hello there." } });
    click("Use pasted text");
    expect(screen.getByText(/Transcript: 1 turn, /)).toBeInTheDocument();
    expect(screen.queryByText(/more turn/)).toBeNull();
  });
});
