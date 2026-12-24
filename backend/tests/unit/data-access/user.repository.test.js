import { describe, it, expect, vi } from "vitest";

vi.mock("../../../src/models/meeting.model.js", () => ({ Meeting: { find: vi.fn() } }));
vi.mock("../../../src/models/user.model.js", () => ({ User: {} }));

import { Meeting } from "../../../src/models/meeting.model.js";
import { findMeetingsForUser } from "../../../src/data-access/user.repository.js";

describe("findMeetingsForUser", () => {
    it("never includes other users' active meetings", async () => {
        const chain = { sort: () => chain, limit: () => chain, populate: () => chain, lean: () => chain, exec: async () => [] };
        Meeting.find.mockReturnValue(chain);
        await findMeetingsForUser("id", "id", false, 10);
        expect(JSON.stringify(Meeting.find.mock.calls[0][0])).not.toContain("active");
    });
});
