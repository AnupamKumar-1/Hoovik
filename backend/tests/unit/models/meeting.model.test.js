import { describe, it, expect, vi } from "vitest";

describe("Meeting model", () => {
  it("does not start the cleanup scheduler when imported", async () => {
    vi.resetModules();

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    try {
      await import("../../../src/models/meeting.model.js");

      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      setIntervalSpy.mockRestore();
    }
  });
});