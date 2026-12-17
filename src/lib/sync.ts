"use client";
// Background sync between IndexedDB and Supabase.
//
// Rules:
// - The UI only ever reads and writes IndexedDB. This module moves data in the background.
// - Every local document remembers the server version it was based on (base_server_updated_at).
// - Conflict = this device has unsynced changes AND the server copy changed since our base.
//   The copy with the newer updated_at stays the document; the other copy is saved as a
//   version in document_versions. Text is never silently thrown away.

import type { RealtimeChannel } from "@supabase/supabase-js";
import { db, DEFAULT_CATEGORIES, DEFAULT_CATEGORY, getMeta, nowIso, setMeta, uuid, type Doc, type Settings, type Version } from "./db";
import { supabase, supabaseConfigured } from "./supabase";

export type SyncState = "synced" | "saving" | "offline" | "error";

type Listener = (s: SyncState) => void;
const listeners = new Set<Listener>();
let state: SyncState = "synced";
let userId: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;
let channel: RealtimeChannel | null = null;

function setState(s: SyncState) {
  if (s === state) return;
  state = s;
  listeners.forEach((l) => l(s));
}
export function getSyncState() {
  return state;
}
export function onSyncState(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

let forcedOffline = false;
const online = () => !forcedOffline && (typeof navigator === "undefined" || navigator.onLine !== false);

/** Tests only: act as a signed-in user without browser listeners, and simulate going offline. */
export function __testSetUser(uid: string | null) {
  userId = uid;
}
let manualOnly = false;
export function __testManual(v: boolean) {
  manualOnly = v;
}
export function __testSetOffline(v: boolean) {
  forcedOffline = v;
}

/** Ask for a sync soon. Cheap to call on every keystroke-save. */
export function requestSync(delay = 1200) {
  if (!userId || manualOnly) return;
  if (!online()) {
    setState("offline");
    return;
  }
  setState("saving");
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export async function syncNow(): Promise<void> {
  if (!userId || !supabaseConfigured()) return;
  if (!online()) {
    setState("offline");
    return;
  }
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        setState("saving");
        await pushAll(userId!);
        await pullAll(userId!);
      } while (again);
      const left = await db().documents.where("dirty").equals(1).count();
      setState(left ? "saving" : "synced");
      if (left && !manualOnly) requestSync(5000);
    } catch (e) {
      console.warn("[sync]", e);
      setState(online() ? "error" : "offline");
      // Back off and retry.
      if (timer) clearTimeout(timer);
      if (!manualOnly) timer = setTimeout(() => void syncNow(), online() ? 15000 : 3000);
    } finally {
      running = null;
    }
  })();
  return running;
}

// ------------------------------------------------------------------
// Mapping
// ------------------------------------------------------------------

type RemoteDoc = Omit<Doc, "dirty" | "base_server_updated_at"> & { server_updated_at: string };

const REMOTE_FIELDS =
  "id,user_id,title,title_is_manual,content,tags,category,status,pinned,is_locked,encrypted_content,word_count,created_at,updated_at,deleted_at,server_updated_at";

function toRemote(d: Doc) {
  return {
    id: d.id,
    user_id: d.user_id,
    title: d.title,
    title_is_manual: d.title_is_manual,
    content: d.is_locked ? "" : d.content,
    tags: d.tags,
    category: d.category || DEFAULT_CATEGORY,
    status: d.status,
    pinned: d.pinned,
    is_locked: d.is_locked,
    encrypted_content: d.is_locked ? d.encrypted_content : null,
    word_count: d.word_count,
    created_at: d.created_at,
    updated_at: d.updated_at,
    deleted_at: d.deleted_at,
  };
}

function fromRemote(r: RemoteDoc): Doc {
  const { server_updated_at, ...rest } = r;
  return { ...rest, tags: r.tags ?? [], category: r.category || DEFAULT_CATEGORY, dirty: 0, base_server_updated_at: server_updated_at };
}

const bodyOf = (d: Pick<Doc, "is_locked" | "content" | "encrypted_content">) =>
  d.is_locked ? d.encrypted_content ?? "" : d.content;

// ------------------------------------------------------------------
// Conflict resolution (pure, exported for tests)
// ------------------------------------------------------------------

export interface Resolution {
  keep: "local" | "remote";
  /** The losing copy's text, saved as a version (null when both texts are identical). */
  loserVersion: { content: string; word_count: number } | null;
}

export function resolveConflict(local: Doc, remote: RemoteDoc): Resolution {
  const keep = local.updated_at >= remote.updated_at ? "local" : "remote";
  const loser = keep === "local" ? remote : local;
  const winner = keep === "local" ? local : remote;
  const same = bodyOf(loser) === bodyOf(winner);
  return {
    keep,
    loserVersion: same || !bodyOf(loser).trim() ? null : { content: bodyOf(loser), word_count: loser.word_count },
  };
}

async function saveConflictVersion(docId: string, uid: string, v: { content: string; word_count: number }) {
  const version: Version = {
    id: uuid(),
    document_id: docId,
    user_id: uid,
    content: v.content,
    word_count: v.word_count,
    reason: "conflict",
    created_at: nowIso(),
    dirty: 1,
  };
  await db().versions.put(version);
}

// ------------------------------------------------------------------
// Push
// ------------------------------------------------------------------

async function pushAll(uid: string) {
  await pushPurges();
  await pushDocs(uid);
  await pushPlainVersionPurges();
  await pushVersions(uid);
  await pushStats(uid);
  await pushSettings(uid);
}

async function pushPurges() {
  const raw = await getMeta("purge_queue");
  const q: string[] = raw ? JSON.parse(raw) : [];
  if (!q.length) return;
  const { error } = await supabase().from("documents").delete().in("id", q);
  if (error) throw error;
  await setMeta("purge_queue", "[]");
}

/** After a document is locked, delete its plain-text versions from the server. */
async function pushPlainVersionPurges() {
  const raw = await getMeta("purge_plain_versions");
  const q: string[] = raw ? JSON.parse(raw) : [];
  if (!q.length) return;
  const { error } = await supabase().from("document_versions").delete().in("document_id", q).not("content", "like", "enc1:%");
  if (error) throw error;
  await setMeta("purge_plain_versions", "[]");
}

async function pushDocs(uid: string) {
  const dirty = await db().documents.where("dirty").equals(1).filter((d) => d.user_id === uid).toArray();
  for (let i = 0; i < dirty.length; i += 50) {
    const batch = dirty.slice(i, i + 50);
    const { data, error } = await supabase()
      .from("documents")
      .select(REMOTE_FIELDS)
      .in("id", batch.map((d) => d.id));
    if (error) throw error;
    const remote = new Map((data as unknown as RemoteDoc[]).map((r) => [r.id, r]));
    for (const local of batch) await pushOne(uid, local, remote.get(local.id) ?? null);
  }
}

async function pushOne(uid: string, local: Doc, remote: RemoteDoc | null) {
  let toSend = local;
  if (remote && remote.server_updated_at !== local.base_server_updated_at) {
    // Both sides changed since our last sync.
    const r = resolveConflict(local, remote);
    if (r.loserVersion) await saveConflictVersion(local.id, uid, r.loserVersion);
    if (r.keep === "remote") {
      await acceptRemote(remote, local.updated_at);
      return;
    }
    toSend = { ...local, base_server_updated_at: remote.server_updated_at };
  }

  let written: { server_updated_at: string } | null = null;
  if (!remote) {
    const { data, error } = await supabase()
      .from("documents")
      .insert(toRemote(toSend))
      .select("server_updated_at")
      .maybeSingle();
    if (error) {
      // Someone else inserted it a moment ago: retry as a normal sync next round.
      if (error.code === "23505") {
        again = true;
        return;
      }
      throw error;
    }
    written = data;
  } else {
    // Conditional update: only succeeds if the server copy is still the one we compared against.
    const { data, error } = await supabase()
      .from("documents")
      .update(toRemote(toSend))
      .eq("id", toSend.id)
      .eq("server_updated_at", toSend.base_server_updated_at!)
      .select("server_updated_at");
    if (error) throw error;
    if (!data || data.length === 0) {
      again = true; // changed underneath us; next round resolves it
      return;
    }
    written = data[0];
  }
  if (!written) return;
  const serverTs = written.server_updated_at;
  // Clear dirty only if nothing was typed while we were pushing.
  await db().transaction("rw", db().documents, async () => {
    const cur = await db().documents.get(local.id);
    if (!cur) return;
    if (cur.updated_at === local.updated_at) await db().documents.update(local.id, { dirty: 0, base_server_updated_at: serverTs });
    else await db().documents.update(local.id, { base_server_updated_at: serverTs });
  });
}

/** Replace the local copy with the server copy, unless the user typed more since `expectedUpdatedAt`. */
async function acceptRemote(remote: RemoteDoc, expectedUpdatedAt?: string) {
  await db().transaction("rw", db().documents, async () => {
    const cur = await db().documents.get(remote.id);
    if (cur && expectedUpdatedAt && cur.updated_at !== expectedUpdatedAt) {
      // New local edits arrived meanwhile: keep them, rebase on the server copy, push next round.
      await db().documents.update(remote.id, { base_server_updated_at: remote.server_updated_at });
      again = true;
      return;
    }
    await db().documents.put(fromRemote(remote));
  });
  remoteChangeListeners.forEach((l) => l(remote.id));
}

async function pushVersions(uid: string) {
  const dirty = await db().versions.where("dirty").equals(1).filter((v) => v.user_id === uid).toArray();
  if (!dirty.length) return;
  // Only versions whose document already exists on the server (foreign key).
  const docs = await db().documents.bulkGet([...new Set(dirty.map((v) => v.document_id))]);
  const ready = new Set(docs.filter((d) => d && d.base_server_updated_at).map((d) => d!.id));
  const rows = dirty.filter((v) => ready.has(v.document_id));
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const { error } = await supabase()
      .from("document_versions")
      .upsert(
        batch.map(({ dirty: _d, ...v }) => v),
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (error) throw error;
    await db().versions.bulkUpdate(batch.map((v) => ({ key: v.id, changes: { dirty: 0 as const } })));
  }
}

async function pushStats(uid: string) {
  const pending = await db().stats.filter((s) => s.user_id === uid && s.pending !== 0).toArray();
  for (const s of pending) {
    const delta = s.pending;
    const { data, error } = await supabase().rpc("add_words", { p_date: s.date, p_delta: delta });
    if (error) throw error;
    await db().transaction("rw", db().stats, async () => {
      const cur = await db().stats.get(s.key);
      if (!cur) return;
      const stillPending = cur.pending - delta;
      await db().stats.update(s.key, { pending: stillPending, words: Math.max(0, (data as number) + stillPending) });
    });
  }
}

async function pushSettings(uid: string) {
  const s = await db().settings.get(uid);
  if (!s || !s.dirty) return;
  const { dirty: _d, ...row } = s;
  const { error } = await supabase().from("user_settings").upsert(row, { onConflict: "user_id" });
  if (error) throw error;
  const cur = await db().settings.get(uid);
  if (cur && cur.updated_at === s.updated_at) await db().settings.update(uid, { dirty: 0 });
}

// ------------------------------------------------------------------
// Pull
// ------------------------------------------------------------------

async function pullAll(uid: string) {
  await pullDocs(uid);
  await pullPurged(uid);
  await pullStats(uid);
  await pullSettings(uid);
}

async function pullDocs(uid: string) {
  const cursorKey = `pull_cursor:${uid}`;
  let cursor = (await getMeta(cursorKey)) ?? "1970-01-01T00:00:00Z";
  for (;;) {
    const { data, error } = await supabase()
      .from("documents")
      .select(REMOTE_FIELDS)
      .eq("user_id", uid)
      .gt("server_updated_at", cursor)
      .order("server_updated_at", { ascending: true })
      .limit(200);
    if (error) throw error;
    const rows = data as unknown as RemoteDoc[];
    for (const remote of rows) {
      const local = await db().documents.get(remote.id);
      if (!local) {
        // Skip documents this device purged but hasn't pushed the delete for yet.
        const q: string[] = JSON.parse((await getMeta("purge_queue")) ?? "[]");
        if (!q.includes(remote.id)) await acceptRemote(remote);
      } else if (!local.dirty) {
        if (local.base_server_updated_at !== remote.server_updated_at) await acceptRemote(remote, local.updated_at);
      } else if (local.base_server_updated_at !== remote.server_updated_at) {
        const r = resolveConflict(local, remote);
        if (r.loserVersion) await saveConflictVersion(local.id, uid, r.loserVersion);
        if (r.keep === "remote") await acceptRemote(remote, local.updated_at);
        else {
          await db().documents.update(local.id, { base_server_updated_at: remote.server_updated_at });
          again = true;
        }
      }
      cursor = remote.server_updated_at;
    }
    await setMeta(cursorKey, cursor);
    if (rows.length < 200) break;
  }
}

/** Documents deleted forever on another device: remove them here too (only ones in the trash). */
async function pullPurged(uid: string) {
  const trashed = await db().documents.filter((d) => d.user_id === uid && !!d.deleted_at && !d.dirty && !!d.base_server_updated_at).toArray();
  for (let i = 0; i < trashed.length; i += 100) {
    const ids = trashed.slice(i, i + 100).map((d) => d.id);
    const { data, error } = await supabase().from("documents").select("id").in("id", ids);
    if (error) throw error;
    const alive = new Set((data as { id: string }[]).map((r) => r.id));
    const gone = ids.filter((id) => !alive.has(id));
    if (gone.length) {
      await db().documents.bulkDelete(gone);
      await db().versions.where("document_id").anyOf(gone).delete();
    }
  }
}

async function pullStats(uid: string) {
  const since = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await supabase().from("writing_stats").select("date,words_written").eq("user_id", uid).gte("date", since);
  if (error) throw error;
  await db().transaction("rw", db().stats, async () => {
    for (const row of data as { date: string; words_written: number }[]) {
      const key = `${uid}:${row.date}`;
      const cur = await db().stats.get(key);
      const pending = cur?.pending ?? 0;
      await db().stats.put({ key, user_id: uid, date: row.date, pending, words: Math.max(0, row.words_written + pending) });
    }
  });
}

async function pullSettings(uid: string) {
  const local = await db().settings.get(uid);
  if (local?.dirty) return;
  const { data, error } = await supabase().from("user_settings").select("*").eq("user_id", uid).maybeSingle();
  if (error) throw error;
  if (data) await db().settings.put({ ...(data as Omit<Settings, "dirty">), line_height: Number(data.line_height), categories: Array.isArray(data.categories) && data.categories.length ? data.categories : [...DEFAULT_CATEGORIES], dirty: 0 });
}

/** Fetch the server's versions of one document into IndexedDB (history panel). */
export async function pullVersions(docId: string) {
  if (!userId || !online() || !supabaseConfigured()) return;
  const { data, error } = await supabase()
    .from("document_versions")
    .select("id,document_id,user_id,content,word_count,reason,created_at")
    .eq("document_id", docId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return;
  const have = new Set((await db().versions.where("document_id").equals(docId).primaryKeys()) as string[]);
  const fresh = (data as Omit<Version, "dirty">[]).filter((v) => !have.has(v.id)).map((v) => ({ ...v, dirty: 0 as const }));
  if (fresh.length) await db().versions.bulkPut(fresh);
}

// ------------------------------------------------------------------
// Lifecycle
// ------------------------------------------------------------------

type RemoteChangeListener = (docId: string) => void;
const remoteChangeListeners = new Set<RemoteChangeListener>();
/** Called when a document's text was replaced by a newer copy from another device. */
export function onRemoteChange(l: RemoteChangeListener): () => void {
  remoteChangeListeners.add(l);
  return () => remoteChangeListeners.delete(l);
}

const onOnline = () => void syncNow();
const onOffline = () => setState("offline");
const onFocus = () => void syncNow();
const onVisible = () => {
  if (document.visibilityState === "visible") void syncNow();
};

export function startSync(uid: string) {
  if (userId === uid) return;
  stopSync();
  userId = uid;
  if (!supabaseConfigured()) return;
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisible);
  channel = supabase()
    .channel(`hush:${uid}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "documents", filter: `user_id=eq.${uid}` }, () => requestSync(300))
    .on("postgres_changes", { event: "*", schema: "public", table: "user_settings", filter: `user_id=eq.${uid}` }, () => requestSync(300))
    .subscribe();
  if (!online()) setState("offline");
  void syncNow();
}

export function stopSync() {
  if (timer) clearTimeout(timer);
  timer = null;
  userId = null;
  if (typeof window === "undefined") return;
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  window.removeEventListener("focus", onFocus);
  document.removeEventListener("visibilitychange", onVisible);
  if (channel) void supabase().removeChannel(channel);
  channel = null;
}
