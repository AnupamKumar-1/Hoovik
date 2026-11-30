import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";

vi.mock("./lib/firebase.js", () => ({ isFirebaseConfigured: () => false }));

// The server never answers in these tests. `get` rejects with a 401 after the interceptors are registered,
// the way a stale login token is rejected by the real server.
const net = vi.hoisted(() => ({ calls: [] }));
vi.mock("axios", () => {
  const make = () => {
    const onError = [];
    return {
      interceptors: {
        request: { use: () => 0 },
        response: { use: (_ok, err) => onError.push(err) - 1, eject: () => {} },
      },
      get: async (url) => {
        net.calls.push(url);
        await Promise.resolve();
        const e = { response: { status: 401 } };
        for (const f of onError) {
          try { await f?.(e); } catch { /* the interceptor rethrows */ }
        }
        throw e;
      },
      post: async () => ({ status: 200, data: {} }),
    };
  };
  return { default: { create: make } };
});

import App from "./App";

beforeEach(() => {
  localStorage.clear();
  net.calls.length = 0;
});
afterEach(() => {
  cleanup();
  window.history.pushState({}, "", "/");
});

describe("public demo route", () => {
  it("loads without a login token, and does not redirect to /auth", () => {
    window.history.pushState({}, "", "/demo");
    expect(localStorage.getItem("token")).toBeNull();
    render(<App />);
    expect(screen.getByRole("heading", { level: 1, name: /made on your device/ })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/demo");
  });

  it("a stale login token does not send a visitor to /auth when the server rejects it", async () => {
    localStorage.setItem("token", "stale.token.value");
    window.history.pushState({}, "", "/demo");
    render(<App />);
    await waitFor(() => expect(net.calls).toContain("/users/me"));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(window.location.pathname).toBe("/demo");
    expect(screen.getByRole("heading", { level: 1, name: /made on your device/ })).toBeInTheDocument();
  });

  it("the same holds with a trailing slash in the address", async () => {
    localStorage.setItem("token", "stale.token.value");
    window.history.pushState({}, "", "/demo/");
    render(<App />);
    await waitFor(() => expect(net.calls).toContain("/users/me"));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(window.location.pathname).toBe("/demo/");
    expect(screen.getByRole("heading", { level: 1, name: /made on your device/ })).toBeInTheDocument();
  });

  it("a stale token on a protected page still sends the visitor to /auth", async () => {
    localStorage.setItem("token", "stale.token.value");
    window.history.pushState({}, "", "/history");
    render(<App />);
    await waitFor(() => expect(net.calls).toContain("/users/me"));
    await waitFor(() => expect(window.location.pathname).toBe("/auth"));
  });

  it("without a token the demo asks the server for nothing", async () => {
    window.history.pushState({}, "", "/demo");
    render(<App />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(net.calls).toEqual([]);
  });

  it("the protected routes still send a visitor without a token to /auth", () => {
    for (const path of ["/home", "/history", "/room/abc"]) {
      window.history.pushState({}, "", path);
      const { unmount } = render(<App />);
      expect(window.location.pathname).toBe("/auth");
      unmount();
    }
  });

  it("the landing page links to the demo", () => {
    window.history.pushState({}, "", "/");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Live demo" }));
    expect(window.location.pathname).toBe("/demo");
    expect(screen.getByRole("heading", { level: 1, name: /made on your device/ })).toBeInTheDocument();
  });

  it("the demo links back to the landing page", () => {
    window.history.pushState({}, "", "/demo");
    render(<App />);
    fireEvent.click(screen.getByRole("link", { name: "Hoovik home" }));
    expect(window.location.pathname).toBe("/");
    expect(screen.getByAltText("Hoovik")).toBeInTheDocument();
  });
});
