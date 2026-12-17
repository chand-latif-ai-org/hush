import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { pretendToBeVisual: true });
const g = globalThis as any;
for (const k of ["window", "document", "navigator", "HTMLElement", "Node", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "DOMParser", "Window"]) {
  try { g[k] = (dom.window as any)[k]; } catch {}
}
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
g.window.matchMedia = g.matchMedia;
g.IS_REACT_ACT_ENVIRONMENT = true;
// CodeMirror measures layout; jsdom has none.
(dom.window as any).Range.prototype.getClientRects = () => [];
(dom.window as any).Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });

test("editor mounts with markdown, focus mode and typewriter, and reports edits", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Editor } = await import("../src/components/Editor");
  const ref = React.createRef<any>();
  const changes: string[] = [];
  const root = createRoot(document.getElementById("root")!);
  const text = "# Title\n\nFirst sentence... (aside). Second one / slash!\n\n\n**Bold** Capital Phrase";
  await act(async () => {
    root.render(
      React.createElement(Editor, { ref, docKey: "d1", initialText: text, onChange: (t: string) => changes.push(t), focusMode: "sentence", typewriter: true }),
    );
  });
  const view = ref.current.view();
  assert.ok(view, "editor view exists");
  assert.equal(ref.current.getText(), text);
  assert.ok(document.querySelector(".cm-editor.focus-on"), "focus mode class applied");
  assert.ok(document.querySelector(".cm-editor.typewriter"), "typewriter class applied");
  await act(async () => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: "\n\nNew line..." }, selection: { anchor: view.state.doc.length + 13 } });
  });
  assert.equal(changes.at(-1), text + "\n\nNew line...", "edits are reported exactly");
  assert.ok(document.querySelector(".cm-focus-active"), "active sentence is marked");
  await act(async () => {
    ref.current.setText("Replaced");
  });
  assert.equal(ref.current.getText(), "Replaced");
  assert.equal(changes.length, 1, "programmatic replacement does not count as an edit");
  await act(async () => {
    root.render(React.createElement(Editor, { ref, docKey: "d1", initialText: text, onChange: () => {}, focusMode: "off", typewriter: false }));
  });
  assert.equal(document.querySelector(".cm-editor.focus-on"), null, "focus mode turns off");
  await act(async () => root.unmount());
});
