"use client";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Version } from "@/lib/db";
import { isEncrypted } from "@/lib/crypto";
import { decryptDoc } from "@/lib/locking";
import { pullVersions } from "@/lib/sync";
import { Sheet } from "./Sheet";
import { stripDim } from "@/lib/text";

const REASON: Record<Version["reason"], string> = {
  auto: "Auto",
  manual: "Saved",
  session: "Session end",
  restore: "Before restore",
  conflict: "From another device",
};

export function HistoryPanel({
  open,
  onClose,
  docId,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  docId: string;
  onRestore: (text: string) => Promise<void>;
}) {
  const versions =
    useLiveQuery(
      async () => (await db().versions.where("document_id").equals(docId).toArray()).sort((a, b) => b.created_at.localeCompare(a.created_at)),
      [docId],
    ) ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<string>("");

  useEffect(() => {
    if (open) void pullVersions(docId);
  }, [open, docId]);

  const sel = versions.find((v) => v.id === selected) ?? versions[0];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!sel) return setPreview("");
      if (isEncrypted(sel.content)) {
        try {
          const t = await decryptDoc(sel.content);
          if (!cancelled) setPreview(t);
        } catch {
          if (!cancelled) setPreview("(Locked. Unlock with your PIN to preview this version.)");
        }
      } else setPreview(sel.content);
    })();
    return () => {
      cancelled = true;
    };
  }, [sel]);

  return (
    <Sheet open={open} onClose={onClose} title="Version history" wide>
      {versions.length === 0 ? (
        <p className="py-8 text-center text-sm text-[var(--muted)]">
          No versions yet. A version is saved every 10 minutes of writing, when you leave a document, and whenever you
          tap Save version.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[220px_1fr]">
          <ul className="max-h-[30dvh] sm:max-h-[60dvh] overflow-y-auto space-y-0.5" aria-label="Versions">
            {versions.map((v) => (
              <li key={v.id}>
                <button
                  onClick={() => setSelected(v.id)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm ${sel?.id === v.id ? "bg-[var(--surface-2)]" : "hover:bg-[var(--surface)]"}`}
                  aria-current={sel?.id === v.id ? "true" : undefined}
                >
                  <div>{new Date(v.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {v.word_count.toLocaleString()} words · {REASON[v.reason]}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex min-h-0 flex-col gap-3">
            <pre
              className="max-h-[40dvh] sm:max-h-[52dvh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface)] p-4 text-sm leading-relaxed"
              style={{ fontFamily: "var(--writing-font)" }}
            >
              {stripDim(preview)}
            </pre>
            <div className="flex justify-end">
              <button
                className="btn btn-primary"
                disabled={!sel || preview.startsWith("(Locked")}
                onClick={async () => {
                  if (!sel) return;
                  await onRestore(preview);
                  onClose();
                }}
              >
                Restore this version
              </button>
            </div>
            <p className="text-xs text-[var(--muted)] text-right">Your current text is saved as a version first.</p>
          </div>
        </div>
      )}
    </Sheet>
  );
}
