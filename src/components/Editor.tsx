"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorSelection, EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  keymap,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { searchKeymap, search } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { sentenceRange } from "@/lib/text";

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
    if (!readOnly && window.matchMedia("(hover: hover)").matches) view.focus();
    return () => {
      vv?.removeEventListener("resize", onResize);
      view.destroy();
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

  return <div ref={host} className="h-full" />;
});
