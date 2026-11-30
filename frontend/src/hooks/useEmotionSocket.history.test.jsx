import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const sockets = [];
vi.mock("socket.io-client", () => ({
  io: vi.fn(() => {
    const handlers = {};
    const socket = { connected: true, on: (e, fn) => { handlers[e] = fn; }, off: vi.fn(), emit: vi.fn(), disconnect: vi.fn(), handlers };
    sockets.push(socket);
    return socket;
  }),
}));

const failing = { on: false };
vi.mock("../ai/services/liveHistory.js", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    createLiveHistory: (...args) => {
      const h = actual.createLiveHistory(...args);
      return { ...h, record: (...a) => { if (failing.on) throw new Error("boom"); return h.record(...a); } };
    },
  };
});

import useEmotionSocket from "./useEmotionSocket.js";

const emit = (payload) => sockets[0].handlers["emotion.result"](payload);
const reading = (pid, emotion, confidence = 0.8, extra = {}) => ({ participantId: pid, result: { emotion, confidence, ...extra } });

function setup() {
  sockets.length = 0;
  let map = {};
  const setEmotionsMap = vi.fn((fn) => { map = fn(map); });
  const hook = renderHook(() => useEmotionSocket({ setEmotionsMap, updateParticipantMediaState: vi.fn() }));
  act(() => { hook.result.current.ensureSocket("p1"); });
  return { hook, getMap: () => map };
}

describe("useEmotionSocket whole-meeting history (8b)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });

  it("keeps the whole meeting while the overlay state keeps only the last 20", () => {
    const { hook, getMap } = setup();
    for (let i = 0; i < 90; i++) {
      vi.setSystemTime(1_700_000_000_000 + i * 1000);
      emit(reading("p1", "happy"));
    }
    expect(getMap().p1).toHaveLength(20);
    const h = hook.result.current.getLiveHistory();
    expect(h.p1).toHaveLength(90);
    expect(h.p1[0].ts).toBe(1_700_000_000_000);
    expect(h.p1[89].ts).toBe(1_700_000_089_000);
  });

  it("down-samples fast streams", () => {
    const { hook } = setup();
    for (let i = 0; i < 50; i++) {
      vi.setSystemTime(1_700_000_000_000 + i * 200);
      emit(reading("p1", "happy"));
    }
    expect(hook.result.current.getLiveHistory().p1.length).toBe(10);
  });

  it("applies the same filters as the overlay: unknown labels and very low scores are not kept", () => {
    const { hook } = setup();
    emit(reading("p1", "confused", 0.9));
    emit(reading("p1", "happy", 0.01));
    emit({ participantId: "p1" });
    emit({ result: { emotion: "happy", confidence: 0.9 } });
    expect(hook.result.current.getLiveHistory()).toEqual({});
  });

  it("records modality and anomaly", () => {
    const { hook } = setup();
    emit(reading("p1", "sad", 0.7, { modality: "voice", anomaly: true }));
    expect(hook.result.current.getLiveHistory().p1[0]).toMatchObject({ label: "sad", modality: "voice", anomaly: true });
  });

  it("history is a separate copy, not the overlay state", () => {
    const { hook, getMap } = setup();
    emit(reading("p1", "happy"));
    expect(getMap().p1).toHaveLength(1);
    expect(hook.result.current.getLiveHistory().p1).toHaveLength(1);
    expect(hook.result.current.getLiveHistory()).not.toBe(getMap());
  });

  it("a failure while recording history never stops the overlay", () => {
    const { hook, getMap } = setup();
    failing.on = true;
    try {
      expect(() => emit(reading("p1", "happy", 0.8))).not.toThrow();
    } finally {
      failing.on = false;
    }
    expect(getMap().p1).toHaveLength(1);
    expect(hook.result.current.getLiveHistory()).toEqual({});
  });
});
