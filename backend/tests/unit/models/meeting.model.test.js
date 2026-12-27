import { describe, it, expect, vi } from "vitest";

function matchesCleanupFilter(doc, filter) {
  if (doc.active !== filter.active) return false;
  if (!(doc.updatedAt < filter.updatedAt.$lt)) return false;
  if ((doc.ownerId ?? null) !== filter.ownerId) return false;
  if ((doc.host ?? null) !== filter.host) return false;
  if ((doc.hostInfo?.userId ?? null) !== filter["hostInfo.userId"]) return false;

  const hasSignedInParticipant = (doc.participants || []).some(
    (p) =>
      (p.userId !== undefined && p.userId !== null && p.userId !== "") ||
      (p.meta?.userId !== undefined && p.meta?.userId !== null && p.meta?.userId !== "")
  );
  return !hasSignedInParticipant;
}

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

  it("excludes user-owned and signed-in participant meetings from cleanupOldMeetings", async () => {
    const { Meeting } = await import("../../../src/models/meeting.model.js");
    const deleteManySpy = vi.spyOn(Meeting, "deleteMany").mockResolvedValue({ deletedCount: 1 });
    const now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now);

    try {
      const result = await Meeting.cleanupOldMeetings(48);
      expect(result).toEqual({ deletedCount: 1 });
      expect(deleteManySpy).toHaveBeenCalledTimes(1);

      const filter = deleteManySpy.mock.calls[0][0];
      expect(filter.active).toBe(false);
      expect(filter.updatedAt).toEqual({ $lt: new Date(now - 48 * 60 * 60 * 1000) });
      expect(filter.ownerId).toBeNull();
      expect(filter.host).toBeNull();
      expect(filter["hostInfo.userId"]).toBeNull();
      expect(filter.participants).toEqual({
        $not: {
          $elemMatch: {
            $or: [
              { userId: { $exists: true, $nin: [null, ""] } },
              { "meta.userId": { $exists: true, $nin: [null, ""] } },
            ],
          },
        },
      });

      const oldDate = new Date(now - 72 * 60 * 60 * 1000);
      expect(
        matchesCleanupFilter(
          { active: false, updatedAt: oldDate, ownerId: "user-1", participants: [] },
          filter
        )
      ).toBe(false);
      expect(
        matchesCleanupFilter(
          { active: false, updatedAt: oldDate, ownerId: null, host: "user-2", participants: [] },
          filter
        )
      ).toBe(false);
      expect(
        matchesCleanupFilter(
          { active: false, updatedAt: oldDate, ownerId: null, hostInfo: { userId: "user-3" }, participants: [] },
          filter
        )
      ).toBe(false);
      expect(
        matchesCleanupFilter(
          { active: false, updatedAt: oldDate, ownerId: null, participants: [{ userId: "user-4" }] },
          filter
        )
      ).toBe(false);
      expect(
        matchesCleanupFilter(
          { active: false, updatedAt: oldDate, ownerId: null, participants: [{ meta: { userId: "user-5" } }] },
          filter
        )
      ).toBe(false);
      expect(
        matchesCleanupFilter(
          {
            active: false,
            updatedAt: oldDate,
            ownerId: null,
            participants: [{ name: "Guest", userId: null, meta: {} }, { name: "Anon", userId: "" }],
          },
          filter
        )
      ).toBe(true);
    } finally {
      nowSpy.mockRestore();
      deleteManySpy.mockRestore();
    }
  });
});