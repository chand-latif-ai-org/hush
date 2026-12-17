// Pure text helpers. No DOM, no imports, so they are easy to test.

const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;

export function countWords(text: string): number {
  if (!text) return 0;
  let n = 0;
  WORD_RE.lastIndex = 0;
  while (WORD_RE.exec(text)) n++;
  return n;
}

export function countChars(text: string): number {
  // Count user-perceived characters (emoji count as one).
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/** Minutes, at 230 words per minute, at least 1 when there is any text. */
export function readingMinutes(words: number): number {
  return words === 0 ? 0 : Math.max(1, Math.round(words / 230));
}

/** First non-empty line, with leading Markdown markers removed. */
export function deriveTitle(content: string): string {
  const lines = content.split("\n");
  for (const raw of lines) {
    const line = raw
      .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
      .replace(/[*_`]/g, "")
      .trim();
    if (line && line !== "---") return line.slice(0, 120);
  }
  return "";
}

/** Short plain preview of the text after the first line. */
export function previewOf(content: string, max = 140): string {
  const lines = content.split("\n");
  let skippedTitle = false;
  const rest: string[] = [];
  for (const l of lines) {
    if (!skippedTitle) {
      if (l.trim()) skippedTitle = true;
      continue;
    }
    if (l.trim()) rest.push(l.trim());
    if (rest.join(" ").length > max) break;
  }
  const s = stripInline(rest.join(" ")).replace(/^#+\s*/, "");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function stripInline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*\n]*?\S)\*(?![\p{L}\p{N}*])/gu, "$1$2")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1");
}

/**
 * Plain text for an Instagram caption. Markdown symbols go, but every
 * line break, blank line, ellipsis, parenthesis, slash and capital stays exactly.
 */
export function toCaption(markdown: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      // Slide split markers / rules become a blank line.
      out.push("");
      continue;
    }
    let l = line;
    l = l.replace(/^(\s{0,3})#{1,6}\s+/, "$1");
    l = l.replace(/^(\s{0,3})>\s?/, "$1");
    l = l.replace(/^(\s*)[*+]\s+/, "$1• ");
    l = l.replace(/^(\s*)-\s+\[[ xX]\]\s+/, "$1• ");
    l = stripInline(l);
    out.push(l);
  }
  return out.join("\n");
}

export const CAPTION_LIMIT = 2200;

/**
 * Split text into slides. A line containing only `---` always starts a new slide.
 * Otherwise paragraphs are packed together until a slide would exceed maxChars.
 * With maxChars <= 0, every paragraph is its own slide.
 */
export function splitSlides(markdown: string, maxChars = 360): string[] {
  const sections = markdown.split(/\n[ \t]*---[ \t]*(?:\n|$)/);
  const slides: string[] = [];
  for (const section of sections) {
    const paragraphs = toCaption(section)
      .split(/\n[ \t]*\n/)
      .map((p) => p.replace(/^\n+|\n+$/g, ""))
      .filter((p) => p.trim().length > 0);
    let current = "";
    for (const p of paragraphs) {
      if (maxChars <= 0) {
        slides.push(p);
        continue;
      }
      if (!current) current = p;
      else if (current.length + 2 + p.length <= maxChars) current += "\n\n" + p;
      else {
        slides.push(current);
        current = p;
      }
    }
    if (current) slides.push(current);
  }
  return slides;
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Streaks from a map of date -> words. A day counts when words >= goal (goal of 0 means any words). */
export function computeStreaks(
  days: Record<string, number>,
  goal: number,
  today: string = localDate(),
): { current: number; longest: number } {
  const hit = (n: number | undefined) => (n ?? 0) > 0 && (n ?? 0) >= Math.max(goal, 1);
  const dates = Object.keys(days).filter((d) => hit(days[d])).sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of dates) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  // Current streak: counts back from today; if today isn't done yet, from yesterday.
  let current = 0;
  let cursor = hit(days[today]) ? today : addDays(today, -1);
  while (hit(days[cursor])) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { current, longest };
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** Sentence range containing `pos` inside `text` (offsets relative to text). */
export function sentenceRange(text: string, pos: number): [number, number] {
  const re = /[.!?…]+["'”’)\]]*(?=\s|$)/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end >= pos && pos >= start) {
      // Cursor right after the end punctuation still belongs to this sentence.
      return [start, end];
    }
    start = end;
    while (start < text.length && /\s/.test(text[start])) start++;
    if (start > pos) return [start, start];
  }
  return [start, text.length];
}
