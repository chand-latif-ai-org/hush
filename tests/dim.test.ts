import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveTitle, dimSpans, isDimmed, stripDim, toCaption, toggleDim, countWords } from "../src/lib/text";

function apply(text: string, from: number, to: number) {
  const e = toggleDim(text, from, to);
  assert.ok(e, "edit expected");
  const next = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return { next, e, sel: next.slice(Math.min(e.anchor, e.head), Math.max(e.anchor, e.head)) };
}

test("dims only the selected words", () => {
  const t = "One two three four";
  const { next, sel } = apply(t, 4, 13);
  assert.equal(next, "One {~two three~} four");
  assert.equal(stripDim(sel), "two three");
  assert.ok(isDimmed(next, next.indexOf("two"), next.indexOf("three") + 5));
});

test("undims part of a dimmed run and keeps the rest dimmed", () => {
  const t = "One {~two three four~} five";
  const from = t.indexOf("three");
  const { next } = apply(t, from, from + 5);
  assert.equal(next, "One {~two~} three {~four~} five");
  assert.equal(stripDim(next), "One two three four five");
});

test("toggle twice gives the original text back", () => {
  const t = "Alpha beta gamma.\nDelta epsilon.";
  const a = apply(t, 6, 30);
  const sel = a.e;
  const b = apply(a.next, Math.min(sel.anchor, sel.head), Math.max(sel.anchor, sel.head));
  assert.equal(b.next, t);
});

test("selection that is partly dimmed gets dimmed as a whole, merging runs", () => {
  const t = "a {~bb~} cc dd";
  const { next } = apply(t, 0, t.length);
  assert.equal(next, "{~a bb cc dd~}");
});

test("runs never cross lines and keep headings, quotes and lists working", () => {
  const t = "# Title\n\n> quoted line\n- item\n---\nplain";
  const { next } = apply(t, 0, t.length);
  assert.equal(next, "# {~Title~}\n\n> {~quoted line~}\n- {~item~}\n---\n{~plain~}");
  assert.equal(dimSpans(next).length, 4);
  assert.equal(deriveTitle(next), "Title");
});

test("whitespace-only selections do nothing", () => {
  assert.equal(toggleDim("a   b", 1, 4), null);
  assert.equal(toggleDim("abc", 1, 1), null);
});

test("markers are stripped from captions and do not change word counts", () => {
  const t = "Hello {~quiet **words**~} here";
  assert.equal(toCaption(t), "Hello quiet words here");
  assert.equal(countWords(t), countWords(stripDim(t)));
  assert.equal(stripDim("x {~~} y"), "x  y");
});
