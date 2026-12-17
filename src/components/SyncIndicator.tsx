"use client";
import { useEffect, useState } from "react";
import { getSyncState, onSyncState, type SyncState } from "@/lib/sync";

const LABEL: Record<SyncState, string> = {
  synced: "Synced",
  saving: "Saving…",
  offline: "Offline · saved on this device",
  error: "Sync paused · saved on this device",
};

export function SyncIndicator({ className = "" }: { className?: string }) {
  const [s, setS] = useState<SyncState>("synced");
  useEffect(() => {
    setS(getSyncState());
    return onSyncState(setS);
  }, []);
  const color = s === "synced" ? "var(--accent)" : s === "saving" ? "var(--muted)" : "var(--danger)";
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs text-[var(--muted)] ${className}`} role="status" aria-live="polite" title={LABEL[s]}>
      <span className={`h-1.5 w-1.5 rounded-full ${s === "saving" ? "animate-pulse" : ""}`} style={{ background: color }} />
      <span className="hidden sm:inline">{LABEL[s]}</span>
      <span className="sm:hidden">{s === "synced" ? "" : s === "saving" ? "Saving" : "Offline"}</span>
    </span>
  );
}
