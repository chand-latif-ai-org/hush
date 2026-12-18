"use client";
import { marked } from "marked";
import type { Doc } from "./db";
import { stripDim } from "./text";

export function safeFileName(title: string): string {
  const base = (title || "Untitled").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  return base.slice(0, 80) || "Untitled";
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(text: string, title: string, ext: "md" | "txt") {
  downloadBlob(new Blob([text], { type: ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" }), `${safeFileName(title)}.${ext}`);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for older browsers
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Opens a clean printable page; the browser's "Save as PDF" produces the file. */
export function exportPdf(markdown: string, title: string) {
  // breaks: true keeps single line breaks exactly as written.
  const body = marked.parse(escapeHtml(markdown).replace(/&gt;/g, ">"), { breaks: true, gfm: true, async: false }) as string;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(safeFileName(title))}</title>
<style>
@page { margin: 22mm 20mm; }
body { font-family: Literata, Georgia, "Times New Roman", serif; font-size: 12pt; line-height: 1.65; color: #111; max-width: 40em; margin: 0 auto; }
h1,h2,h3 { line-height: 1.25; page-break-after: avoid; }
h1 { font-size: 1.7em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; }
p { margin: 0 0 .9em; white-space: pre-wrap; orphans: 3; widows: 3; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #ccc; color: #444; font-style: italic; }
hr { border: 0; text-align: center; margin: 1.6em 0; } hr::after { content: "* * *"; color: #888; letter-spacing: .4em; }
code { font-family: "IBM Plex Mono", monospace; font-size: .9em; }
pre { white-space: pre-wrap; }
</style></head><body>${body}<script>window.onload=function(){setTimeout(function(){window.print()},250)}</script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) {
    alert("Allow pop-ups for this site to export a PDF.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

export async function exportAllZip(docs: Doc[]) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  for (const d of docs) {
    if (d.deleted_at) continue;
    let name = safeFileName(d.title);
    let n = 2;
    while (used.has(name.toLowerCase())) name = `${safeFileName(d.title)} (${n++})`;
    used.add(name.toLowerCase());
    const body = d.is_locked
      ? `This document is locked. Unlock it in the app and export it on its own to get its text.\n`
      : stripDim(d.content);
    const front = `---\ntitle: ${JSON.stringify(d.title)}\nstatus: ${d.status}\ntags: [${d.tags.map((t) => JSON.stringify(t)).join(", ")}]\ncreated: ${d.created_at}\nupdated: ${d.updated_at}\n---\n\n`;
    zip.file(`${name}.md`, front + body);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  downloadBlob(blob, `writing-export-${new Date().toISOString().slice(0, 10)}.zip`);
}
