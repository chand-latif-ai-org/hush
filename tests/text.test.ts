import { test } from "node:test";
import assert from "node:assert/strict";
import { computeStreaks, countWords, deriveTitle, sentenceRange, splitSlides, toCaption } from "../src/lib/text";

test("word count", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("Hello, world... it's (really) a/b test"), 7);
  assert.equal(countWords("# Heading\n\n- item one"), 3);
});

test("title is the first line without markdown", () => {
  assert.equal(deriveTitle("\n\n## My *Title*\nbody"), "My Title");
  assert.equal(deriveTitle(""), "");
});

test("caption keeps line breaks, ellipses, parentheses, slashes and capitals", () => {
  const md = "# Title\n\nFirst line...\nSecond (aside) / slash\n\n\n**Bold** and _italic_ and Capital Phrase\n> quote";
  assert.equal(toCaption(md), "Title\n\nFirst line...\nSecond (aside) / slash\n\n\nBold and italic and Capital Phrase\nquote");
  // snake_case words are not treated as italics
  assert.equal(toCaption("my_file_name"), "my_file_name");
});

test("slides split at paragraphs and at --- markers", () => {
  const md = "One.\n\nTwo.\n---\nThree.";
  assert.deepEqual(splitSlides(md, 360), ["One.\n\nTwo.", "Three."]);
  assert.deepEqual(splitSlides(md, 0), ["One.", "Two.", "Three."]);
  assert.deepEqual(splitSlides("a\nb\n\n\nc", 0), ["a\nb", "c"]);
});

test("sentence range", () => {
  const t = "First one. Second one! Third";
  assert.deepEqual(sentenceRange(t, 3), [0, 10]);
  assert.deepEqual(sentenceRange(t, 14), [11, 22]);
  assert.deepEqual(sentenceRange(t, t.length), [23, 28]);
});

test("streaks", () => {
  const days = { "2026-12-10": 600, "2026-12-11": 700, "2026-12-12": 100, "2026-12-13": 500, "2026-12-14": 520 };
  assert.deepEqual(computeStreaks(days, 500, "2026-12-14"), { current: 2, longest: 2 });
  assert.deepEqual(computeStreaks(days, 500, "2026-12-15"), { current: 2, longest: 2 });
  assert.deepEqual(computeStreaks(days, 50, "2026-12-14"), { current: 5, longest: 5 });
});
