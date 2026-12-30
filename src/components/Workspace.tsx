"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { db } from "@/lib/db";
import { createDoc, purgeDoc, setLastOpened, updateDoc } from "@/lib/store";
import { useApp } from "./AppProvider";
import { Library } from "./Library";
import { DocumentView } from "./DocumentView";
import type { FocusMode } from "./Editor";
import { Icon } from "./Sheet";

function useMedia(q: string) {
  const [m, setM] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = matchMedia(q);
    setM(mq.matches);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

function usePref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const raw = localStorage.getItem(key);
    if (raw !== null) setV(JSON.parse(raw));
  }, [key]);
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      localStorage.setItem(key, JSON.stringify(nv));
    },
    [key],
  );
  return [v, set];
}

function clearDocParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("d")) return;
  url.searchParams.delete("d");
  window.history.replaceState(null, "", url);
}

async function isEmptyDoc(id: string) {
  const d = await db().documents.get(id);
  return !!d && !d.is_locked && !d.content.trim() && !d.title_is_manual && d.tags.length === 0;
}

export function Workspace() {
  const { user } = useApp();
  const desktop = useMedia("(min-width: 900px)");
  const [docId, setDocId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"library" | "editor">("library");
  const [sidebar, setSidebar] = usePref("hush-sidebar", true);
  const [focusMode, setFocusMode] = usePref<FocusMode>("hush-focus", "off");
  const [typewriter, setTypewriter] = usePref("hush-typewriter", false);
  /** Category the library is showing; "all" means every category. New pieces go here. */
  const [category, setCategory] = usePref<string>("hush-category", "all");
  const search = useRef<HTMLInputElement>(null);
  const prevDoc = useRef<string | null>(null);

  const open = useCallback(
    (id: string) => {
      if (!user) return;
      setDocId(id);
      setMobileView("editor");
      void setLastOpened(user.id, id);
      const url = new URL(window.location.href);
      url.searchParams.set("d", id);
      window.history.replaceState(null, "", url);
    },
    [user],
  );

  const newDoc = useCallback(async () => {
    if (!user) return;
    if (docId && (await isEmptyDoc(docId))) {
      if (category !== "all") await updateDoc(docId, { category });
      setMobileView("editor");
      return; // already looking at a blank page
    }
    const d = await createDoc(user.id, "", category === "all" ? undefined : category);
    open(d.id);
  }, [user, docId, open, category]);

  // Start on the documents list. Only a direct link to a piece (?d=<id>) opens it.
  const started = useRef(false);
  useEffect(() => {
    if (!user || started.current) return;
    started.current = true;
    setSidebar(true);
    (async () => {
      const fromUrl = new URL(window.location.href).searchParams.get("d");
      if (!fromUrl) return;
      const d = await db().documents.get(fromUrl);
      if (d && d.user_id === user.id && !d.deleted_at) open(fromUrl);
      else clearDocParam();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, open]);

  const closeDoc = useCallback(() => {
    clearDocParam();
    if (desktop) setDocId(null);
    else setMobileView("library");
  }, [desktop]);

  // Throw away blank documents you opened and left without writing.
  useEffect(() => {
    const prev = prevDoc.current;
    prevDoc.current = docId;
    if (prev && prev !== docId) {
      setTimeout(async () => {
        if (await isEmptyDoc(prev)) await purgeDoc(prev);
      }, 1500);
    }
  }, [docId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === "n" && !e.shiftKey) {
        e.preventDefault();
        void newDoc();
      } else if (k === "k") {
        e.preventDefault();
        if (desktop) setSidebar(true);
        else setMobileView("library");
        setTimeout(() => search.current?.focus(), 30);
      } else if (k === "f" && e.shiftKey) {
        e.preventDefault();
        setFocusMode(focusMode === "off" ? "sentence" : focusMode === "sentence" ? "paragraph" : "off");
      } else if (e.key === "\\") {
        e.preventDefault();
        setSidebar(!sidebar);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newDoc, desktop, sidebar, setSidebar, focusMode, setFocusMode]);

  if (!user || desktop === null) return <div className="h-dvh" aria-busy="true" />;

  const view = docId && (
    <DocumentView
      userId={user.id}
      docId={docId}
      mobile={!desktop}
      sidebarOpen={sidebar}
      onToggleSidebar={() => setSidebar(!sidebar)}
      onBack={closeDoc}
      onNew={newDoc}
      focusMode={focusMode}
      setFocusMode={setFocusMode}
      typewriter={typewriter}
      setTypewriter={setTypewriter}
    />
  );

  if (!desktop) {
    return (
      <div className="h-dvh">
        {mobileView === "library" ? (
          <div className="relative h-full" style={{ paddingTop: "env(safe-area-inset-top)" }}>
            <Library ref={search} userId={user.id} currentId={docId} onOpen={open} onNew={newDoc} category={category} setCategory={setCategory} mobile />
            <button
              onClick={newDoc}
              aria-label="New document"
              className="fixed right-5 z-20 grid h-14 w-14 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-lg"
              style={{ bottom: "max(1.25rem, calc(env(safe-area-inset-bottom) + 1rem))" }}
            >
              <Icon name="plus" size={24} />
            </button>
          </div>
        ) : (
          view
        )}
      </div>
    );
  }

  return (
    <div className="flex h-dvh">
      <aside
        className={`shrink-0 overflow-hidden border-r border-[var(--line)] bg-[var(--surface)]/40 transition-[width] duration-300 ${sidebar ? "w-[320px]" : "w-0 border-r-0"}`}
        aria-hidden={!sidebar}
        inert={!sidebar ? true : undefined}
      >
        <div className="h-full w-[320px]">
          <Library ref={search} userId={user.id} currentId={docId} onOpen={open} onNew={newDoc} category={category} setCategory={setCategory} onClose={() => setSidebar(false)} />
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        {view || (
          <div className="relative grid h-full place-items-center p-8 text-center">
            {!sidebar && (
              <button className="btn-icon absolute left-2 top-2" onClick={() => setSidebar(true)} aria-label="Show library (Ctrl or Cmd + \)">
                <Icon name="sidebar" />
              </button>
            )}
            <div className="space-y-3 text-[var(--muted)]">
              <p>Pick a piece from the list, or start a new one.</p>
              <button className="btn btn-primary" onClick={newDoc}>
                <Icon name="plus" /> New piece
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
