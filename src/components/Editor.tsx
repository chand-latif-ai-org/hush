"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  type ChangeSpec,
  type Extension,
  type Range,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  keymap,
} from "@codemirror/view";
import { defaultKeymap, deleteCharBackward, deleteCharForward, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { searchKeymap, search } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { DIM_CLOSE, DIM_OPEN, dimSpans, isDimmed, sentenceRange, stripDim, toggleDim } from "@/lib/text";

export type FocusMode = "off" | "sentence" | "paragraph";

export interface EditorHandle {
  getText(): string;
  setText(text: string, keepSelection?: boolean): void;
  focus(): void;
  view(): EditorView | null;
}

interface Props {
  docKey: string;
  initialText: string;
  onChange: (text: string) => void;
  onStats?: (text: string) => void;
  focusMode: FocusMode;
  typewriter: boolean;
  readOnly?: boolean;
}

// Markdown styling that keeps the syntax visible but quiet, like iA Writer.
const mdStyle = HighlightStyle.define([
  { tag: t.heading1, class: "cm-h1" },
  { tag: t.heading2, class: "cm-h2" },
  { tag: t.heading3, class: "cm-h3" },
  { tag: t.heading4, class: "cm-h4" },
  { tag: t.heading5, class: "cm-h5" },
  { tag: t.heading6, class: "cm-h6" },
  { tag: t.strong, class: "cm-strong" },
  { tag: t.emphasis, class: "cm-em" },
  { tag: t.strikethrough, class: "cm-strike" },
  { tag: t.quote, class: "cm-quote" },
  { tag: t.link, class: "cm-link" },
  { tag: t.url, class: "cm-md-syntax" },
  { tag: t.monospace, class: "cm-code" },
  { tag: t.processingInstruction, class: "cm-md-syntax" }, // #, **, _, >, list markers
  { tag: t.contentSeparator, class: "cm-split" },
]);

// ------------------------------------------------------------------
// Focus mode: mark only the active sentence/paragraph; CSS dims the rest.
// ------------------------------------------------------------------
const activeMark = Decoration.mark({ class: "cm-focus-active" });

function paragraphBounds(state: EditorState, pos: number): [number, number] {
  const doc = state.doc;
  let first = doc.lineAt(pos);
  let last = first;
  if (!first.text.trim()) return [first.from, first.to];
  while (first.number > 1) {
    const prev = doc.line(first.number - 1);
    if (!prev.text.trim()) break;
    first = prev;
  }
  while (last.number < doc.lines) {
    const next = doc.line(last.number + 1);
    if (!next.text.trim()) break;
    last = next;
  }
  return [first.from, last.to];
}

function focusPlugin(mode: Exclude<FocusMode, "off">) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet) this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        const pos = view.state.selection.main.head;
        const [pFrom, pTo] = paragraphBounds(view.state, pos);
        let from = pFrom;
        let to = pTo;
        if (mode === "sentence" && pTo > pFrom) {
          const text = view.state.doc.sliceString(pFrom, pTo);
          const [s, e] = sentenceRange(text, pos - pFrom);
          from = pFrom + s;
          to = pFrom + e;
        }
        const ranges: Range<Decoration>[] = [];
        if (to > from) ranges.push(activeMark.range(from, to));
        return Decoration.set(ranges);
      }
    },
    { decorations: (v) => v.decorations },
  );
}


// ------------------------------------------------------------------
// Dimmed text: {~text~} shows as quiet text with the markers hidden.
// ------------------------------------------------------------------
const dimMark = Decoration.mark({ class: "cm-dimmed" });
const hideMarker = Decoration.replace({});
const dimToggle = Annotation.define<boolean>();

/** Dim spans on the lines a range covers, in document positions. */
function spansIn(state: EditorState, from: number, to: number) {
  const out: { from: number; to: number }[] = [];
  const doc = state.doc;
  let line = doc.lineAt(from);
  for (;;) {
    for (const s of dimSpans(line.text)) out.push({ from: line.from + s.from, to: line.from + s.to });
    if (line.to >= to || line.number >= doc.lines) break;
    line = doc.line(line.number + 1);
  }
  return out;
}

const dimPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    markers: DecorationSet;
    constructor(view: EditorView) {
      [this.decorations, this.markers] = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) [this.decorations, this.markers] = this.build(u.view);
    }
    build(view: EditorView): [DecorationSet, DecorationSet] {
      const all: Range<Decoration>[] = [];
      const markers: Range<Decoration>[] = [];
      for (const { from, to } of view.visibleRanges) {
        for (const s of spansIn(view.state, from, to)) {
          const open = hideMarker.range(s.from, s.from + DIM_OPEN.length);
          const close = hideMarker.range(s.to - DIM_CLOSE.length, s.to);
          markers.push(open, close);
          all.push(open, close);
          if (s.to - DIM_CLOSE.length > s.from + DIM_OPEN.length) all.push(dimMark.range(s.from + DIM_OPEN.length, s.to - DIM_CLOSE.length));
        }
      }
      return [Decoration.set(all, true), Decoration.set(markers, true)];
    }
  },
  { decorations: (v) => v.decorations },
);

/** Move a cursor past hidden markers so Backspace and Delete remove real text. */
function skipMarkers(state: EditorState, pos: number, forward: boolean): number {
  const spans = spansIn(state, pos, pos);
  let moved = true;
  while (moved) {
    moved = false;
    for (const s of spans) {
      const marks: [number, number][] = [
        [s.from, s.from + DIM_OPEN.length],
        [s.to - DIM_CLOSE.length, s.to],
      ];
      for (const [a, b] of marks) {
        if (forward ? a === pos : b === pos) {
          pos = forward ? b : a;
          moved = true;
        }
      }
    }
  }
  return pos;
}

function deleteSkippingMarkers(forward: boolean) {
  return (view: EditorView) => {
    const sel = view.state.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty) return false;
    const pos = sel.main.head;
    const to = skipMarkers(view.state, pos, forward);
    if (to === pos) return false;
    view.dispatch({ selection: EditorSelection.cursor(to) });
    return forward ? deleteCharForward(view) : deleteCharBackward(view);
  };
}

/**
 * Keep markers in pairs. When an edit removes one marker of a run but not the
 * other, put the missing one back so the rest of the line isn't dimmed by mistake.
 */
const keepMarkersPaired = EditorState.transactionFilter.of((tr: Transaction) => {
  if (!tr.docChanged || tr.annotation(dimToggle) || !tr.isUserEvent("input") && !tr.isUserEvent("delete") && !tr.isUserEvent("move")) return tr;
  let count = 0;
  tr.changes.iterChanges(() => count++);
  if (count !== 1) return tr;
  let spec = null as ChangeSpec | null;
  let headOffset = 0;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (toA === fromA) return;
    let before = "";
    let after = "";
    for (const s of spansIn(tr.startState, fromA, toA)) {
      const openIn = s.from >= fromA && s.from + DIM_OPEN.length <= toA;
      const closeIn = s.to - DIM_CLOSE.length >= fromA && s.to <= toA;
      if (closeIn && !openIn && s.from < fromA) before = DIM_CLOSE;
      if (openIn && !closeIn && s.to > toA) after = DIM_OPEN;
    }
    if (!before && !after) return;
    const text = before + inserted.toString() + after;
    spec = { from: fromA, to: toA, insert: text };
    headOffset = fromA + before.length + inserted.length;
  });
  if (!spec) return tr;
  return { changes: spec, selection: EditorSelection.cursor(headOffset), userEvent: tr.annotation(Transaction.userEvent), scrollIntoView: true };
});

const dimExt: Extension = [
  dimPlugin,
  EditorView.atomicRanges.of((view) => view.plugin(dimPlugin)?.markers ?? Decoration.none),
  Prec.high(
    keymap.of([
      { key: "Backspace", run: deleteSkippingMarkers(false) },
      { key: "Delete", run: deleteSkippingMarkers(true) },
    ]),
  ),
  keepMarkersPaired,
  // Copied text leaves Hush without the markers.
  EditorView.clipboardOutputFilter.of((text) => stripDim(text)),
];

/** Dim the selection, or undim it if it's all dimmed already. */
export function toggleDimSelection(view: EditorView, range?: { from: number; to: number }): boolean {
  const { from, to } = range ?? view.state.selection.main;
  const edit = toggleDim(view.state.doc.toString(), from, to);
  if (!edit) return false;
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: EditorSelection.range(edit.anchor, edit.head),
    annotations: dimToggle.of(true),
    userEvent: "input.dim",
  });
  return true;
}

// ------------------------------------------------------------------
// Typewriter mode: keep the cursor line vertically centred.
// ------------------------------------------------------------------
const typewriterExt: Extension = [
  EditorView.editorAttributes.of({ class: "typewriter" }),
  EditorView.updateListener.of((u) => {
    if (!(u.docChanged || u.selectionSet)) return;
    if (u.transactions.some((tr) => tr.isUserEvent("select.pointer"))) return;
    const head = u.state.selection.main.head;
    requestAnimationFrame(() => {
      u.view.dispatch({ effects: EditorView.scrollIntoView(head, { y: "center" }) });
    });
  }),
];

const baseTheme = EditorView.theme({
  "&": { fontSize: "inherit" },
});

export const Editor = forwardRef<EditorHandle, Props>(function Editor(
  { docKey, initialText, onChange, onStats, focusMode, typewriter, readOnly },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const focusComp = useRef(new Compartment());
  const typeComp = useRef(new Compartment());
  const roComp = useRef(new Compartment());
  const cb = useRef({ onChange, onStats });
  cb.current = { onChange, onStats };
  const suppress = useRef(false);
  const [pill, setPill] = useState<{ x: number; y: number; below: boolean; dimmed: boolean } | null>(null);
  const lastSel = useRef<{ from: number; to: number } | null>(null);
  const roRef = useRef(!!readOnly);
  roRef.current = !!readOnly;

  // The Dim button floats by the selection. On touch screens it sits below,
  // out of the way of the phone's own copy and paste menu.
  const placePill = useRef((view: EditorView) => {
    const sel = view.state.selection.main;
    if (sel.empty || roRef.current || view.state.selection.ranges.length > 1) {
      lastSel.current = null;
      setPill(null);
      return;
    }
    const range = { from: sel.from, to: sel.to };
    lastSel.current = range;
    const dimmed = isDimmed(view.state.doc.toString(), range.from, range.to);
    view.requestMeasure({
      read: (v) => {
        const touch = window.matchMedia("(pointer: coarse)").matches;
        const start = v.coordsAtPos(range.from, 1);
        const end = v.coordsAtPos(range.to, -1);
        const box = v.scrollDOM.getBoundingClientRect();
        if (!start || !end) return null;
        const anchor = touch ? end : start;
        const y = touch ? anchor.bottom + 10 : anchor.top - 44;
        if (y < box.top - 4 || y > box.bottom - 30) return null;
        const x = Math.min(Math.max(anchor.left, box.left + 8), box.right - 96);
        return { x, y, below: touch, dimmed };
      },
      write: (m) => setPill(m),
    });
  }).current;

  useImperativeHandle(ref, () => ({
    getText: () => viewRef.current?.state.doc.toString() ?? "",
    setText: (text, keepSelection = true) => {
      const v = viewRef.current;
      if (!v) return;
      const head = Math.min(v.state.selection.main.head, text.length);
      suppress.current = true;
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: text },
        selection: keepSelection ? EditorSelection.cursor(head) : EditorSelection.cursor(0),
      });
      suppress.current = false;
    },
    focus: () => viewRef.current?.focus(),
    view: () => viewRef.current,
  }));

  // Create a fresh editor state for each document.
  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({
      doc: initialText,
      selection: EditorSelection.cursor(initialText.length),
      extensions: [
        history(),
        drawSelection(),
        search({ top: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        // No auto-pairing, no auto-correction: what you type is exactly what is stored.
        markdown({ base: markdownLanguage, addKeymap: false }),
        syntaxHighlighting(mdStyle),
        dimExt,
        EditorView.lineWrapping,
        baseTheme,
        EditorView.contentAttributes.of({
          spellcheck: "true",
          autocorrect: "off",
          autocapitalize: "sentences",
          "aria-label": "Document text",
          "aria-multiline": "true",
        }),
        EditorView.scrollMargins.of(() => ({ top: 80, bottom: 120 })),
        focusComp.current.of(focusMode === "off" ? [] : [focusPlugin(focusMode), EditorView.editorAttributes.of({ class: "focus-on" })]),
        typeComp.current.of(typewriter ? typewriterExt : []),
        roComp.current.of(EditorState.readOnly.of(!!readOnly)),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !suppress.current) {
            const text = u.state.doc.toString();
            cb.current.onChange(text);
          }
          if (u.docChanged) cb.current.onStats?.(u.state.doc.toString());
          if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged) placePill(u.view);
        }),
      ],
    });
    const view = new EditorView({ state, parent: host.current });
    viewRef.current = view;
    cb.current.onStats?.(initialText);
    // Keep the cursor visible when the on-screen keyboard opens.
    const vv = window.visualViewport;
    const onResize = () => {
      if (view.hasFocus) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", yMargin: 120 }) });
    };
    vv?.addEventListener("resize", onResize);
    const onScroll = () => placePill(view);
    view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    if (!readOnly && window.matchMedia("(hover: hover)").matches) view.focus();
    return () => {
      vv?.removeEventListener("resize", onResize);
      view.scrollDOM.removeEventListener("scroll", onScroll);
      view.destroy();
      setPill(null);
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: focusComp.current.reconfigure(
        focusMode === "off" ? [] : [focusPlugin(focusMode), EditorView.editorAttributes.of({ class: "focus-on" })],
      ),
    });
  }, [focusMode]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: typeComp.current.reconfigure(typewriter ? typewriterExt : []) });
  }, [typewriter]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: roComp.current.reconfigure(EditorState.readOnly.of(!!readOnly)) });
  }, [readOnly]);

  const onDim = () => {
    const view = viewRef.current;
    const range = lastSel.current;
    if (!view || !range) return;
    toggleDimSelection(view, range);
    if (window.matchMedia("(hover: hover)").matches) view.focus();
  };

  return (
    <>
      <div ref={host} className="h-full" />
      {pill && (
        <button
          type="button"
          className="dim-pill no-print"
          style={{ left: pill.x, top: pill.y }}
          // Keep the text selected while pressing the button.
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse") e.preventDefault();
          }}
          onClick={onDim}
          aria-label={pill.dimmed ? "Undim the selected text" : "Dim the selected text"}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {pill.dimmed ? (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
              </>
            ) : (
              <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
            )}
          </svg>
          {pill.dimmed ? "Undim" : "Dim"}
        </button>
      )}
    </>
  );
});
