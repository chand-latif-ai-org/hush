"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, updateSettings } from "@/components/AppProvider";
import { Icon } from "@/components/Sheet";
import { db, type Settings } from "@/lib/db";
import { exportAllZip } from "@/lib/export";
import { setPin } from "@/lib/lock";
import { supabase } from "@/lib/supabase";
import { stopSync, syncNow } from "@/lib/sync";

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between border-b border-[var(--line)]">
      <div>
        <p className="text-sm">{label}</p>
        {hint && <p className="text-xs text-[var(--muted)]">{hint}</p>}
      </div>
      <div className="sm:w-64">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex rounded-lg bg-[var(--surface)] p-0.5" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`flex-1 rounded-md px-2 py-1.5 text-xs ${value === v ? "bg-[var(--bg)] shadow-sm" : "text-[var(--muted)]"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export default function SettingsPage() {
  const { user, settings } = useApp();
  const router = useRouter();
  const [pin1, setPin1] = useState("");
  const [pin2, setPin2] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  if (!user || !settings) return null;
  const set = (patch: Partial<Settings>) => updateSettings(user.id, patch);

  async function savePin(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{4,12}$/.test(pin1)) return setPinMsg("Use 4 to 12 digits.");
    if (pin1 !== pin2) return setPinMsg("The two PINs don't match.");
    const lockedCount = await db().documents.where("user_id").equals(user!.id).filter((d) => d.is_locked).count();
    if (settings!.pin_hash && lockedCount > 0)
      return setPinMsg(`Remove the lock from your ${lockedCount} locked document(s) first, then change the PIN.`);
    setBusy("Setting PIN…");
    await setPin(user!.id, pin1);
    setBusy(null);
    setPin1("");
    setPin2("");
    setAck(false);
    setPinMsg("PIN saved.");
  }

  async function exportAll() {
    setBusy("Preparing export…");
    try {
      await exportAllZip(await db().documents.where("user_id").equals(user!.id).toArray());
    } finally {
      setBusy(null);
    }
  }

  async function signOut() {
    await syncNow().catch(() => {});
    const unsynced = await db().documents.where("dirty").equals(1).count();
    if (unsynced && !confirm(`${unsynced} document(s) haven't synced yet and will be lost from this device if you sign out. Sign out anyway?`)) return;
    stopSync();
    await supabase().auth.signOut();
    await db().delete();
    location.href = "/login";
  }

  async function deleteAccount() {
    if (!navigator.onLine) return alert("You need to be online to delete your account.");
    const word = prompt('This permanently deletes your account and every document on every device. Type "delete" to confirm.');
    if (word?.trim().toLowerCase() !== "delete") return;
    setBusy("Deleting account…");
    const { error } = await supabase().rpc("delete_my_account");
    if (error) {
      setBusy(null);
      return alert(`Couldn't delete the account: ${error.message}`);
    }
    stopSync();
    await supabase().auth.signOut().catch(() => {});
    await db().delete();
    router.replace("/login");
  }

  return (
    <main className="mx-auto max-w-2xl px-5 py-6 pb-24" style={{ paddingTop: "max(1.5rem, env(safe-area-inset-top))" }}>
      <div className="mb-4 flex items-center gap-2">
        <Link href="/" className="btn-icon" aria-label="Back to writing">
          <Icon name="back" />
        </Link>
        <h1 className="text-lg font-medium">Settings</h1>
        <span className="ml-auto text-xs text-[var(--muted)]">{user.email}</span>
      </div>

      <section aria-labelledby="look">
        <h2 id="look" className="label mt-4">Writing</h2>
        <Row label="Theme">
          <Segmented
            label="Theme"
            value={settings.theme}
            onChange={(v) => set({ theme: v })}
            options={[["system", "System"], ["light", "Light"], ["dark", "Dark"], ["sepia", "Paper"]]}
          />
        </Row>
        <Row label="Font">
          <Segmented label="Font" value={settings.font} onChange={(v) => set({ font: v })} options={[["serif", "Literata"], ["sans", "Inter"], ["mono", "Plex Mono"]]} />
        </Row>
        <Row label="Text size" hint={`${settings.font_size}px`}>
          <input type="range" min={14} max={28} className="w-full accent-[var(--accent)]" aria-label="Text size" value={settings.font_size} onChange={(e) => set({ font_size: Number(e.target.value) })} />
        </Row>
        <Row label="Line height" hint={String(settings.line_height)}>
          <input type="range" min={1.3} max={2.2} step={0.05} className="w-full accent-[var(--accent)]" aria-label="Line height" value={settings.line_height} onChange={(e) => set({ line_height: Number(e.target.value) })} />
        </Row>
        <Row label="Line width" hint={`${settings.line_width} characters`}>
          <input type="range" min={45} max={100} className="w-full accent-[var(--accent)]" aria-label="Line width" value={settings.line_width} onChange={(e) => set({ line_width: Number(e.target.value) })} />
        </Row>
        <Row label="Daily word goal">
          <input type="number" min={0} step={50} className="input" value={settings.daily_word_goal} onChange={(e) => set({ daily_word_goal: Math.max(0, Number(e.target.value) || 0) })} />
        </Row>
        <Row label="Slide signature" hint="Shown small at the bottom of Instagram slides">
          <input className="input" value={settings.signature} placeholder="@yourhandle" onChange={(e) => set({ signature: e.target.value })} />
        </Row>
      </section>

      <section aria-labelledby="pin" id="pin">
        <h2 id="pin" className="label mt-8">Locked documents</h2>
        <form onSubmit={savePin} className="space-y-3 py-4">
          <p className="text-sm">
            {settings.pin_hash ? "You have a PIN. Set a new one below." : "Set a PIN to lock documents."} Locked documents are encrypted on this
            device before they are saved or synced. The server only ever stores scrambled text.
          </p>
          <p className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">
            If you forget your PIN, locked documents cannot be recovered by anyone, including us.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <input className="input" type="password" inputMode="numeric" autoComplete="new-password" placeholder="New PIN" aria-label="New PIN" value={pin1} onChange={(e) => setPin1(e.target.value)} />
            <input className="input" type="password" inputMode="numeric" autoComplete="new-password" placeholder="Repeat PIN" aria-label="Repeat PIN" value={pin2} onChange={(e) => setPin2(e.target.value)} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1 accent-[var(--accent)]" />
            I understand a forgotten PIN means my locked documents are gone for good.
          </label>
          <div className="flex items-center gap-3">
            <button className="btn btn-primary" disabled={!ack || !pin1 || !!busy}>
              Save PIN
            </button>
            {pinMsg && (
              <span className="text-sm text-[var(--muted)]" role="status">
                {pinMsg}
              </span>
            )}
          </div>
        </form>
      </section>

      <section aria-labelledby="data">
        <h2 id="data" className="label mt-8">Your data</h2>
        <Row label="Export everything" hint="A .zip of Markdown files">
          <button className="btn border border-[var(--line)] w-full justify-center" onClick={exportAll} disabled={!!busy}>
            <Icon name="download" /> Download .zip
          </button>
        </Row>
        <Row label="Sign out" hint="Removes your documents from this device">
          <button className="btn border border-[var(--line)] w-full justify-center" onClick={signOut}>
            Sign out
          </button>
        </Row>
        <Row label="Delete account" hint="Deletes your account and all documents everywhere">
          <button className="btn border border-[var(--danger)] text-[var(--danger)] w-full justify-center" onClick={deleteAccount} disabled={!!busy}>
            Delete account
          </button>
        </Row>
      </section>
      {busy && (
        <p role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-[var(--fg)] px-4 py-2 text-sm text-[var(--bg)]">
          {busy}
        </p>
      )}
    </main>
  );
}
