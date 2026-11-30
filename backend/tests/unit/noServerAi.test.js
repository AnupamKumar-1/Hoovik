import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

// Summaries and Ask-this-meeting run in the browser (Firebase AI Logic). The server has no AI provider path.
// These checks keep the old Groq / Nomic / RAG stack from coming back by accident.
const ROOT = join(import.meta.dirname, "..", "..");
const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const src = walk(join(ROOT, "src")).filter((p) => p.endsWith(".js"));

describe("no server-side AI", () => {
  it("the RAG routes, controller, service and models are gone", () => {
    for (const f of ["routes/rag.routes.js", "controllers/rag.controller.js", "services/rag.service.js", "models/ragChunk.model.js", "models/ragSession.model.js"]) {
      expect(existsSync(join(ROOT, "src", f)), f).toBe(false);
    }
  });

  it("no source file mentions Groq, Nomic, BullMQ or the /rag route", () => {
    const offenders = src.filter((p) => /groq|nomic|bullmq|\/api\/v1\/rag/i.test(readFileSync(p, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("package.json and .env.example no longer carry the AI provider settings", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty("bullmq");
    expect(readFileSync(join(ROOT, ".env.example"), "utf8")).not.toMatch(/GROQ_API_KEY|NOMIC_API_KEY|RAG_/);
  });
});
