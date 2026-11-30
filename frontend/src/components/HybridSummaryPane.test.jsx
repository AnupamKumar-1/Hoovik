import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act, cleanup } from "@testing-library/react";
import HybridSummaryPane from "./HybridSummaryPane.jsx";
import { shortMeeting, piiMeeting } from "../ai/golden/index.js";
import { buildReceipt } from "../ai/services/witness.js";
import { MODES, POLICIES } from "../ai/services/policy.js";

afterEach(cleanup);

const segs = shortMeeting.segments;
const analysis = { summary: "A summary.", provenance: { source: "on-device", policy: "local-only", mode: "only_on_device" } };
const done = { status: "done", analysis };
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const service = (impl) => ({ summarize: vi.fn(impl) });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
// Click and let the finished run settle, so its state updates happen inside act().
const clickAndSettle = (name) => act(async () => { click(name); });
const receipt = buildReceipt({
  observation: { methods: { fetch: true, xhr: true, resourceTiming: true }, durationMs: 50, startedAt: "2026-11-28T10:00:00.000Z", counts: { total: 0, sameOrigin: 0, firebase: 0, ai: 0, other: 0 }, hosts: { firebase: [], ai: [], other: [] } },
  policy: POLICIES.LOCAL_ONLY, mode: MODES.ONLY_ON_DEVICE, source: null, status: "unsupported",
});

describe("HybridSummaryPane: setup", () => {
  it("starts with the selector on the suggested policy and a single primary action", () => {
    render(<HybridSummaryPane segments={segs} service={service(async () => done)} />);
    expect(screen.getByRole("radio", { name: /Local, ask before cloud/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("runs with the chosen policy and the transcript's privacy, with no cloud consent", async () => {
    const svc = service(async () => done);
    render(<HybridSummaryPane segments={segs} service={svc} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    await clickAndSettle("Generate summary");
    expect(svc.summarize).toHaveBeenCalledTimes(1);
    expect(svc.summarize.mock.calls[0][0]).toMatchObject({ segments: segs, policy: "local-only", privacy: "standard", phase: "local", cloudConsent: false });
  });

  it("preselects local-only for a highly sensitive transcript, and says so", () => {
    render(<HybridSummaryPane segments={piiMeeting.segments} service={service(async () => done)} />);
    expect(screen.getByRole("radio", { name: /Local only/ })).toBeChecked();
    expect(screen.getByText(/Local only is preselected\./)).toBeInTheDocument();
  });

  it("an explicit choice wins over the sensitivity preselection", () => {
    render(<HybridSummaryPane segments={piiMeeting.segments} service={service(async () => done)} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local, ask before cloud/ }));
    expect(screen.getByRole("radio", { name: /Local, ask before cloud/ })).toBeChecked();
  });

  it("cannot start without transcript text", () => {
    render(<HybridSummaryPane segments={[]} service={service(async () => done)} />);
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeDisabled();
    expect(screen.getByText(/no transcript text to analyse/)).toBeInTheDocument();
  });
});

describe("HybridSummaryPane: running and finishing", () => {
  it("shows progress, hides the run button so it cannot be triggered twice, then delivers the analysis once", async () => {
    const gate = deferred();
    let emit;
    const svc = service(({ onEvent }) => { emit = onEvent; return gate.promise; });
    const onAnalysis = vi.fn();
    render(<HybridSummaryPane segments={segs} onAnalysis={onAnalysis} service={svc} />);
    click("Generate summary");

    expect(screen.queryByRole("button", { name: "Generate summary" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Getting ready…");
    act(() => emit({ type: "init-progress", value: 0.5 }));
    expect(screen.getByRole("progressbar", { name: "Model download" })).toHaveAttribute("aria-valuenow", "50");
    act(() => emit({ type: "stage", stage: "generating", chunk: 2, total: 3 }));
    expect(screen.getByText("Analysing part 2 of 3")).toBeInTheDocument();

    await act(async () => { gate.resolve(done); await gate.promise; });
    expect(onAnalysis).toHaveBeenCalledTimes(1);
    expect(onAnalysis).toHaveBeenCalledWith(analysis);
    expect(svc.summarize).toHaveBeenCalledTimes(1);
  });

  it("with a summary showing, the setup collapses to 'Analyse again…' and opens on request", async () => {
    render(<HybridSummaryPane segments={segs} hasAnalysis service={service(async () => done)} />);
    expect(screen.queryByRole("radio")).toBeNull();
    click("Analyse again…");
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Analyse again" })).toBeEnabled();
  });

  it("a rerun that finishes collapses the setup again", async () => {
    const svc = service(async () => done);
    const { rerender } = render(<HybridSummaryPane segments={segs} hasAnalysis service={svc} />);
    click("Analyse again…");
    await clickAndSettle("Analyse again");
    expect(svc.summarize).toHaveBeenCalledTimes(1);
    rerender(<HybridSummaryPane segments={segs} hasAnalysis service={svc} />);
    await waitFor(() => expect(screen.queryByRole("radio")).toBeNull());
    expect(screen.getByRole("button", { name: "Analyse again…" })).toBeInTheDocument();
  });
});

describe("HybridSummaryPane: consent", () => {
  const consent = { status: "consent-required", reason: "local-unavailable", error: { code: "LOCAL_UNAVAILABLE", message: "x" } };

  it("opens the consent dialog with the redaction preview when the device cannot run it", async () => {
    render(<HybridSummaryPane segments={piiMeeting.segments} service={service(async () => consent)} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local, ask before cloud/ }));
    click("Generate summary");
    const dialog = await screen.findByRole("dialog", { name: "Send this transcript to the cloud?" });
    expect(within(dialog).getByRole("table", { name: "Original and redacted text" })).toHaveTextContent("<EMAIL_1>");
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeDisabled();
  });

  it("declining keeps everything on the device: no second call, back to the start", async () => {
    const svc = service(async () => consent);
    render(<HybridSummaryPane segments={segs} service={svc} />);
    click("Generate summary");
    await screen.findByRole("dialog");
    click("Keep on this device");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(svc.summarize).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Generate summary" })).toBeEnabled();
  });

  it("'Send this once' runs a separate cloud phase with consent, and delivers the result", async () => {
    const svc = service(vi.fn().mockResolvedValueOnce(consent).mockResolvedValueOnce({ status: "done", analysis: { ...analysis, provenance: { ...analysis.provenance, source: "cloud" } } }));
    const onAnalysis = vi.fn();
    render(<HybridSummaryPane segments={segs} onAnalysis={onAnalysis} service={svc} />);
    click("Generate summary");
    await screen.findByRole("dialog");
    click("Send this once");
    await waitFor(() => expect(onAnalysis).toHaveBeenCalledTimes(1));
    expect(svc.summarize).toHaveBeenCalledTimes(2);
    expect(svc.summarize.mock.calls[1][0]).toMatchObject({ phase: "cloud", cloudConsent: true, policy: "ask-before-cloud" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("HybridSummaryPane: problems", () => {
  it("unsupported: says so, explains how to enable on-device AI, and shows the receipt", async () => {
    const svc = service(async () => ({ status: "unsupported", error: { code: "LOCAL_UNAVAILABLE", message: "The on-device model is not available in this browser." }, receipt }));
    render(<HybridSummaryPane segments={segs} service={svc} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    click("Generate summary");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("On-device analysis is not available here");
    expect(alert).toHaveTextContent("The on-device model is not available in this browser.");
    expect(alert).toHaveTextContent(/chrome:\/\/flags\/#gemma4-for-built-in-ai/);
    expect(alert).toHaveTextContent(/Choose “Local, ask before cloud”/);
    expect(screen.getByRole("region", { name: "Privacy receipt" })).toBeInTheDocument();
  });

  it("unsupported on a confidential meeting does not suggest a cloud policy", async () => {
    const svc = service(async () => ({ status: "unsupported", error: { code: "LOCAL_UNAVAILABLE", message: "m" } }));
    render(<HybridSummaryPane segments={segs} confidential service={svc} />);
    click("Generate summary");
    expect((await screen.findByRole("alert")).textContent).not.toMatch(/ask before cloud/);
  });

  it("too long: says so", async () => {
    const svc = service(async () => ({ status: "too-long", error: { code: "TOO_LONG", message: "This meeting is too long to analyse here." } }));
    render(<HybridSummaryPane segments={segs} service={svc} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    click("Generate summary");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This meeting is too long");
    expect(alert).toHaveTextContent("This meeting is too long to analyse here.");
  });

  it("failed: shows the message and 'Try again' re-runs with the same settings", async () => {
    const svc = service(vi.fn().mockResolvedValueOnce({ status: "failed", error: { code: "MALFORMED_OUTPUT", message: "The model returned an answer that could not be used." } }).mockResolvedValueOnce(done));
    const onAnalysis = vi.fn();
    render(<HybridSummaryPane segments={segs} onAnalysis={onAnalysis} service={svc} />);
    fireEvent.click(screen.getByRole("radio", { name: /Local only/ }));
    click("Generate summary");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The summary could not be made");
    click("Try again");
    await waitFor(() => expect(onAnalysis).toHaveBeenCalledTimes(1));
    expect(svc.summarize.mock.calls[1][0]).toMatchObject({ policy: "local-only", phase: "local", cloudConsent: false });
  });

  it("an unexpected throw from the service becomes a readable failure, not a crash", async () => {
    const svc = service(async () => { throw new Error("boom"); });
    render(<HybridSummaryPane segments={segs} service={svc} />);
    click("Generate summary");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong while analysing the meeting.");
  });
});

describe("HybridSummaryPane: confidential", () => {
  it("locks the policy to local-only and tells the service the meeting is confidential", async () => {
    const svc = service(async () => done);
    render(<HybridSummaryPane segments={segs} confidential service={svc} />);
    expect(screen.getByRole("radio", { name: /Local only/ })).toBeChecked();
    expect(screen.getAllByRole("radio").filter((r) => !r.disabled)).toHaveLength(1);
    await clickAndSettle("Generate summary");
    expect(svc.summarize).toHaveBeenCalledTimes(1);
    expect(svc.summarize.mock.calls[0][0]).toMatchObject({ policy: "local-only", privacy: "confidential" });
  });

  it("toggling asks the parent to save the setting", async () => {
    const onConfidentialChange = vi.fn(async () => ({ ok: true }));
    render(<HybridSummaryPane segments={segs} onConfidentialChange={onConfidentialChange} service={service(async () => done)} />);
    fireEvent.click(screen.getByRole("switch", { name: /Confidential meeting/ }));
    await waitFor(() => expect(onConfidentialChange).toHaveBeenCalledWith(true));
  });

  it("shows why a change failed and stays usable", async () => {
    const onConfidentialChange = vi.fn(async () => ({ ok: false, message: "Not authorized" }));
    render(<HybridSummaryPane segments={segs} onConfidentialChange={onConfidentialChange} service={service(async () => done)} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(await screen.findByText("Not authorized")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("switch")).toBeEnabled());
  });

  it("a rejected change is reported, not thrown", async () => {
    const onConfidentialChange = vi.fn(async () => { throw new Error("x"); });
    render(<HybridSummaryPane segments={segs} onConfidentialChange={onConfidentialChange} service={service(async () => done)} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(await screen.findByText("The privacy setting could not be changed.")).toBeInTheDocument();
  });
});

describe("HybridSummaryPane: busy reporting and demo wording", () => {
  it("reports busy while running, and not busy once finished", async () => {
    const gate = deferred();
    const onBusyChange = vi.fn();
    render(<HybridSummaryPane segments={segs} onBusyChange={onBusyChange} service={service(() => gate.promise)} />);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    click("Generate summary");
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    await act(async () => { gate.resolve(done); await gate.promise; });
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it("stays busy while the consent dialog is open and is free again after declining", async () => {
    const onBusyChange = vi.fn();
    const svc = service(async () => ({ status: "consent-required", reason: "local-unavailable", error: { code: "LOCAL_UNAVAILABLE", message: "No on-device model." } }));
    render(<HybridSummaryPane segments={segs} onBusyChange={onBusyChange} service={svc} />);
    await clickAndSettle("Generate summary");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Keep on this device/ })); });
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it("releases the lock when it is removed mid-run", () => {
    const onBusyChange = vi.fn();
    const { unmount } = render(<HybridSummaryPane segments={segs} onBusyChange={onBusyChange} service={service(() => new Promise(() => {}))} />);
    click("Generate summary");
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it("works without a busy listener", async () => {
    render(<HybridSummaryPane segments={segs} service={service(async () => done)} />);
    await clickAndSettle("Generate summary");
  });

  it("passes the demo wording through to the toggle", () => {
    render(<HybridSummaryPane segments={segs} storedOnServer={false} service={service(async () => done)} />);
    expect(screen.getByRole("switch")).toHaveAccessibleDescription(/does not save your transcript or summary/);
  });

  it("keeps the server-storage wording by default", () => {
    render(<HybridSummaryPane segments={segs} service={service(async () => done)} />);
    expect(screen.getByRole("switch")).toHaveAccessibleDescription(/still stored on Hoovik’s server/);
  });
});
