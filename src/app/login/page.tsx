"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { APP_NAME } from "@/lib/config";
import { cleanCode, friendlyAuthError, looksLikeCode } from "@/lib/authText";

type Mode = "password" | "email";
const RESEND_WAIT = 60;

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("password");
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Email sign-in: once an email is sent, the same screen takes the code from it.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/auth/callback` : undefined;

  function reset() {
    setError(null);
    setNotice(null);
  }

  async function withPassword(e: React.FormEvent) {
    e.preventDefault();
    reset();
    setBusy(true);
    const sb = supabase().auth;
    if (creating) {
      const { data, error } = await sb.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
      setBusy(false);
      if (error) return setError(friendlyAuthError(error.message, error.status));
      if (data.session) return router.replace("/");
      setNotice(`Check ${email} and tap the link to confirm your account. Then sign in here with your password.`);
      setCreating(false);
    } else {
      const { error } = await sb.signInWithPassword({ email, password });
      setBusy(false);
      if (error) return setError(friendlyAuthError(error.message, error.status));
      router.replace("/");
    }
  }

  async function sendEmail(e?: React.FormEvent) {
    e?.preventDefault();
    reset();
    setBusy(true);
    const address = email.trim();
    const { error } = await supabase().auth.signInWithOtp({ email: address, options: { emailRedirectTo: redirectTo } });
    setBusy(false);
    if (error) return setError(friendlyAuthError(error.message, error.status));
    setSentTo(address);
    setCode("");
    setWait(RESEND_WAIT);
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo) return;
    reset();
    const token = cleanCode(code);
    if (!looksLikeCode(token)) return setError("Type the 6-digit code from the email.");
    setBusy(true);
    const { error } = await supabase().auth.verifyOtp({ email: sentTo, token, type: "email" });
    setBusy(false);
    if (error) return setError(friendlyAuthError(error.message, error.status));
    router.replace("/");
  }

  const tab = (m: Mode, label: string) => (
    <button
      type="button"
      onClick={() => {
        setMode(m);
        reset();
      }}
      className={`flex-1 rounded-md py-1.5 text-sm ${mode === m ? "bg-[var(--surface-2)] text-[var(--fg)]" : "text-[var(--muted)]"}`}
    >
      {label}
    </button>
  );

  return (
    <main className="min-h-dvh grid place-items-center px-6">
      <div className="w-full max-w-sm space-y-8">
        <div className="space-y-1 text-center">
          <h1 className="text-3xl font-semibold tracking-tight" style={{ fontFamily: "var(--writing-font)" }}>
            {APP_NAME}
          </h1>
          <p className="text-[var(--muted)]">A calm place to write.</p>
        </div>

        <div className="flex gap-1 rounded-lg border border-[var(--line)] p-1">
          {tab("password", "Password")}
          {tab("email", "Email code")}
        </div>

        {mode === "password" ? (
          <form onSubmit={withPassword} className="space-y-3">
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
            <label className="block space-y-1.5">
              <span className="text-sm text-[var(--muted)]">Password</span>
              <input
                className="input"
                type="password"
                required
                minLength={6}
                autoComplete={creating ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="btn btn-primary w-full justify-center py-2.5" disabled={busy}>
              {busy ? "One moment…" : creating ? "Create account" : "Sign in"}
            </button>
            <button
              type="button"
              className="btn w-full justify-center text-[var(--muted)]"
              onClick={() => {
                setCreating(!creating);
                reset();
              }}
            >
              {creating ? "Already have an account? Sign in" : "New here? Create an account"}
            </button>
          </form>
        ) : sentTo ? (
          <form onSubmit={verifyCode} className="space-y-3">
            <p className="text-sm text-[var(--muted)]">
              We sent a sign-in email to <span className="text-[var(--fg)]">{sentTo}</span>. Type the code from it here, or tap the
              link in it if you&apos;re in the same browser.
            </p>
            <label className="block space-y-1.5">
              <span className="text-sm text-[var(--muted)]">Code</span>
              <input
                className="input text-center text-xl tracking-[0.4em]"
                type="text"
                inputMode="numeric"
                pattern="[0-9 ]*"
                autoComplete="one-time-code"
                autoFocus
                maxLength={12}
                required
                value={code}
                onChange={(e) => setCode(cleanCode(e.target.value))}
                placeholder="123456"
                aria-describedby="code-help"
              />
            </label>
            <button className="btn btn-primary w-full justify-center py-2.5" disabled={busy || !looksLikeCode(code)}>
              {busy ? "Checking…" : "Sign in"}
            </button>
            <div id="code-help" className="flex justify-between text-sm">
              <button
                type="button"
                className="btn px-0 text-[var(--muted)]"
                onClick={() => {
                  setSentTo(null);
                  setCode("");
                  reset();
                }}
              >
                Use another email
              </button>
              <button type="button" className="btn px-0 text-[var(--muted)]" disabled={busy || wait > 0} onClick={() => void sendEmail()}>
                {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={sendEmail} className="space-y-3">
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
              {busy ? "Sending…" : "Email me a code"}
            </button>
            <p className="text-center text-xs text-[var(--muted)]">The email also has a sign-in link, if you&apos;d rather tap that.</p>
          </form>
        )}

        {notice && <p className="text-sm text-[var(--muted)] text-center">{notice}</p>}
        {error && (
          <p role="alert" className="text-sm text-[var(--danger)] text-center">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
