"use client";
import { db, getMeta, nowIso, setMeta, uuid } from "./db";
import { decryptText, encryptText, isEncrypted } from "./crypto";
import { getKey } from "./lock";
import { pullVersions, requestSync } from "./sync";
import { countWords } from "./text";

/** Encrypt a document (and its local history) with the PIN key. */
export async function lockDoc(id: string) {
  const key = getKey();
  if (!key) throw new Error("Unlock with your PIN first");
  const doc = await db().documents.get(id);
  if (!doc || doc.is_locked) return;
  await pullVersions(id);
  const encrypted = await encryptText(key, doc.content);
  const versions = await db().versions.where("document_id").equals(id).toArray();
  const reencrypted = await Promise.all(
    versions.map(async (v) =>
      isEncrypted(v.content) ? v : { ...v, id: uuid(), content: await encryptText(key, v.content), dirty: 1 as const },
    ),
  );
  const q: string[] = JSON.parse((await getMeta("purge_plain_versions")) ?? "[]");
  await db().transaction("rw", db().documents, db().versions, db().meta, async () => {
    await db().documents.update(id, {
      is_locked: true,
      content: "",
      encrypted_content: encrypted,
      updated_at: nowIso(),
      dirty: 1,
    });
    await db().versions.where("document_id").equals(id).delete();
    await db().versions.bulkPut(reencrypted);
    if (!q.includes(id)) q.push(id);
    await setMeta("purge_plain_versions", JSON.stringify(q));
  });
  requestSync();
}

/** Remove the lock: the document goes back to plain text everywhere. */
export async function unlockDocPermanently(id: string) {
  const key = getKey();
  if (!key) throw new Error("Unlock with your PIN first");
  const doc = await db().documents.get(id);
  if (!doc || !doc.is_locked) return;
  const plain = await decryptText(key, doc.encrypted_content ?? "");
  await db().documents.update(id, {
    is_locked: false,
    content: plain,
    encrypted_content: null,
    word_count: countWords(plain),
    updated_at: nowIso(),
    dirty: 1,
  });
  requestSync();
}

export async function decryptDoc(encrypted: string | null): Promise<string> {
  const key = getKey();
  if (!key) throw new Error("Locked");
  if (!encrypted) return "";
  return decryptText(key, encrypted);
}
