"use client";
import Link from "next/link";
import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { addDays, computeStreaks, localDate } from "@/lib/text";
import { useApp } from "./AppProvider";

function useDays(userId: string) {
  const rows = useLiveQuery(() => db().stats.where("user_id").equals(userId).toArray(), [userId]) ?? [];
  return useMemo(() => Object.fromEntries(rows.map((r) => [r.date, r.words])) as Record<string, number>, [rows]);
}

export function StreakSummary({ userId }: { userId: string }) {
  const { settings } = useApp();
  const days = useDays(userId);
  const goal = settings?.daily_word_goal ?? 500;
  const today = days[localDate()] ?? 0;
  const { current } = computeStreaks(days, goal);
  const pct = goal > 0 ? Math.min(1, today / goal) : 0;
  return (
    <Link href="/stats" className="flex items-center gap-3 rounded-xl px-1 py-1 text-xs text-[var(--muted)] hover:text-[var(--fg)]">
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={today}
        aria-label="Today's words"
      >
        <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${pct * 100}%` }} />
      </div>
      <span>
        {today.toLocaleString()}/{goal.toLocaleString()} today
        {current > 0 && ` · ${current}-day streak`}
      </span>
    </Link>
  );
}

export function StreakFull({ userId }: { userId: string }) {
  const { settings } = useApp();
  const days = useDays(userId);
  const goal = settings?.daily_word_goal ?? 500;
  const { current, longest } = computeStreaks(days, goal);
  const today = localDate();

  // 20 weeks, columns of 7 days ending this week.
  const weeks = 20;
  const first = addDays(today, 6 - new Date().getDay() - (weeks * 7 - 1));
  const cells: { date: string; words: number }[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(first, i);
    if (date > today) break;
    cells.push({ date, words: days[date] ?? 0 });
  }
  const level = (w: number) => (w <= 0 ? 0 : goal <= 0 ? 4 : w >= goal ? 4 : w >= goal * 0.66 ? 3 : w >= goal * 0.33 ? 2 : 1);
  const total = Object.values(days).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3">
        {[
          ["Current streak", `${current} ${current === 1 ? "day" : "days"}`],
          ["Longest streak", `${longest} ${longest === 1 ? "day" : "days"}`],
          ["Words (shown)", total.toLocaleString()],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[var(--surface)] p-3">
            <p className="text-xs text-[var(--muted)]">{k}</p>
            <p className="mt-1 text-lg font-medium">{v}</p>
          </div>
        ))}
      </div>
      <div>
        <p className="label mb-2">Last {weeks} weeks</p>
        <div className="grid grid-flow-col grid-rows-7 gap-[3px] w-max" role="img" aria-label="Calendar of words written per day">
          {cells.map((c) => (
            <div
              key={c.date}
              title={`${c.date}: ${c.words.toLocaleString()} words`}
              className="h-3 w-3 rounded-[3px]"
              style={{
                background: level(c.words) === 0 ? "var(--surface-2)" : "var(--accent)",
                opacity: level(c.words) === 0 ? 1 : 0.25 + level(c.words) * 0.1875,
                outline: c.date === today ? "1px solid var(--fg)" : undefined,
              }}
            />
          ))}
        </div>
        <p className="mt-2 text-xs text-[var(--muted)]">
          A day counts toward your streak when you write at least your daily goal ({goal.toLocaleString()} new words).
        </p>
      </div>
    </div>
  );
}
