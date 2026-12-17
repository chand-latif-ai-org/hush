"use client";
// Holds the PIN-derived key in memory only, and drops it after inactivity.

import { derivePinKey, newSalt, type PinKey } from "./crypto";
import { db, nowIso } from "./db";
import { requestSync } from "./sync";

export const RELOCK_AFTER_MS = 5 * 60 * 1000;

let key: CryptoKey | null = null;
let lastActivity = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function onLockChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const isUnlocked = () => key !== null;
export const getKey = () => key;

export function touchActivity() {
  if (key) lastActivity = Date.now();
}

export function relock() {
  if (!key) return;
  key = null;
  if (timer) clearInterval(timer);
  timer = null;
  emit();
}

function startTimer() {
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    if (key && Date.now() - lastActivity > RELOCK_AFTER_MS) relock();
  }, 10_000);
}

/** Check the PIN against the stored verifier. Returns false on a wrong PIN. */
export async function unlock(userId: string, pin: string): Promise<boolean> {
  const s = await db().settings.get(userId);
  if (!s?.pin_hash || !s.pin_salt) return false;
  const k: PinKey = await derivePinKey(pin, s.pin_salt);
  if (k.verifier !== s.pin_hash) return false;
  key = k.key;
  lastActivity = Date.now();
  startTimer();
  emit();
  return true;
}

/** Set the PIN for the first time. Changing it later would need re-encrypting every locked document. */
export async function setPin(userId: string, pin: string): Promise<void> {
  const salt = newSalt();
  const k = await derivePinKey(pin, salt);
  const s = await db().settings.get(userId);
  if (!s) throw new Error("Settings not loaded");
  await db().settings.update(userId, { pin_hash: k.verifier, pin_salt: salt, updated_at: nowIso(), dirty: 1 });
  key = k.key;
  lastActivity = Date.now();
  startTimer();
  emit();
  requestSync();
}

if (typeof window !== "undefined") {
  const t = () => touchActivity();
  window.addEventListener("keydown", t, { passive: true });
  window.addEventListener("pointerdown", t, { passive: true });
  document.addEventListener("visibilitychange", () => {
    // Relock straight away if the app is hidden for the full window.
    if (document.visibilityState === "visible" && key && Date.now() - lastActivity > RELOCK_AFTER_MS) relock();
  });
}
