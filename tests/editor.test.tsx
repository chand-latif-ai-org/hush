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

test("selected text can be dimmed and undimmed, and markers stay hidden and paired", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Editor, toggleDimSelection } = await import("../src/components/Editor");
  const { EditorSelection } = await import("@codemirror/state");
  const ref = React.createRef<any>();
  const changes: string[] = [];
  const root = createRoot(document.getElementById("root")!);
  const text = "Keep this. Dim this part. Keep end.";
  await act(async () => {
    root.render(React.createElement(Editor, { ref, docKey: "d2", initialText: text, onChange: (t: string) => changes.push(t), focusMode: "off", typewriter: false }));
  });
  const view = ref.current.view();
  // jsdom has no layout: give the editor a box so the button can be placed.
  view.coordsAtPos = () => ({ left: 100, right: 110, top: 200, bottom: 220 });
  view.scrollDOM.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 600, width: 600, height: 800 });
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const from = text.indexOf("Dim");
  const to = from + "Dim this part.".length;
  await act(async () => {
    view.dispatch({ selection: EditorSelection.range(from, to) });
    await settle();
  });
  assert.ok(document.querySelector(".dim-pill"), "Dim button shows for a selection");
  assert.match(document.querySelector(".dim-pill")!.textContent!, /^Dim$/);
  await act(async () => {
    (document.querySelector(".dim-pill") as HTMLButtonElement).click();
    await settle();
  });
  assert.equal(ref.current.getText(), "Keep this. {~Dim this part.~} Keep end.");
  assert.equal(changes.at(-1), "Keep this. {~Dim this part.~} Keep end.", "dimming is saved like any edit");
  assert.equal(document.querySelector(".cm-dimmed")?.textContent, "Dim this part.");
  assert.ok(!document.querySelector(".cm-content")!.textContent!.includes("{~"), "markers are hidden");
  assert.match(document.querySelector(".dim-pill")!.textContent!, /Undim/, "button offers Undim on dimmed text");

  // Backspace right after the dimmed run deletes the full stop, not the hidden marker.
  const afterClose = ref.current.getText().indexOf("~}") + 2;
  const { keymap } = await import("@codemirror/view");
  await act(async () => {
    view.dispatch({ selection: EditorSelection.cursor(afterClose) });
    const bindings = view.state.facet(keymap).flat().filter((b: any) => b.key === "Backspace");
    for (const b of bindings) if (b.run(view)) break;
  });
  assert.equal(ref.current.getText(), "Keep this. {~Dim this part~} Keep end.");
  await act(async () => {
    view.dispatch({ changes: { from: ref.current.getText().indexOf("part") + 4, insert: "." } });
  });
  // Simulate deleting a selection that swallows only the closing marker.
  const t2 = ref.current.getText();
  const cut = t2.indexOf("part.");
  await act(async () => {
    view.dispatch({ changes: { from: cut, to: t2.indexOf(" Keep end") }, userEvent: "delete.selection" });
  });
  assert.equal(ref.current.getText(), "Keep this. {~Dim this ~} Keep end.", "closing marker is put back");

  // Undim the whole run.
  const t3 = ref.current.getText();
  await act(async () => {
    toggleDimSelection(view, { from: t3.indexOf("Dim"), to: t3.indexOf("~}") });
  });
  assert.equal(ref.current.getText(), "Keep this. Dim this  Keep end.");
  await act(async () => root.unmount());
});
