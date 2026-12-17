"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function AuthCallback() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const err = url.searchParams.get("error_description");
    if (err) {
      setError(err);
      return;
    }
    const code = url.searchParams.get("code");
    (async () => {
      const sb = supabase();
      // detectSessionInUrl may already have exchanged the code.
      const existing = await sb.auth.getSession();
      if (!existing.data.session && code) {
        const { error } = await sb.auth.exchangeCodeForSession(code);
        if (error) {
          setError(error.message);
          return;
        }
      }
      router.replace("/");
    })();
  }, [router]);
  return (
    <main className="min-h-dvh grid place-items-center p-8 text-center text-[var(--muted)]">
      {error ? (
        <div className="space-y-3">
          <p>That sign-in link didn&apos;t work: {error}</p>
          <a className="btn btn-primary" href="/login">Try again</a>
        </div>
      ) : (
        <p>Signing you in…</p>
      )}
    </main>
  );
}
