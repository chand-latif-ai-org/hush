"use client";
import Link from "next/link";
import { useApp, updateSettings } from "@/components/AppProvider";
import { StreakFull } from "@/components/Streaks";
import { Icon } from "@/components/Sheet";

export default function Stats() {
  const { user, settings } = useApp();
  if (!user || !settings) return null;
  return (
    <main className="mx-auto max-w-2xl px-5 py-6" style={{ paddingTop: "max(1.5rem, env(safe-area-inset-top))" }}>
      <div className="mb-6 flex items-center gap-2">
        <Link href="/" className="btn-icon" aria-label="Back to writing">
          <Icon name="back" />
        </Link>
        <h1 className="text-lg font-medium">Streaks &amp; goals</h1>
      </div>
      <label className="mb-6 flex items-center gap-3 text-sm">
        <span>Daily goal</span>
        <input
          type="number"
          min={0}
          step={50}
          className="input !w-28"
          value={settings.daily_word_goal}
          onChange={(e) => updateSettings(user.id, { daily_word_goal: Math.max(0, Number(e.target.value) || 0) })}
        />
        <span className="text-[var(--muted)]">new words</span>
      </label>
      <StreakFull userId={user.id} />
    </main>
  );
}
