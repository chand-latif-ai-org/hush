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
  const lines = stripDim(content).split("\n");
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
  return stripDim(s)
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

// ------------------------------------------------------------------
// Dimmed text. A dimmed run is stored inside the text itself as {~like this~},
// so it is saved, synced, versioned and encrypted with the rest of the piece.
// A run never crosses a line break. The editor hides the markers.
// ------------------------------------------------------------------
export const DIM_OPEN = "{~";
export const DIM_CLOSE = "~}";
const DIM_RE = /\{~([^\n]*?)~\}/g;

export interface DimSpan {
  /** Start of the opening marker. */
  from: number;
  /** End of the closing marker. */
  to: number;
}

export function dimSpans(text: string): DimSpan[] {
  const out: DimSpan[] = [];
  if (!text.includes(DIM_OPEN)) return out;
  DIM_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DIM_RE.exec(text))) out.push({ from: m.index, to: m.index + m[0].length });
  return out;
}

/** The text without dim markers, for exports, copying, counts and previews. */
export function stripDim(text: string): string {
  return text.includes(DIM_OPEN) ? text.replace(DIM_RE, "$1") : text;
}

// Block markers a dimmed run must start after, so headings, quotes and lists still work.
const BLOCK_PREFIX_RE = /^(?:[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+))*/;
const RULE_RE = /^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;

interface Region {
  from: number;
  to: number;
  chars: string[];
  dim: boolean[];
  /** Plain index for a raw position inside the region. */
  plainAt: (raw: number) => number;
}

function readRegion(text: string, from: number, to: number): Region {
  const spans = dimSpans(text);
  let rFrom = from;
  let rTo = to;
  for (const s of spans) {
    if (s.to >= from && s.from <= to) {
      rFrom = Math.min(rFrom, s.from);
      rTo = Math.max(rTo, s.to);
    }
  }
  const inside = spans.filter((s) => s.from >= rFrom && s.to <= rTo);
  const chars: string[] = [];
  const dim: boolean[] = [];
  const rawToPlain = new Map<number, number>();
  let i = rFrom;
  let k = 0;
  const record = (raw: number) => {
    if (!rawToPlain.has(raw)) rawToPlain.set(raw, chars.length);
  };
  while (i < rTo) {
    const s = inside[k];
    if (s && i === s.from) {
      record(i);
      record(i + 1);
      const contentEnd = s.to - DIM_CLOSE.length;
      for (let j = i + DIM_OPEN.length; j < contentEnd; j++) {
        record(j);
        chars.push(text[j]);
        dim.push(true);
      }
      record(contentEnd);
      record(contentEnd + 1);
      i = s.to;
      k++;
      continue;
    }
    record(i);
    chars.push(text[i]);
    dim.push(false);
    i++;
  }
  record(rTo);
  return { from: rFrom, to: rTo, chars, dim, plainAt: (raw) => rawToPlain.get(raw) ?? 0 };
}

/** True when every visible character in the selection is already dimmed. */
export function isDimmed(text: string, from: number, to: number): boolean {
  if (to <= from) return false;
  const r = readRegion(text, from, to);
  const a = r.plainAt(from);
  const b = r.plainAt(to);
  let any = false;
  for (let i = a; i < b; i++) {
    if (/\s/.test(r.chars[i])) continue;
    any = true;
    if (!r.dim[i]) return false;
  }
  return any;
}

export interface DimEdit {
  /** Replace text[from, to) with insert. */
  from: number;
  to: number;
  insert: string;
  /** The same selection, in the new text. */
  anchor: number;
  head: number;
  dimmed: boolean;
}

/**
 * Dim the selection, or undim it when it is all dimmed already. Only the
 * selected characters change; dimmed text around them stays dimmed.
 * Returns null when the selection holds no visible characters.
 */
export function toggleDim(text: string, from: number, to: number): DimEdit | null {
  if (to < from) [from, to] = [to, from];
  if (to === from) return null;
  const r = readRegion(text, from, to);
  const a = r.plainAt(from);
  const b = r.plainAt(to);
  let visible = false;
  for (let i = a; i < b; i++) if (!/\s/.test(r.chars[i])) visible = true;
  if (!visible) return null;
  const makeDim = !isDimmed(text, from, to);
  for (let i = a; i < b; i++) r.dim[i] = makeDim;

  // Write the region back, one line at a time.
  const plain = r.chars.join("");
  const plainToRaw: number[] = new Array(plain.length + 1);
  let out = "";
  let lineStart = 0;
  let atLineStart = r.from === 0 || text[r.from - 1] === "\n";
  while (lineStart <= plain.length) {
    let lineEnd = plain.indexOf("\n", lineStart);
    if (lineEnd === -1) lineEnd = plain.length;
    const line = plain.slice(lineStart, lineEnd);
    const flags = new Array(line.length).fill(false) as boolean[];
    const isRule = atLineStart && RULE_RE.test(line);
    if (!isRule) {
      const prefix = atLineStart ? (BLOCK_PREFIX_RE.exec(line)?.[0].length ?? 0) : 0;
      for (let i = prefix; i < line.length; i++) flags[i] = r.dim[lineStart + i];
    }
    // Trim spaces off the ends of each run.
    let i = 0;
    while (i < line.length) {
      if (!flags[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < line.length && flags[j]) j++;
      let s = i;
      let e = j;
      while (s < e && /\s/.test(line[s])) flags[s++] = false;
      while (e > s && /\s/.test(line[e - 1])) flags[--e] = false;
      i = j;
    }
    for (let c = 0; c < line.length; c++) {
      if (flags[c] && (c === 0 || !flags[c - 1])) out += DIM_OPEN;
      plainToRaw[lineStart + c] = out.length;
      out += line[c];
      if (flags[c] && (c === line.length - 1 || !flags[c + 1])) out += DIM_CLOSE;
    }
    plainToRaw[lineEnd] = out.length;
    if (lineEnd === plain.length) break;
    out += "\n";
    lineStart = lineEnd + 1;
    atLineStart = true;
  }
  // Keep the selection on the same characters, inside any new markers.
  const anchor = r.from + plainToRaw[a];
  let head = r.from + plainToRaw[b];
  if (b > a) {
    const lastRaw = plainToRaw[b - 1] + 1;
    head = r.from + lastRaw;
  }
  return { from: r.from, to: r.to, insert: out, anchor, head, dimmed: makeDim };
}
