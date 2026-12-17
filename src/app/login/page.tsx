"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { APP_NAME } from "@/lib/config";

export default function Login() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/auth/callback` : undefined;

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.verifyOtp({ email, token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(error.message);
  }

  return (
    <main className="min-h-dvh grid place-items-center px-6">
      <div className="w-full max-w-sm space-y-8">
        <div className="space-y-1 text-center">
          <h1 className="text-3xl font-semibold tracking-tight" style={{ fontFamily: "var(--writing-font)" }}>
            {APP_NAME}
          </h1>
          <p className="text-[var(--muted)]">A calm place to write.</p>
        </div>

        {!sent ? (
          <form onSubmit={sendLink} className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-sm text-[var(--muted)]">Email</span>
              <input
                className="input"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <button className="btn btn-primary w-full justify-center py-2.5" disabled={busy}>
              {busy ? "Sending…" : "Email me a sign-in link"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyCode} className="space-y-3">
            <p className="text-sm text-[var(--muted)]">
              Check <strong className="text-[var(--fg)]">{email}</strong>. Tap the link, or type the code from the email
              here (handy when the app is installed on your home screen).
            </p>
            <input
              className="input text-center tracking-[0.4em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
            />
            <button className="btn btn-primary w-full justify-center py-2.5" disabled={busy || code.trim().length < 6}>
              Sign in with code
            </button>
            <button type="button" className="btn w-full justify-center" onClick={() => setSent(false)}>
              Use another email
            </button>
          </form>
        )}

        {error && (
          <p role="alert" className="text-sm text-[var(--danger)] text-center">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
