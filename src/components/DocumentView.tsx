"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, DEFAULT_CATEGORY, type Doc, type Status } from "@/lib/db";
import { saveText, snapshot, trashDoc, updateDoc } from "@/lib/store";
import { countChars, countWords, readingMinutes, stripDim } from "@/lib/text";
import { encryptText } from "@/lib/crypto";
import { getKey, isUnlocked, onLockChange, relock, unlock } from "@/lib/lock";
import { decryptDoc, lockDoc, unlockDocPermanently } from "@/lib/locking";
import { onRemoteChange } from "@/lib/sync";
import { copyText, downloadText, exportPdf } from "@/lib/export";
import { Editor, type EditorHandle, type FocusMode } from "./Editor";
import { Icon, Sheet } from "./Sheet";
import { PinPrompt } from "./PinPrompt";
import { HistoryPanel } from "./HistoryPanel";
import { CaptionSheet } from "./CaptionSheet";
import { SlidesSheet } from "./SlidesSheet";
import { SyncIndicator } from "./SyncIndicator";
import { useApp } from "./AppProvider";
import { useCategories } from "./Library";

const SAVE_DEBOUNCE = 500;
const AUTO_SNAPSHOT_ACTIVE_MS = 10 * 60 * 1000;
const ACTIVE_GAP_MS = 60 * 1000;

interface Props {
  userId: string;
  docId: string;
  mobile: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onBack: () => void;
  onNew: () => void;
  focusMode: FocusMode;
  setFocusMode: (m: FocusMode) => void;
  typewriter: boolean;
  setTypewriter: (v: boolean) => void;
}

export function DocumentView(p: Props) {
  const { settings } = useApp();
  const doc = useLiveQuery(async () => (await db().documents.get(p.docId)) ?? null, [p.docId]);
  const [unlocked, setUnlocked] = useState(isUnlocked());
  useEffect(() => onLockChange(() => setUnlocked(isUnlocked())), []);

  if (doc === undefined) return <div className="h-full" aria-busy="true" />;
  if (doc === null || !doc) {
    return (
      <div className="grid h-full place-items-center text-[var(--muted)]">
        <div className="space-y-3 text-center">
          <p>This document isn&apos;t here any more.</p>
          <button className="btn btn-primary" onClick={p.onNew}>
            New document
          </button>
        </div>
      </div>
    );
  }
  if (doc.is_locked && !unlocked) {
    return (
      <div className="relative h-full">
        <TopLeft {...p} />
        <PinPrompt userId={p.userId} hasPin={!!settings?.pin_hash} title={doc.title} />
      </div>
    );
  }
  return <Writing key={doc.id + (doc.is_locked ? ":locked" : "")} {...p} doc={doc} />;
}

function TopLeft(p: Props) {
  return (
    <div className="absolute left-2 top-2 z-10 flex gap-1 no-print" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      {p.mobile ? (
        <button className="btn-icon" onClick={p.onBack} aria-label="Back to library">
          <Icon name="back" />
        </button>
      ) : (
        !p.sidebarOpen && (
          <button className="btn-icon" onClick={p.onToggleSidebar} aria-label="Show library (Ctrl or Cmd + \)">
            <Icon name="sidebar" />
          </button>
        )
      )}
    </div>
  );
}

function Writing(p: Props & { doc: Doc }) {
  const { doc } = p;
  const { settings } = useApp();
  const editor = useRef<EditorHandle>(null);
  const [initial, setInitial] = useState<string | null>(doc.is_locked ? null : doc.content);
  const [stats, setStats] = useState({ words: doc.word_count, chars: 0 });
  const [chrome, setChrome] = useState(true);
  const [menu, setMenu] = useState(false);
  const [history, setHistory] = useState(false);
  const [caption, setCaption] = useState(false);
  const [slides, setSlides] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pinAsk, setPinAsk] = useState(false);

  const pending = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeMs = useRef(0);
  const lastEdit = useRef(0);
  const changedSinceSnapshot = useRef(false);
  const docRef = useRef(doc);
  docRef.current = doc;

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  // Decrypt locked documents into memory only.
  useEffect(() => {
    if (!doc.is_locked) return;
    decryptDoc(doc.encrypted_content)
      .then(setInitial)
      .catch(() => relock());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flush = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    const d = docRef.current;
    if (d.is_locked) {
      const key = getKey();
      if (!key) return; // relocked; the last debounced save already ran
      await saveText(d.id, text, await encryptText(key, text));
    } else {
      await saveText(d.id, text);
    }
  }, []);

  const takeSnapshot = useCallback(
    async (reason: "auto" | "session" | "manual") => {
      await flush();
      const fresh = await db().documents.get(docRef.current.id);
      if (!fresh) return;
      const v = await snapshot(fresh, reason);
      changedSinceSnapshot.current = false;
      activeMs.current = 0;
      return v;
    },
    [flush],
  );

  const onChange = useCallback(
    (text: string) => {
      pending.current = text;
      changedSinceSnapshot.current = true;
      setChrome(false);
      const now = Date.now();
      if (lastEdit.current && now - lastEdit.current < ACTIVE_GAP_MS) activeMs.current += now - lastEdit.current;
      lastEdit.current = now;
      if (activeMs.current >= AUTO_SNAPSHOT_ACTIVE_MS) void takeSnapshot("auto");
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE);
    },
    [flush, takeSnapshot],
  );

  const onStats = useCallback((text: string) => {
    if (statsTimer.current) clearTimeout(statsTimer.current);
    const run = () => setStats({ words: countWords(text), chars: countChars(stripDim(text)) });
    // Small documents update instantly; long ones a moment later so typing stays smooth.
    if (text.length < 40_000) run();
    else statsTimer.current = setTimeout(run, 250);
  }, []);

  // Session end: save and snapshot when leaving the document or hiding the app.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        void flush();
        if (changedSinceSnapshot.current) void takeSnapshot("session");
      }
    };
    const onPageHide = () => void flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      void flush().then(() => {
        if (changedSinceSnapshot.current) void takeSnapshot("session");
      });
    };
  }, [flush, takeSnapshot]);

  // A newer copy arrived from another device: show it (if nothing is waiting to be saved here).
  useEffect(
    () =>
      onRemoteChange(async (id) => {
        if (id !== docRef.current.id) return;
        const fresh = await db().documents.get(id);
        if (!fresh || !editor.current) return;
        if (pending.current !== null) {
          // You're mid-sentence here: keep your text, and keep the other device's copy as a version.
          await snapshot(fresh, "conflict");
          return;
        }
        const text = fresh.is_locked ? await decryptDoc(fresh.encrypted_content).catch(() => null) : fresh.content;
        if (text !== null && text !== editor.current.getText()) editor.current.setText(text);
      }),
    [],
  );

  // Show menus again when the pointer moves.
  useEffect(() => {
    const show = () => setChrome(true);
    window.addEventListener("mousemove", show);
    return () => window.removeEventListener("mousemove", show);
  }, []);

  const text = () => editor.current?.getText() ?? "";

  async function restore(versionText: string) {
    await flush();
    const d = await db().documents.get(doc.id);
    if (d) await snapshot(d, "restore");
    editor.current?.setText(versionText, false);
    pending.current = versionText;
    await flush();
    flash("Version restored");
  }

  const cycleFocus = () => p.setFocusMode(p.focusMode === "off" ? "sentence" : p.focusMode === "sentence" ? "paragraph" : "off");

  if (initial === null) return <div className="h-full" aria-busy="true" />;

  return (
    <div className="relative flex h-full flex-col">
      {/* Top bar: fades out while typing, back on hover or tap */}
      <header
        className={`fade absolute inset-x-0 top-0 z-10 flex items-center gap-1 px-2 py-2 no-print bg-gradient-to-b from-[var(--bg)] via-[var(--bg)]/80 to-transparent ${chrome ? "" : "chrome-hidden"}`}
        style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      >
        <TopLeftInline {...p} />
        <div className="flex-1" />
        <SyncIndicator className="mr-1" />
        <button className="btn-icon" onClick={cycleFocus} aria-label={`Focus mode: ${p.focusMode} (Ctrl or Cmd + Shift + F)`} aria-pressed={p.focusMode !== "off"}>
          <Icon name="focus" className={p.focusMode !== "off" ? "text-[var(--accent)]" : ""} />
        </button>
        <button className="btn-icon" onClick={() => p.setTypewriter(!p.typewriter)} aria-label="Typewriter mode" aria-pressed={p.typewriter}>
          <Icon name="type" className={p.typewriter ? "text-[var(--accent)]" : ""} />
        </button>
        <button className="btn-icon" onClick={() => setMenu(true)} aria-label="Document menu">
          <Icon name="dots" />
        </button>
      </header>

      <div
        className="min-h-0 flex-1"
        onClick={() => {
          if (p.mobile) setChrome(true);
        }}
      >
        <Editor
          ref={editor}
          docKey={doc.id}
          initialText={initial}
          onChange={onChange}
          onStats={onStats}
          focusMode={p.focusMode}
          typewriter={p.typewriter}
        />
      </div>

      <footer
        className={`fade pointer-events-none absolute inset-x-0 bottom-0 flex justify-center gap-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-6 text-xs text-[var(--muted)] no-print bg-gradient-to-t from-[var(--bg)] to-transparent ${chrome ? "opacity-100" : "opacity-60"}`}
        aria-live="off"
      >
        <span>{stats.words.toLocaleString()} words</span>
        <span>{stats.chars.toLocaleString()} characters</span>
        <span>{readingMinutes(stats.words)} min read</span>
        {focusLabel(p.focusMode)}
      </footer>

      {toast && (
        <div role="status" className="fixed bottom-14 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[var(--fg)] px-4 py-2 text-sm text-[var(--bg)] shadow-lg">
          {toast}
        </div>
      )}

      <DocMenu
        open={menu}
        onClose={() => setMenu(false)}
        doc={doc}
        hasPin={!!settings?.pin_hash}
        actions={{
          saveVersion: async () => {
            await takeSnapshot("manual");
            flash("Version saved");
          },
          history: () => setHistory(true),
          copyAll: async () => flash((await copyText(stripDim(text()))) ? "Copied" : "Couldn't copy"),
          md: () => downloadText(stripDim(text()), doc.title, "md"),
          txt: () => downloadText(stripDim(text()), doc.title, "txt"),
          pdf: () => exportPdf(stripDim(text()), doc.title),
          caption: () => setCaption(true),
          slides: () => setSlides(true),
          lock: async () => {
            await flush();
            if (!isUnlocked()) {
              setPinAsk(true);
              return;
            }
            try {
              await lockDoc(doc.id);
            } catch (e) {
              flash((e as Error).message);
            }
          },
          lockNow: async () => {
            await flush();
            relock();
          },
          unlockForever: async () => {
            await flush();
            if (confirm("Remove the lock? This document will be stored as plain text again.")) await unlockDocPermanently(doc.id);
          },
          trash: async () => {
            await flush();
            await trashDoc(doc.id);
            p.onBack();
          },
        }}
      />
      <Sheet open={pinAsk} onClose={() => setPinAsk(false)} title="Enter your PIN to lock">
        <PinInline
          userId={p.userId}
          onDone={async () => {
            setPinAsk(false);
            await lockDoc(doc.id);
          }}
        />
      </Sheet>
      <HistoryPanel open={history} onClose={() => setHistory(false)} docId={doc.id} onRestore={restore} />
      {caption && <CaptionSheet open onClose={() => setCaption(false)} text={text()} />}
      {slides && (
        <SlidesSheet open onClose={() => setSlides(false)} text={text()} title={doc.title} defaultSignature={settings?.signature ?? ""} />
      )}
    </div>
  );
}

function PinInline({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await unlock(userId, pin)) onDone();
        else {
          setErr(true);
          setPin("");
        }
      }}
    >
      <input className="input text-center tracking-[0.5em]" type="password" inputMode="numeric" aria-label="PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
      {err && <p role="alert" className="text-sm text-[var(--danger)]">That PIN isn&apos;t right.</p>}
      <button className="btn btn-primary w-full justify-center" disabled={pin.length < 4}>
        Lock document
      </button>
    </form>
  );
}

function focusLabel(m: FocusMode) {
  if (m === "off") return null;
  return <span>Focus: {m}</span>;
}

function TopLeftInline(p: Props) {
  if (p.mobile)
    return (
      <button className="btn-icon" onClick={p.onBack} aria-label="Back to library">
        <Icon name="back" />
      </button>
    );
  if (p.sidebarOpen) return null;
  return (
    <button className="btn-icon" onClick={p.onToggleSidebar} aria-label="Show library (Ctrl or Cmd + \)">
      <Icon name="sidebar" />
    </button>
  );
}

function DocMenu({
  open,
  onClose,
  doc,
  hasPin,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  doc: Doc;
  hasPin: boolean;
  actions: Record<
    "saveVersion" | "history" | "copyAll" | "md" | "txt" | "pdf" | "caption" | "slides" | "lock" | "lockNow" | "unlockForever" | "trash",
    () => void | Promise<void>
  >;
}) {
  const [title, setTitle] = useState(doc.title_is_manual ? doc.title : "");
  const [tags, setTags] = useState(doc.tags.join(", "));
  const categories = useCategories(doc.user_id);
  useEffect(() => {
    if (open) {
      setTitle(doc.title_is_manual ? doc.title : "");
      setTags(doc.tags.join(", "));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const run = (fn: () => void | Promise<void>) => async () => {
    onClose();
    await fn();
  };

  const saveMeta = () => {
    const t = tags
      .split(",")
      .map((s) => s.trim().replace(/^#/, ""))
      .filter(Boolean);
    void updateDoc(doc.id, { tags: [...new Set(t)] });
    if (title !== (doc.title_is_manual ? doc.title : "")) void updateDoc(doc.id, { title: title.trim() });
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        saveMeta();
        onClose();
      }}
      title={doc.title || "Untitled"}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="label">Title</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveMeta} placeholder="Uses the first line" />
          </label>
          <label className="block space-y-1">
            <span className="label">Tags</span>
            <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} onBlur={saveMeta} placeholder="poems, drafts" />
          </label>
          <label className="block space-y-1">
            <span className="label">Category</span>
            <select className="input" value={doc.category || DEFAULT_CATEGORY} onChange={(e) => updateDoc(doc.id, { category: e.target.value })}>
              {(categories.includes(doc.category || DEFAULT_CATEGORY) ? categories : [doc.category || DEFAULT_CATEGORY, ...categories]).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1">
            <span className="label">Status</span>
            {/* "draft" is the plain no-status state; tapping the active button clears it. */}
            <div className="flex gap-1" role="group" aria-label="Status">
              {(["idea", "finished"] as Status[]).map((s) => (
                <button
                  key={s}
                  aria-pressed={doc.status === s}
                  onClick={() => updateDoc(doc.id, { status: doc.status === s ? "draft" : s })}
                  className={`btn flex-1 justify-center capitalize border ${doc.status === s ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)]"}`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1">
          <button className="menu-item" onClick={() => updateDoc(doc.id, { pinned: !doc.pinned })}>
            <Icon name="pin" /> {doc.pinned ? "Unpin" : "Pin to top"}
          </button>
          <button className="menu-item" onClick={run(actions.copyAll)}>
            <Icon name="copy" /> Copy all
          </button>
          <button className="menu-item" onClick={run(actions.saveVersion)}>
            <Icon name="history" /> Save version
          </button>
          <button className="menu-item" onClick={run(actions.history)}>
            <Icon name="restore" /> Version history
          </button>
          <button className="menu-item" onClick={run(actions.caption)}>
            <Icon name="instagram" /> Copy as caption
          </button>
          <button className="menu-item" onClick={run(actions.slides)}>
            <Icon name="image" /> Make slides
          </button>
          <button className="menu-item" onClick={run(actions.md)}>
            <Icon name="download" /> Markdown (.md)
          </button>
          <button className="menu-item" onClick={run(actions.txt)}>
            <Icon name="download" /> Text (.txt)
          </button>
          <button className="menu-item" onClick={run(actions.pdf)}>
            <Icon name="download" /> PDF
          </button>
          {doc.is_locked ? (
            <>
              <button className="menu-item" onClick={run(actions.lockNow)}>
                <Icon name="lock" /> Lock now
              </button>
              <button className="menu-item" onClick={run(actions.unlockForever)}>
                <Icon name="unlock" /> Remove lock
              </button>
            </>
          ) : hasPin ? (
            <button className="menu-item" onClick={run(actions.lock)}>
              <Icon name="lock" /> Lock with PIN
            </button>
          ) : (
            <a className="menu-item" href="/settings#pin">
              <Icon name="lock" /> Set a PIN to lock
            </a>
          )}
          <button className="menu-item text-[var(--danger)]" onClick={run(actions.trash)}>
            <Icon name="trash" /> Move to trash
          </button>
        </div>
      </div>
    </Sheet>
  );
}
