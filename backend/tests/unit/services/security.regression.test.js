import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../../src/utils/redis.utils.js", () => ({
    makeLogger: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })),
    safeRedisGet: vi.fn(),
    safeRedisSet: vi.fn(),
    safeRedisDel: vi.fn(),
    safeRedisIncr: vi.fn(),
    safeRedisExpire: vi.fn(),
    batchDel: vi.fn(),
    isRateLimited: vi.fn().mockResolvedValue(false),
}));
vi.mock("../../../src/utils/tokenBlacklist.utils.js", () => ({ blacklistAccessToken: vi.fn() }));
vi.mock("../../../src/data-access/user.repository.js", () => ({
    findUserById: vi.fn(),
    findMeetingForParticipant: vi.fn(),
    upsertMeetingByCode: vi.fn(),
    findUserWithPasswordById: vi.fn(),
    updateUserPassword: vi.fn(),
}));
vi.mock("../../../src/config/cloudinary.js", () => ({
    uploadAvatar: vi.fn(),
    destroyAvatar: vi.fn(),
    AVATAR_MAX_BYTES: 1,
    ALLOWED_FORMATS: [],
}));

import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { safeRedisGet } from "../../../src/utils/redis.utils.js";
import * as repo from "../../../src/data-access/user.repository.js";
import {
    upsertMeetingService,
    addParticipantService,
    refreshTokenService,
    changePasswordService,
} from "../../../src/services/user.service.js";

const owner = "a".repeat(24);
const other = "b".repeat(24);

beforeEach(() => vi.clearAllMocks());

describe("meeting ownership", () => {
    it("rejects an upsert by a non-owner", async () => {
        repo.findMeetingForParticipant.mockResolvedValue({ ownerId: owner });
        const result = await upsertMeetingService({ user: { _id: other }, body: { meetingCode: "ABCD1234" } });
        expect(result.status).toBe(403);
        expect(repo.upsertMeetingByCode).not.toHaveBeenCalled();
    });

    it("rejects an upsert of an ownerless meeting", async () => {
        repo.findMeetingForParticipant.mockResolvedValue({ ownerId: null, host: null });
        const result = await upsertMeetingService({ user: { _id: other }, body: { meetingCode: "ABCD1234" } });
        expect(result.status).toBe(403);
    });

    it("lets the owner upsert without returning the host secret hash", async () => {
        repo.findMeetingForParticipant.mockResolvedValue({ ownerId: owner });
        repo.upsertMeetingByCode.mockResolvedValue({ meetingCode: "ABCD1234", hostSecretHash: "h" });
        const result = await upsertMeetingService({ user: { _id: owner }, body: { meetingCode: "ABCD1234" } });
        expect(result.status).toBe(200);
        expect(result.body.meeting).toEqual({ meetingCode: "ABCD1234" });
    });

    it("does not give a participant ownership, chat or the secret hash", async () => {
        const meeting = { ownerId: null, host: null, participants: [], chat: ["x"], hostSecretHash: "h", save: vi.fn() };
        repo.findMeetingForParticipant.mockResolvedValue(meeting);
        const result = await addParticipantService({ user: { _id: other }, params: { code: "ABCD1234" }, body: {} });
        expect(meeting.ownerId).toBeNull();
        expect(meeting.host).toBeNull();
        expect(result.body.meeting.chat).toBeUndefined();
        expect(result.body.meeting.hostSecretHash).toBeUndefined();
    });
});

describe("password change", () => {
    it("rejects a refresh token issued before the change", async () => {
        safeRedisGet.mockResolvedValue(JSON.stringify({ _id: owner, tokenVersion: 0 }));
        repo.findUserById.mockResolvedValue({ _id: owner, tokenVersion: 1 });
        const result = await refreshTokenService({ cookies: { refreshToken: "old" } });
        expect(result.status).toBe(401);
    });

    it("issues new tokens to the client that changed the password", async () => {
        repo.findUserWithPasswordById.mockResolvedValue({ password: await bcrypt.hash("Passw0rdAAA", 4) });
        repo.updateUserPassword.mockResolvedValue({ _id: owner, tokenVersion: 1 });
        const result = await changePasswordService({
            user: { _id: owner },
            body: { currentPassword: "Passw0rdAAA", newPassword: "N3wPassw0rdZZ" },
        });
        expect(jwt.decode(result.body.accessToken).tokenVersion).toBe(1);
        expect(result.cookies.refreshToken.value).toBeTruthy();
    });
});
