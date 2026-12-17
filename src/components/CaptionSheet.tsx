"use client";
import { useMemo, useState } from "react";
import { CAPTION_LIMIT, countChars, toCaption } from "@/lib/text";
import { copyText } from "@/lib/export";
import { Sheet } from "./Sheet";

export function CaptionSheet({ open, onClose, text }: { open: boolean; onClose: () => void; text: string }) {
  const caption = useMemo(() => toCaption(text), [text]);
  const n = countChars(caption);
  const over = n > CAPTION_LIMIT;
  const [copied, setCopied] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title="Copy as caption">
      <pre className="max-h-[45dvh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface)] p-3 text-sm leading-relaxed">{caption}</pre>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className={`text-sm ${over ? "text-[var(--danger)] font-medium" : "text-[var(--muted)]"}`} aria-live="polite">
          {n.toLocaleString()} / {CAPTION_LIMIT.toLocaleString()} characters
          {over && " · too long for an Instagram caption"}
        </span>
        <button
          className="btn btn-primary"
          onClick={async () => {
            setCopied(await copyText(caption));
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">Line breaks and blank lines are kept exactly. Markdown symbols are removed.</p>
    </Sheet>
  );
}
