import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import useRecording from "./useRecording.js";

class FakeRecorder {
  constructor() { this.state = "inactive"; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; }
  addEventListener() {}
}
FakeRecorder.isTypeSupported = () => true;

const node = () => ({ connect: vi.fn(), fftSize: 0, smoothingTimeConstant: 0, getFloatTimeDomainData: vi.fn() });
class FakeAudioContext {
  constructor() { this.state = "running"; }
  createAnalyser() { return node(); }
  createMediaStreamSource() { return node(); }
  createMediaStreamDestination() { return { stream: stream("re") }; }
  close() { this.state = "closed"; }
}
function stream(trackId = "t1") { return { getAudioTracks: () => [{ id: trackId }] }; }

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("MediaStream", function MediaStream(tracks) { this.getAudioTracks = () => tracks; });
  window.AudioContext = FakeAudioContext;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const make = () => renderHook(() => useRecording({ isHost: true, roomId: "R", participantsMetaRef: { current: [] }, TRANSCRIPTS_ENABLED: true, TRANSCRIPT_ENDPOINT: "x", API_BASE: "" })).result.current;

describe("useRecording start time (8b)", () => {
  it("records when each person's recording began", () => {
    const rec = make();
    rec.startRecordingForStream("local", stream());
    vi.setSystemTime(1_700_000_090_000);
    rec.startRecordingForStream("peerA", stream("t2"));
    expect(rec.recordersRef.current.local.startedAtMs).toBe(1_700_000_000_000);
    expect(rec.recordersRef.current.peerA.startedAtMs).toBe(1_700_000_090_000);
  });

  it("keeps the first start when the same person's recorder is restarted", () => {
    const rec = make();
    rec.startRecordingForStream("peerA", stream("t1"));
    vi.setSystemTime(1_700_000_300_000);
    rec.startRecordingForStream("peerA", stream("t2"), { force: true });
    expect(rec.recordersRef.current.peerA.startedAtMs).toBe(1_700_000_000_000);
  });

  it("a person whose entry was removed starts a fresh recording with a fresh start", () => {
    const rec = make();
    rec.startRecordingForStream("local", stream());
    delete rec.recordersRef.current.local;
    vi.setSystemTime(1_700_000_200_000);
    rec.startRecordingForStream("local", stream());
    expect(rec.recordersRef.current.local.startedAtMs).toBe(1_700_000_200_000);
  });

  it("records nothing for a stream with no audio", () => {
    const rec = make();
    rec.startRecordingForStream("x", { getAudioTracks: () => [] });
    expect(rec.recordersRef.current.x).toBeUndefined();
  });
});
