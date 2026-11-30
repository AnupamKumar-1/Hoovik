import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAskMeeting } from "./useAskMeeting.js";

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const segments = [{ speaker: "A", text: "hello there", start: 0, end: 1 }];
const done = { status: "done", answer: { found: true, text: "ok", quotes: [] }, sources: [], meta: { source: "on-device" }, receipt: { verdict: "local-verified" } };
const saved = [{ id: "m1", role: "user", content: "q" }, { id: "m2", role: "assistant", content: "ok", found: true }];

function fakeService(over = {}) {
  let store = [];
  return {
    ask: vi.fn(async () => { store = saved; return done; }),
    history: vi.fn(async () => store),
    clearHistory: vi.fn(async () => { store = []; }),
    previewCloud: vi.fn(async () => ({ rows: [], changedRows: 0 })),
    ...over,
  };
}
const args = (o = {}) => ({ question: "Who owns it?", segments, policy: "local-only", privacy: "standard", ...o });

describe("useAskMeeting", () => {
  it("loads the saved chat for the meeting", async () => {
    const service = fakeService({ history: vi.fn(async () => saved) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await waitFor(() => expect(result.current.messages).toEqual(saved));
    expect(service.history).toHaveBeenCalledWith("t1");
  });

  it("asks with the policy, the local phase and no consent, then reloads the chat", async () => {
    const service = fakeService();
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args()); });
    expect(service.ask.mock.calls[0][0]).toMatchObject({ transcriptId: "t1", question: "Who owns it?", policy: "local-only", phase: "local", cloudConsent: false, privacy: "standard" });
    expect(result.current.state.status).toBe("idle");
    expect(result.current.state.result.answer.text).toBe("ok");
    expect(result.current.messages).toEqual(saved);
    expect(result.current.pending).toBeNull();
  });

  it("reports stages and progress while running, and exposes the pending question", async () => {
    const gate = deferred();
    let emit;
    const service = fakeService({ ask: vi.fn(({ onEvent }) => { emit = onEvent; return gate.promise; }) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    act(() => { result.current.ask(args()); });
    expect(result.current).toMatchObject({ busy: true, pending: "Who owns it?" });
    act(() => emit({ type: "stage", stage: "initialising" }));
    act(() => emit({ type: "init-progress", value: 0.5 }));
    expect(result.current.state).toMatchObject({ stage: "initialising", progress: 0.5 });
    act(() => emit({ type: "stage", stage: "selecting" }));
    expect(result.current.state).toMatchObject({ stage: "selecting", progress: null });
    act(() => emit({ type: "stage", stage: "generating" }));
    expect(result.current.state.stage).toBe("generating");
    await act(async () => { gate.resolve(done); await gate.promise; });
    expect(result.current.busy).toBe(false);
  });

  it("a second ask while one is in flight is ignored (one request only)", async () => {
    const gate = deferred();
    const service = fakeService({ ask: vi.fn(() => gate.promise) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    act(() => { result.current.ask(args()); });
    act(() => { result.current.ask(args({ question: "another" })); });
    expect(service.ask).toHaveBeenCalledTimes(1);
    await act(async () => { gate.resolve(done); await gate.promise; });
  });

  it("consent flow: consent-required builds a preview, and only approveCloud sends with consent", async () => {
    const service = fakeService({
      ask: vi.fn().mockResolvedValueOnce({ status: "consent-required", reason: "local-unavailable", error: { code: "LOCAL_UNAVAILABLE", message: "m" } }).mockResolvedValueOnce(done),
      previewCloud: vi.fn(async () => ({ rows: [{ index: 0 }], changedRows: 0 })),
    });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args({ policy: "ask-before-cloud" })); });
    expect(result.current.state.status).toBe("consent-required");
    expect(result.current.pending).toBe("Who owns it?");
    await waitFor(() => expect(result.current.cloudPreview).toEqual({ rows: [{ index: 0 }], changedRows: 0 }));
    expect(service.ask).toHaveBeenCalledTimes(1); // nothing cloud-capable has run
    await act(async () => { await result.current.approveCloud(); });
    expect(service.ask.mock.calls[1][0]).toMatchObject({ phase: "cloud", cloudConsent: true, question: "Who owns it?", policy: "ask-before-cloud" });
    expect(result.current.state.status).toBe("idle");
    expect(result.current.cloudPreview).toBeNull();
  });

  it("approveCloud does nothing unless consent is being asked for", async () => {
    const service = fakeService();
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args()); });
    await act(async () => { await result.current.approveCloud(); });
    expect(service.ask).toHaveBeenCalledTimes(1);
  });

  it("declining sends nothing and returns to idle", async () => {
    const service = fakeService({ ask: vi.fn(async () => ({ status: "consent-required", reason: "too-long" })) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args({ policy: "ask-before-cloud" })); });
    act(() => result.current.declineCloud());
    expect(result.current.state.status).toBe("idle");
    expect(result.current.pending).toBeNull();
    expect(service.ask).toHaveBeenCalledTimes(1);
  });

  it("a failed run can be retried in the local phase without consent", async () => {
    const service = fakeService({ ask: vi.fn().mockResolvedValueOnce({ status: "failed", error: { code: "MALFORMED_OUTPUT", message: "m" } }).mockResolvedValueOnce(done) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args()); });
    expect(result.current.state.status).toBe("failed");
    await act(async () => { await result.current.retry(); });
    expect(service.ask.mock.calls[1][0]).toMatchObject({ phase: "local", cloudConsent: false });
    expect(result.current.state.status).toBe("idle");
  });

  it("an exception from the service becomes a failed state, not a crash", async () => {
    const service = fakeService({ ask: vi.fn(async () => { throw new Error("boom"); }) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args()); });
    expect(result.current.state).toMatchObject({ status: "failed", error: { code: "UNKNOWN" } });
  });

  it("a history read failure does not stop asking", async () => {
    const service = fakeService({ history: vi.fn(async () => { throw new Error("no idb"); }) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await act(async () => { await result.current.ask(args()); });
    expect(result.current.state.status).toBe("idle");
  });

  it("switching meetings drops the old state and ignores a late result", async () => {
    const gate = deferred();
    const service = fakeService({ ask: vi.fn(() => gate.promise), history: vi.fn(async (id) => (id === "t2" ? [{ id: "x", role: "user", content: "t2 chat" }] : [])) });
    const { result, rerender } = renderHook(({ id }) => useAskMeeting(id, { service }), { initialProps: { id: "t1" } });
    act(() => { result.current.ask(args()); });
    rerender({ id: "t2" });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current.state.status).toBe("idle");
    await act(async () => { gate.resolve(done); await gate.promise; });
    expect(result.current.state.result).toBeNull();
    expect(result.current.messages[0].content).toBe("t2 chat");
  });

  it("clear empties the saved chat for this meeting", async () => {
    const service = fakeService({ history: vi.fn(async () => saved) });
    const { result } = renderHook(() => useAskMeeting("t1", { service }));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    await act(async () => { await result.current.clear(); });
    expect(service.clearHistory).toHaveBeenCalledWith("t1");
    expect(result.current.messages).toEqual([]);
  });

  it("does nothing without a meeting selected", async () => {
    const service = fakeService();
    const { result } = renderHook(() => useAskMeeting(null, { service }));
    await act(async () => { await result.current.clear(); });
    expect(service.history).not.toHaveBeenCalled();
    expect(service.clearHistory).not.toHaveBeenCalled();
  });
});
