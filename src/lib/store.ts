"use client";
// Local-first document operations. Everything writes to IndexedDB first and
// then asks the sync engine to push in the background. Nothing here waits on the network.

import { db, DEFAULT_CATEGORIES, DEFAULT_CATEGORY, nowIso, uuid, type Doc, type Status, type Version } from "./db";
import { countWords, deriveTitle, localDate } from "./text";
import { requestSync } from "./sync";

export async function createDoc(userId: string, content = "", category = DEFAULT_CATEGORY): Promise<Doc> {
  const now = nowIso();
  const doc: Doc = {
    id: uuid(),
    user_id: userId,
    title: deriveTitle(content),
    title_is_manual: false,
    content,
    tags: [],
    category: category || DEFAULT_CATEGORY,
    status: "draft",
    pinned: false,
    is_locked: false,
    encrypted_content: null,
    word_count: countWords(content),
    created_at: now,
    updated_at: now,
    deleted_at: null,
    dirty: 1,
    base_server_updated_at: null,
  };
  await db().documents.put(doc);
  await setLastOpened(userId, doc.id);
  requestSync();
  return doc;
}

/**
 * Save new text for a document.
 * For a locked document pass `encrypted` (the ciphertext of `plain`); only the ciphertext is stored.
 */
export async function saveText(id: string, plain: string, encrypted?: string): Promise<void> {
  const d = db();
  await d.transaction("rw", d.documents, d.stats, async () => {
    const doc = await d.documents.get(id);
    if (!doc) return;
    const words = countWords(plain);
    const delta = words - doc.word_count;
    const patch: Partial<Doc> = {
      word_count: words,
      updated_at: nowIso(),
      dirty: 1,
    };
    if (doc.is_locked) {
      if (!encrypted) throw new Error("Locked documents must be saved encrypted");
      patch.content = "";
      patch.encrypted_content = encrypted;
    } else {
      patch.content = plain;
      if (!doc.title_is_manual) patch.title = deriveTitle(plain);
    }
    await d.documents.update(id, patch);
    if (delta !== 0) await addWords(doc.user_id, delta);
  });
  requestSync();
}

async function addWords(userId: string, delta: number) {
  const date = localDate();
  const key = `${userId}:${date}`;
  const s = await db().stats.get(key);
  if (s) await db().stats.update(key, { words: Math.max(0, s.words + delta), pending: s.pending + delta });
  else await db().stats.put({ key, user_id: userId, date, words: Math.max(0, delta), pending: delta });
}

export async function updateDoc(id: string, patch: Partial<Pick<Doc, "title" | "title_is_manual" | "tags" | "category" | "status" | "pinned">>) {
  const doc = await db().documents.get(id);
  if (!doc) return;
  const next: Partial<Doc> = { ...patch, dirty: 1 };
  if (patch.title !== undefined && patch.title_is_manual === undefined) {
    const manual = patch.title.trim() !== "";
    next.title_is_manual = manual;
    if (!manual) next.title = doc.is_locked ? doc.title : deriveTitle(doc.content);
  }
  // Metadata changes count as edits for sync ordering.
  next.updated_at = nowIso();
  await db().documents.update(id, next);
  requestSync();
}

export async function setStatus(id: string, status: Status) {
  await updateDoc(id, { status });
}

export async function trashDoc(id: string) {
  await db().documents.update(id, { deleted_at: nowIso(), updated_at: nowIso(), dirty: 1 });
  requestSync();
}

export async function restoreDoc(id: string) {
  await db().documents.update(id, { deleted_at: null, updated_at: nowIso(), dirty: 1 });
  requestSync();
}

/** Permanently delete: removed locally now, and on the server by the sync engine. */
export async function purgeDoc(id: string) {
  const d = db();
  await d.transaction("rw", d.documents, d.versions, d.meta, async () => {
    await d.documents.delete(id);
    await d.versions.where("document_id").equals(id).delete();
    const raw = (await d.meta.get("purge_queue"))?.value;
    const q: string[] = raw ? JSON.parse(raw) : [];
    q.push(id);
    await d.meta.put({ key: "purge_queue", value: JSON.stringify(q) });
  });
  requestSync();
}

export async function snapshot(doc: Doc, reason: Version["reason"], contentOverride?: string): Promise<Version | null> {
  const content = contentOverride ?? (doc.is_locked ? doc.encrypted_content ?? "" : doc.content);
  if (!content.trim()) return null;
  // Skip if the newest version already holds exactly this text.
  const latest = (await db().versions.where("document_id").equals(doc.id).toArray()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (latest[0] && latest[0].content === content && reason !== "manual") return null;
  const v: Version = {
    id: uuid(),
    document_id: doc.id,
    user_id: doc.user_id,
    content,
    word_count: doc.word_count,
    reason,
    created_at: nowIso(),
    dirty: 1,
  };
  await db().versions.put(v);
  requestSync();
  return v;
}

export async function setLastOpened(userId: string, id: string) {
  await db().meta.put({ key: `last_opened:${userId}`, value: id });
}
export async function getLastOpened(userId: string): Promise<string | null> {
  return (await db().meta.get(`last_opened:${userId}`))?.value ?? null;
}

export function sortDocs(docs: Doc[], sort: "edited" | "created" | "title"): Doc[] {
  const by = [...docs];
  by.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sort === "title") return (a.title || "Untitled").localeCompare(b.title || "Untitled");
    if (sort === "created") return b.created_at.localeCompare(a.created_at);
    return b.updated_at.localeCompare(a.updated_at);
  });
  return by;
}

// ------------------------------------------------------------------
// Categories
// ------------------------------------------------------------------

export const cleanCategory = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 40);

async function saveCategories(userId: string, list: string[]) {
  await db().settings.update(userId, { categories: list, updated_at: nowIso(), dirty: 1 });
  requestSync(400);
}

async function currentCategories(userId: string): Promise<string[]> {
  const s = await db().settings.get(userId);
  return s?.categories?.length ? [...s.categories] : [...DEFAULT_CATEGORIES];
}

/** Adds a category. Returns its cleaned name, or null if empty. */
export async function addCategory(userId: string, name: string): Promise<string | null> {
  const n = cleanCategory(name);
  if (!n) return null;
  const list = await currentCategories(userId);
  const existing = list.find((c) => c.toLowerCase() === n.toLowerCase());
  if (existing) return existing;
  await saveCategories(userId, [...list, n]);
  return n;
}

/** Renames a category and moves every piece in it to the new name. */
export async function renameCategory(userId: string, from: string, to: string): Promise<string | null> {
  const n = cleanCategory(to);
  if (!n || n === from) return n || null;
  const list = await currentCategories(userId);
  const clash = list.find((c) => c !== from && c.toLowerCase() === n.toLowerCase());
  const target = clash ?? n;
  const next = clash ? list.filter((c) => c !== from) : list.map((c) => (c === from ? n : c));
  if (!next.includes(target)) next.push(target);
  await moveDocs(userId, from, target);
  await saveCategories(userId, next);
  return target;
}

/** Deletes a category. Its pieces move to `moveTo` (they are never deleted). */
export async function deleteCategory(userId: string, name: string, moveTo: string) {
  const list = (await currentCategories(userId)).filter((c) => c !== name);
  const target = moveTo && moveTo !== name ? moveTo : list[0] ?? DEFAULT_CATEGORY;
  if (!list.includes(target)) list.unshift(target);
  await moveDocs(userId, name, target);
  await saveCategories(userId, list);
}

async function moveDocs(userId: string, from: string, to: string) {
  const now = nowIso();
  await db()
    .documents.where("user_id")
    .equals(userId)
    .filter((d) => (d.category || DEFAULT_CATEGORY) === from)
    .modify({ category: to, updated_at: now, dirty: 1 });
  requestSync();
}
