"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { db, DEFAULT_SETTINGS, nowIso, type Settings } from "@/lib/db";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import { requestSync, startSync, stopSync } from "@/lib/sync";

export interface AppUser {
  id: string;
  email: string | null;
}

interface Ctx {
  user: AppUser | null;
  settings: Settings | null;
}

const AppCtx = createContext<Ctx>({ user: null, settings: null });
export const useApp = () => useContext(AppCtx);

const FONT_STACKS: Record<Settings["font"], string> = {
  serif: '"Literata Variable", Literata, Georgia, serif',
  sans: '"Inter Variable", Inter, system-ui, sans-serif',
  mono: '"IBM Plex Mono", ui-monospace, monospace',
};

export async function updateSettings(userId: string, patch: Partial<Settings>) {
  await db().settings.update(userId, { ...patch, updated_at: nowIso(), dirty: 1 });
  requestSync(400);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [checked, setChecked] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!supabaseConfigured()) {
      setChecked(true);
      return;
    }
    const sb = supabase();
    const cached = (): AppUser | null => {
      try {
        return JSON.parse(localStorage.getItem("hush-user") ?? "null");
      } catch {
        return null;
      }
    };
    const remember = (u: AppUser | null) => {
      if (u) localStorage.setItem("hush-user", JSON.stringify(u));
      else localStorage.removeItem("hush-user");
    };
    // Open straight away as the last signed-in user. getSession can wait up to ~30 seconds offline
    // (it retries refreshing an expired token), and waiting for it left a blank screen.
    const last = cached();
    if (last) {
      setUser(last);
      setChecked(true);
    }
    let settled = false;
    const finish = () => {
      settled = true;
      setChecked(true);
    };
    // With no remembered user, don't wait forever either: show sign-in after a few seconds.
    const giveUp = setTimeout(() => {
      if (!settled) finish();
    }, 4000);
    sb.auth
      .getSession()
      .then(({ data, error }) => {
        const u = data.session?.user;
        if (u) {
          const next = { id: u.id, email: u.email ?? null };
          remember(next);
          setUser((prev) => (prev?.id === next.id ? prev : next));
        } else if (!error && navigator.onLine) {
          // Online and the server says there's no session: signed out for real.
          remember(null);
          setUser(null);
        }
        // Otherwise (offline, or the refresh failed on the network) keep writing as the last user.
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(giveUp);
        finish();
      });
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      const u = session?.user;
      // A missing session only signs you out when Supabase says so; offline or a failed refresh keeps you in.
      if (!u && event !== "SIGNED_OUT") return;
      if (u) remember({ id: u.id, email: u.email ?? null });
      if (event === "SIGNED_OUT") remember(null);
      setUser((prev) => (u ? (prev?.id === u.id ? prev : { id: u.id, email: u.email ?? null }) : null));
    });
    return () => {
      clearTimeout(giveUp);
      sub.subscription.unsubscribe();
    };
  }, []);

  // Route guard
  useEffect(() => {
    if (!checked) return;
    const publicPath = pathname === "/login" || pathname.startsWith("/auth") || pathname === "/offline";
    if (!user && !publicPath) router.replace("/login");
    if (user && pathname === "/login") router.replace("/");
  }, [checked, user, pathname, router]);

  // Local settings row + sync engine
  useEffect(() => {
    if (!user) {
      stopSync();
      return;
    }
    (async () => {
      const existing = await db().settings.get(user.id);
      if (!existing) {
        // Not dirty: if the server already has settings, the first pull replaces these.
        await db().settings.put({ ...DEFAULT_SETTINGS, user_id: user.id, updated_at: "1970-01-01T00:00:00Z", dirty: 0 });
      }
      startSync(user.id);
    })();
  }, [user]);

  const settings = useLiveQuery(() => (user ? db().settings.get(user.id) : undefined), [user?.id]) ?? null;

  // Apply theme and typography
  useEffect(() => {
    const root = document.documentElement;
    const theme = settings?.theme ?? (localStorage.getItem("hush-theme") as Settings["theme"]) ?? "system";
    const apply = () => {
      const resolved =
        theme === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme;
      root.dataset.theme = resolved;
      const meta = document.querySelector('meta[name="theme-color"]');
      meta?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim() || "#ffffff");
    };
    apply();
    localStorage.setItem("hush-theme", theme);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    if (settings) {
      root.style.setProperty("--writing-font", FONT_STACKS[settings.font]);
      root.style.setProperty("--writing-size", `${settings.font_size}px`);
      root.style.setProperty("--writing-lh", String(settings.line_height));
      root.style.setProperty("--measure", `${settings.line_width}ch`);
    }
    return () => mq.removeEventListener("change", apply);
  }, [settings]);

  if (!supabaseConfigured()) {
    return (
      <main className="min-h-dvh grid place-items-center p-8 text-center">
        <div className="max-w-md space-y-3">
          <h1 className="text-xl font-semibold">Almost there</h1>
          <p className="text-[var(--muted)]">
            Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to your environment
            (see the README), then restart the app.
          </p>
        </div>
      </main>
    );
  }

  if (!checked) return <div className="min-h-dvh" aria-busy="true" />;

  return <AppCtx.Provider value={{ user, settings }}>{children}</AppCtx.Provider>;
}
