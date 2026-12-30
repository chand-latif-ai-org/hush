import "fake-indexeddb/auto";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head><meta name=theme-color></head><body><div id=root></div></body></html>", {
  pretendToBeVisual: true,
  url: "https://write.example.com/",
});
const g = globalThis as any;
for (const k of ["window", "document", "HTMLElement", "Node", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "localStorage", "Window"]) {
  try { g[k] = (dom.window as any)[k]; } catch {}
}
Object.defineProperty(g, "navigator", { value: dom.window.navigator, configurable: true });
// The phone is offline.
Object.defineProperty(dom.window.navigator, "onLine", { value: false, configurable: true });
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.window.matchMedia = g.matchMedia;
g.IS_REACT_ACT_ENVIRONMENT = true;

const replaced: string[] = [];
let pathname = "/";
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ replace: (p: string) => replaced.push(p), push: (p: string) => replaced.push(p) }),
    usePathname: () => pathname,
  },
});

// Offline with an expired token, Supabase keeps retrying the refresh, so getSession doesn't answer.
const chan: any = { on: () => chan, subscribe: () => chan };
const fakeClient = {
  auth: {
    getSession: () => new Promise(() => {}),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  },
  channel: () => chan,
  removeChannel: async () => {},
  from: () => { throw new Error("offline"); },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("offline, the app opens at once for the last signed-in user even while Supabase waits", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { __setClient } = await import("../src/lib/supabase");
  __setClient(fakeClient);
  const { AppProvider, useApp } = await import("../src/components/AppProvider");
  localStorage.setItem("hush-user", JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", email: "me@example.com" }));
  function Probe() {
    const { user } = useApp();
    return React.createElement("p", { id: "probe" }, user ? `writing as ${user.email}` : "no user");
  }
  const root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root.render(React.createElement(AppProvider, null, React.createElement(Probe)));
    await sleep(50);
  });
  assert.equal(document.getElementById("probe")?.textContent, "writing as me@example.com");
  assert.deepEqual(replaced, [], "no redirect to sign-in");
  await act(async () => root.unmount());
});

test("offline with nobody remembered, sign-in shows after a short wait instead of a blank screen", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { AppProvider } = await import("../src/components/AppProvider");
  localStorage.removeItem("hush-user");
  replaced.length = 0;
  const root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root.render(React.createElement(AppProvider, null, React.createElement("p", { id: "probe2" }, "app")));
  });
  await act(async () => {
    await sleep(4300);
  });
  assert.ok(replaced.includes("/login"), "goes to sign-in");
  await act(async () => root.unmount());
});
