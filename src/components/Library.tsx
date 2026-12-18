"use client";
import { forwardRef, useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { db, DEFAULT_CATEGORIES, DEFAULT_CATEGORY, type Doc, type Status } from "@/lib/db";
import { addCategory, deleteCategory, purgeDoc, renameCategory, restoreDoc, sortDocs, updateDoc } from "@/lib/store";
import { useApp } from "./AppProvider";
import { previewOf, stripDim } from "@/lib/text";
import { Icon, Sheet } from "./Sheet";
import { SyncIndicator } from "./SyncIndicator";
import { StreakSummary } from "./Streaks";

interface Props {
  userId: string;
  currentId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onClose?: () => void;
  mobile?: boolean;
  category: string;
  setCategory: (c: string) => void;
}

const catOf = (d: Pick<Doc, "category">) => d.category || DEFAULT_CATEGORY;

/** The user's categories in their order, plus any that only pieces carry (e.g. from another device). */
export function useCategories(userId: string): string[] {
  const { settings } = useApp();
  const used = useLiveQuery(
    async () => [...new Set((await db().documents.where("user_id").equals(userId).toArray()).filter((d) => !d.deleted_at).map(catOf))],
    [userId],
  );
  return useMemo(() => {
    const list = settings?.categories?.length ? [...settings.categories] : [...DEFAULT_CATEGORIES];
    for (const c of used ?? []) if (!list.includes(c)) list.push(c);
    return list;
  }, [settings?.categories, used]);
}

const STATUS_CHIPS: { value: Status | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "idea", label: "Ideas" },
  { value: "finished", label: "Finished" },
];

function fmtDate(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

export const Library = forwardRef<HTMLInputElement, Props>(function Library(
  { userId, currentId, onOpen, onNew, onClose, mobile, category, setCategory },
  searchRef,
) {
  const docs = useLiveQuery(() => db().documents.where("user_id").equals(userId).toArray(), [userId]) ?? [];
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "all">("all");
  const [tag, setTag] = useState<string>("all");
  const [sort, setSort] = useState<"edited" | "created" | "title">("edited");
  const [trash, setTrash] = useState(false);
  const [editCats, setEditCats] = useState(false);
  const categories = useCategories(userId);
  // If the category being viewed was renamed or deleted elsewhere, fall back to All.
  const viewing = category === "all" || categories.includes(category) ? category : "all";

  const allTags = useMemo(() => [...new Set(docs.flatMap((d) => d.tags))].sort(), [docs]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = docs.filter((d) => {
      if (trash ? !d.deleted_at : d.deleted_at) return false;
      if (!trash && viewing !== "all" && catOf(d) !== viewing) return false;
      if (status !== "all" && d.status !== status) return false;
      if (tag !== "all" && !d.tags.includes(tag)) return false;
      if (needle) {
        const inTitle = d.title.toLowerCase().includes(needle);
        // Locked documents: only their title is searchable.
        const inBody = !d.is_locked && stripDim(d.content).toLowerCase().includes(needle);
        if (!inTitle && !inBody) return false;
      }
      return true;
    });
    return sortDocs(list, sort);
  }, [docs, q, status, tag, sort, trash, viewing]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of docs) if (!d.deleted_at) m.set(catOf(d), (m.get(catOf(d)) ?? 0) + 1);
    return m;
  }, [docs]);
  const liveCount = docs.filter((d) => !d.deleted_at).length;

  const onThisDay = useMemo(() => {
    const now = new Date();
    return docs.filter((d) => {
      if (d.deleted_at) return false;
      const c = new Date(d.created_at);
      return c.getMonth() === now.getMonth() && c.getDate() === now.getDate() && c.getFullYear() < now.getFullYear();
    });
  }, [docs]);

  const trashCount = docs.filter((d) => d.deleted_at).length;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        {onClose && (
          <button className="btn-icon" onClick={onClose} aria-label="Hide library (Ctrl or Cmd + \)">
            <Icon name="sidebar" />
          </button>
        )}
        {trash ? (
          <h2 className="flex-1 px-1 text-sm font-medium">Trash</h2>
        ) : (
          <div className="flex-1 min-w-0">
            <select
              aria-label="Category"
              className="max-w-full truncate rounded-lg bg-transparent px-1 py-0.5 text-sm font-medium hover:bg-[var(--surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              value={viewing}
              onChange={(e) => {
                if (e.target.value === "__edit") setEditCats(true);
                else setCategory(e.target.value);
              }}
            >
              <option value="all">All categories ({liveCount})</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c} ({counts.get(c) ?? 0})
                </option>
              ))}
              <option value="__edit">Add or edit categories…</option>
            </select>
          </div>
        )}
        <SyncIndicator />
        <Link href="/stats" className="btn-icon" aria-label="Streaks and goals">
          <Icon name="chart" />
        </Link>
        <Link href="/settings" className="btn-icon" aria-label="Settings">
          <Icon name="settings" />
        </Link>
        {!mobile && (
          <button className="btn-icon" onClick={onNew} aria-label="New document (Ctrl or Cmd + N)">
            <Icon name="plus" />
          </button>
        )}
      </div>

      <div className="px-3 space-y-2">
        <label className="relative block">
          <span className="sr-only">Search</span>
          <Icon name="search" size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
          <input
            ref={searchRef}
            className="input !py-1.5 !pl-8 text-sm"
            placeholder="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0]) onOpen(shown[0].id);
              if (e.key === "Escape") setQ("");
            }}
          />
        </label>
        <div className="flex gap-1 overflow-x-auto text-xs" role="radiogroup" aria-label="Status">
          {STATUS_CHIPS.map((c) => (
            <button
              key={c.value}
              role="radio"
              aria-checked={status === c.value}
              onClick={() => setStatus(c.value)}
              className={`shrink-0 rounded-full border px-2.5 py-1 transition-colors ${status === c.value ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)] hover:text-[var(--fg)]"}`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 text-xs">
          {allTags.length > 0 && (
            <select aria-label="Filter by tag" className="input !w-auto !py-1 !px-2 text-xs" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="all">Any tag</option>
              {allTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Sort" className="input !w-auto !py-1 !px-2 text-xs ml-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="edited">Last edited</option>
            <option value="created">Created</option>
            <option value="title">Title</option>
          </select>
        </div>
      </div>

      {!trash && !q && onThisDay.length > 0 && (
        <div className="mx-3 mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
          <p className="label mb-1.5">On this day</p>
          <ul className="space-y-1">
            {onThisDay.slice(0, 3).map((d) => (
              <li key={d.id}>
                <button className="text-left text-sm hover:underline" onClick={() => onOpen(d.id)}>
                  {d.title || "Untitled"}{" "}
                  <span className="text-[var(--muted)]">· {new Date(d.created_at).getFullYear()}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!trash && !q && (
        <div className="px-3 pt-3">
          <StreakSummary userId={userId} />
        </div>
      )}

      <ul className="mt-2 flex-1 overflow-y-auto px-2 pb-28" aria-label="Documents">
        {shown.length === 0 && (
          <li className="px-3 py-10 text-center text-sm text-[var(--muted)]">
            {trash ? "Trash is empty." : q ? "Nothing matches that search." : viewing !== "all" || status !== "all" ? "Nothing here yet." : "No documents yet."}
          </li>
        )}
        {shown.map((d) => (
          <DocRow key={d.id} d={d} active={d.id === currentId} trash={trash} onOpen={onOpen} showCategory={viewing === "all"} />
        ))}
      </ul>

      <CategoryEditor
        open={editCats}
        onClose={() => setEditCats(false)}
        userId={userId}
        categories={categories}
        counts={counts}
        viewing={viewing}
        setViewing={setCategory}
      />

      <div className="border-t border-[var(--line)] px-3 py-2 text-xs">
        <button className="btn !px-2 !py-1 text-[var(--muted)]" onClick={() => setTrash((v) => !v)}>
          <Icon name={trash ? "back" : "trash"} size={14} />
          {trash ? "Back to library" : `Trash${trashCount ? ` (${trashCount})` : ""}`}
        </button>
      </div>
    </div>
  );
});

function DocRow({
  d,
  active,
  trash,
  onOpen,
  showCategory,
}: {
  d: Doc;
  active: boolean;
  trash: boolean;
  onOpen: (id: string) => void;
  showCategory: boolean;
}) {
  const preview = d.is_locked ? "Locked" : previewOf(d.content, 110);
  return (
    <li className="group relative">
      <button
        onClick={() => !trash && onOpen(d.id)}
        className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${active ? "bg-[var(--surface-2)]" : "hover:bg-[var(--surface)]"}`}
        aria-current={active ? "true" : undefined}
      >
        <div className="flex items-center gap-1.5">
          {d.pinned && <Icon name="pin" size={12} className="text-[var(--accent)] shrink-0" />}
          {d.is_locked && <Icon name="lock" size={12} className="text-[var(--muted)] shrink-0" />}
          <span className="truncate text-[0.92rem] font-medium">{d.title || "Untitled"}</span>
        </div>
        {preview && <p className="mt-0.5 line-clamp-2 text-[0.8rem] text-[var(--muted)]">{preview}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[0.72rem] text-[var(--muted)]">
          <span>{fmtDate(d.updated_at)}</span>
          <span>· {d.word_count.toLocaleString()} words</span>
          {showCategory && <span className="chip">{catOf(d)}</span>}
          {d.status !== "draft" && <span className={`chip badge-${d.status}`}>{d.status}</span>}
          {d.tags.slice(0, 3).map((t) => (
            <span key={t}>#{t}</span>
          ))}
        </div>
      </button>
      {trash ? (
        <div className="flex gap-1 px-3 pb-2">
          <button className="btn !py-1 text-xs" onClick={() => restoreDoc(d.id)}>
            <Icon name="restore" size={14} /> Restore
          </button>
          <button
            className="btn !py-1 text-xs text-[var(--danger)]"
            onClick={() => {
              if (confirm(`Delete “${d.title || "Untitled"}” forever? This can't be undone.`)) void purgeDoc(d.id);
            }}
          >
            Delete forever
          </button>
        </div>
      ) : (
        <button
          className={`btn-icon absolute right-2 top-2 opacity-0 group-hover:opacity-100 focus:opacity-100 ${d.pinned ? "!opacity-100 text-[var(--accent)]" : ""}`}
          onClick={() => updateDoc(d.id, { pinned: !d.pinned })}
          aria-label={d.pinned ? "Unpin" : "Pin to top"}
          aria-pressed={d.pinned}
        >
          <Icon name="pin" size={14} />
        </button>
      )}
    </li>
  );
}

function CategoryEditor({
  open,
  onClose,
  userId,
  categories,
  counts,
  viewing,
  setViewing,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  categories: string[];
  counts: Map<string, number>;
  viewing: string;
  setViewing: (c: string) => void;
}) {
  const [name, setName] = useState("");

  const add = async () => {
    const n = await addCategory(userId, name);
    if (n) {
      setName("");
      setViewing(n);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Categories">
      <div className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New category, e.g. Journal" maxLength={40} />
          <button className="btn border border-[var(--line)] shrink-0" type="submit" disabled={!name.trim()}>
            Add
          </button>
        </form>
        <ul className="space-y-2" aria-label="Your categories">
          {categories.map((c) => (
            <CategoryRow
              key={c}
              name={c}
              count={counts.get(c) ?? 0}
              canDelete={categories.length > 1}
              onRename={async (to) => {
                const n = await renameCategory(userId, c, to);
                if (n && viewing === c) setViewing(n);
              }}
              onDelete={async () => {
                const moveTo = categories.find((x) => x !== c) ?? DEFAULT_CATEGORY;
                const n = counts.get(c) ?? 0;
                const msg = n
                  ? `Delete “${c}”? Its ${n} ${n === 1 ? "piece moves" : "pieces move"} to “${moveTo}”. Nothing is deleted.`
                  : `Delete “${c}”?`;
                if (!confirm(msg)) return;
                await deleteCategory(userId, c, moveTo);
                if (viewing === c) setViewing("all");
              }}
            />
          ))}
        </ul>
        <p className="text-xs text-[var(--muted)]">Renaming moves its pieces with it. Deleting a category never deletes your writing.</p>
      </div>
    </Sheet>
  );
}

function CategoryRow({
  name,
  count,
  canDelete,
  onRename,
  onDelete,
}: {
  name: string;
  count: number;
  canDelete: boolean;
  onRename: (to: string) => void | Promise<void>;
  onDelete: () => void | Promise<void>;
}) {
  const [value, setValue] = useState(name);
  const commit = () => {
    if (value.trim() && value.trim() !== name) void onRename(value);
    else setValue(name);
  };
  return (
    <li className="flex items-center gap-2">
      <input
        className="input !py-1.5"
        aria-label={`Rename ${name}`}
        value={value}
        maxLength={40}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <span className="w-8 shrink-0 text-right text-xs text-[var(--muted)]">{count}</span>
      <button className="btn-icon text-[var(--danger)] disabled:opacity-30" onClick={() => void onDelete()} disabled={!canDelete} aria-label={`Delete ${name}`}>
        <Icon name="trash" size={14} />
      </button>
    </li>
  );
}
