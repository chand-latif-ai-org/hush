"use client";
import { useState } from "react";
import Link from "next/link";
import { unlock } from "@/lib/lock";
import { Icon } from "./Sheet";

export function PinPrompt({ userId, hasPin, title }: { userId: string; hasPin: boolean; title: string }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!hasPin) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div className="space-y-3">
          <Icon name="lock" size={28} className="mx-auto text-[var(--muted)]" />
          <p>This document is locked, and this device doesn&apos;t have your PIN settings yet.</p>
          <p className="text-sm text-[var(--muted)]">Go online once so your settings can sync, or check Settings.</p>
          <Link className="btn" href="/settings">
            Open settings
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form
      className="grid h-full place-items-center p-8"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const ok = await unlock(userId, pin);
        setBusy(false);
        if (!ok) {
          setError("That PIN isn't right.");
          setPin("");
        }
      }}
    >
      <div className="w-full max-w-xs space-y-4 text-center">
        <Icon name="lock" size={28} className="mx-auto text-[var(--muted)]" />
        <h2 className="font-medium">{title || "Locked document"}</h2>
        <input
          className="input text-center tracking-[0.5em]"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          aria-label="PIN"
          placeholder="PIN"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
        <button className="btn btn-primary w-full justify-center" disabled={busy || pin.length < 4}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
        {error && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
