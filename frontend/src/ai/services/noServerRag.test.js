import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Ask-this-meeting runs on the device. These checks keep the old server pipeline, and the browser embedding
// stack that replaced it for a while, from coming back by accident.
const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const files = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
const code = files(SRC).filter((p) => /\.(js|jsx)$/.test(p) && !/\.test\.(js|jsx)$/.test(p));

describe("no server RAG in the frontend", () => {
  it("nothing calls /api/v1/rag", () => {
    const offenders = code.filter((p) => /\/api\/v1\/rag/.test(readFileSync(p, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the old useRag hook is gone and nothing imports it", () => {
    expect(code.some((p) => /hooks[\\/]useRag\.js$/.test(p))).toBe(false);
    expect(code.filter((p) => /from\s+["'][^"']*useRag(\.js)?["']/.test(readFileSync(p, "utf8")))).toEqual([]);
  });

  it("no Nomic call exists anywhere in the app code", () => {
    expect(code.filter((p) => /api-atlas\.nomic\.ai/.test(readFileSync(p, "utf8")))).toEqual([]);
  });

  it("no Groq call exists anywhere in the app code", () => {
    // witness.js lists the Groq host so a request to it would be flagged on a privacy receipt; that is the one allowed mention.
    const offenders = code.filter((p) => !/services[\\/]witness\.js$/.test(p) && /api\.groq\.com|groq-sdk/i.test(readFileSync(p, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("no embedding stack in the frontend", () => {
  it("no source file loads an embedding library, the removed modules, or their storage", () => {
    const re = /@huggingface\/|onnxruntime|from\s+["'][^"']*[\\/](embedding|vectorStore)(\.js)?["']|hoovik-rag-vectors|VITE_RAG_EMBED/;
    expect(code.filter((p) => re.test(readFileSync(p, "utf8")))).toEqual([]);
  });

  it("the removed modules and their test helper are gone", () => {
    for (const f of ["ai/services/embedding.js", "ai/services/vectorStore.js", "ai/services/testing/fakeEmbedder.js"]) {
      expect(existsSync(join(SRC, f))).toBe(false);
    }
  });

  it("package.json has no embedding dependency and .env.example no embedding setting", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /^@huggingface\/|onnxruntime/.test(d))).toEqual([]);
    expect(readFileSync(join(ROOT, ".env.example"), "utf8")).not.toMatch(/RAG_EMBED/);
  });
});
