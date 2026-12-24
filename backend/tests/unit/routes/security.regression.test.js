import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";

vi.mock("../../../src/models/meeting.model.js", () => ({
    Meeting: { verifyHostSecret: vi.fn(async (code, secret) => (code === "ABCD1234" && secret === "good" ? {} : null)) },
}));
vi.mock("../../../src/controllers/user.controller.js", () => ({
    addParticipant: vi.fn(),
    getMeetings: vi.fn((_req, res) => res.json({ meetings: [] })),
    upsertMeeting: vi.fn(),
}));
vi.mock("../../../src/utils/tokenBlacklist.utils.js", () => ({ isTokenBlacklisted: vi.fn() }));

import proxyRoutes from "../../../src/routes/transcriptProxy.routes.js";
import meetingsRoutes from "../../../src/routes/meetings.routes.js";

let server;
let base;

beforeAll(async () => {
    const app = express();
    app.use("/proxy", proxyRoutes);
    app.use("/meetings", meetingsRoutes);
    await new Promise((resolve) => (server = app.listen(0, "127.0.0.1", resolve)));
    base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

const post = (query, secret, fields) => {
    const form = new FormData();
    Object.entries(fields).forEach(([k, v]) => form.append(k, v));
    return fetch(`${base}/proxy${query}`, { method: "POST", headers: { "x-host-secret": secret }, body: form });
};

describe("GET /meetings", () => {
    it("requires authentication", async () => {
        const res = await fetch(`${base}/meetings`);
        expect(res.status).toBe(401);
    });
});

describe("transcript proxy", () => {
    it("rejects before the upload is parsed", async () => {
        const res = await post("?meeting_code=ABCD1234", "bad", {
            a: new Blob(["1"]), b: new Blob(["1"]), c: new Blob(["1"]), d: new Blob(["1"]),
            e: new Blob(["1"]), f: new Blob(["1"]), g: new Blob(["1"]), h: new Blob(["1"]),
            i: new Blob(["1"]), j: new Blob(["1"]), k: new Blob(["1"]),
        });
        expect(res.status).toBe(403);
    });

    it("rejects a body meeting code that differs from the authorized one", async () => {
        vi.stubEnv("Ts_SERVICE_URL", "http://127.0.0.1:1");
        const res = await post("?meeting_code=ABCD1234", "good", { meeting_code: "FFFF0000" });
        expect(res.status).toBe(403);
        vi.unstubAllEnvs();
    });
});
