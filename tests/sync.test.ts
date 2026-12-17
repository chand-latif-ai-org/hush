import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeServer } from "./fakeSupabase";
import { __useDb, db } from "../src/lib/db";
import { __setClient } from "../src/lib/supabase";
import { __testManual, __testSetOffline, __testSetUser, getSyncState, syncNow } from "../src/lib/sync";
import { createDoc, purgeDoc, saveText, trashDoc } from "../src/lib/store";
import { derivePinKey, encryptText, decryptText, newSalt } from "../src/lib/crypto";

const UID = "00000000-0000-4000-8000-000000000001";
const server = new FakeServer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function device(name: string) {
  __useDb(name);
  __setClient(server.client(UID));
  __testSetUser(UID);
}

__testManual(true);

test("offline edits stay local, then sync when back online", async () => {
  device("A");
  __testSetOffline(true);
  const doc = await createDoc(UID, "");
  await saveText(doc.id, "Hello... (world)\n\n\nCapital Phrase / slash");
  await syncNow();
  assert.equal(getSyncState(), "offline");
  assert.equal(server.tables.documents.size, 0, "nothing reaches the server while offline");
  assert.equal((await db().documents.get(doc.id))!.dirty, 1);

  __testSetOffline(false);
  await syncNow();
  assert.equal(getSyncState(), "synced");
  const remote = server.tables.documents.get(doc.id)!;
  assert.equal(remote.content, "Hello... (world)\n\n\nCapital Phrase / slash", "text is stored byte for byte");
  assert.equal(remote.title, "Hello... (world)");
  assert.equal((await db().documents.get(doc.id))!.dirty, 0);
});

test("second device pulls the document", async () => {
  device("B");
  await syncNow();
  const docs = await db().documents.toArray();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].content, "Hello... (world)\n\n\nCapital Phrase / slash");
  assert.equal(docs[0].dirty, 0);
});

test("normal edit on one device reaches the other", async () => {
  device("A");
  const [doc] = await db().documents.toArray();
  await saveText(doc.id, "Edited on A");
  await syncNow();
  device("B");
  await syncNow();
  assert.equal((await db().documents.get(doc.id))!.content, "Edited on A");
});

test("conflict: both devices edit offline; newer wins, older is kept as a version", async () => {
  device("A");
  const [doc] = await db().documents.toArray();
  __testSetOffline(true);
  await saveText(doc.id, "Older text from A");
  await sleep(15);
  device("B");
  await saveText(doc.id, "Newer text from B");
  __testSetOffline(false);

  // A comes online first and pushes its (older) edit.
  device("A");
  await syncNow();
  assert.equal(server.tables.documents.get(doc.id)!.content, "Older text from A");

  // B comes online: its copy is newer, so it wins; A's text is saved as a version.
  device("B");
  await syncNow();
  assert.equal(server.tables.documents.get(doc.id)!.content, "Newer text from B");
  const versions = [...server.tables.document_versions.values()].filter((v) => v.document_id === doc.id);
  assert.ok(
    versions.some((v) => v.content === "Older text from A" && v.reason === "conflict"),
    "the losing text is never lost",
  );

  // A pulls and converges.
  device("A");
  await syncNow();
  assert.equal((await db().documents.get(doc.id))!.content, "Newer text from B");
  assert.equal((await db().documents.get(doc.id))!.dirty, 0);
});

test("conflict the other way: a newer offline edit beats an older pushed one", async () => {
  device("A");
  const [doc] = await db().documents.toArray();
  __testSetOffline(true);
  await saveText(doc.id, "B goes first but is older");
  device("B");
  await saveText(doc.id, "B goes first but is older");
  await saveText(doc.id, "Pushed by B (older)");
  await sleep(15);
  device("A");
  await saveText(doc.id, "Written on A later (newer)");
  __testSetOffline(false);

  device("B");
  await syncNow();
  device("A");
  await syncNow(); // A's push finds the server changed: A is newer, keeps its text, saves B's as a version
  assert.equal(server.tables.documents.get(doc.id)!.content, "Written on A later (newer)");
  assert.ok([...server.tables.document_versions.values()].some((v) => v.content === "Pushed by B (older)"));
  device("B");
  await syncNow();
  assert.equal((await db().documents.get(doc.id))!.content, "Written on A later (newer)");
});

test("network failure mid-sync keeps changes and retries cleanly", async () => {
  device("A");
  const [doc] = await db().documents.toArray();
  await saveText(doc.id, "Saved while the server is down");
  server.down = true;
  await syncNow();
  assert.notEqual(getSyncState(), "synced");
  assert.equal((await db().documents.get(doc.id))!.dirty, 1);
  server.down = false;
  await syncNow();
  assert.equal(getSyncState(), "synced");
  assert.equal(server.tables.documents.get(doc.id)!.content, "Saved while the server is down");
});

test("word counts from two devices add up for the day", async () => {
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const before = server.tables.writing_stats.get(`${UID}:${date}`)?.words_written ?? 0;
  device("A");
  const a = await createDoc(UID);
  await saveText(a.id, "one two three");
  device("B");
  const b = await createDoc(UID);
  await saveText(b.id, "four five");
  device("A");
  await syncNow();
  device("B");
  await syncNow();
  assert.equal(server.tables.writing_stats.get(`${UID}:${date}`)!.words_written, before + 5);
  const local = await db().stats.get(`${UID}:${date}`);
  assert.equal(local!.words, before + 5);
  assert.equal(local!.pending, 0);
});

test("trash and permanent delete reach the server", async () => {
  device("A");
  const d = await createDoc(UID);
  await saveText(d.id, "temporary");
  await syncNow();
  await trashDoc(d.id);
  await syncNow();
  assert.ok(server.tables.documents.get(d.id)!.deleted_at);
  device("B");
  await syncNow();
  assert.ok((await db().documents.get(d.id))!.deleted_at, "B sees it in the trash");
  device("A");
  await purgeDoc(d.id);
  await syncNow();
  assert.equal(server.tables.documents.has(d.id), false);
  device("B");
  await syncNow();
  assert.equal(await db().documents.get(d.id), undefined, "B drops it too");
  assert.equal(server.tables.documents.has(d.id), false, "and never brings it back");
});

test("locked documents: the server only ever sees ciphertext", async () => {
  device("A");
  const salt = newSalt();
  const { key, verifier } = await derivePinKey("4321", salt);
  const wrong = await derivePinKey("1234", salt);
  assert.notEqual(verifier, wrong.verifier);
  const d = await createDoc(UID);
  await db().documents.update(d.id, { is_locked: true });
  const secret = "My secret diary entry";
  await saveText(d.id, secret, await encryptText(key, secret));
  await syncNow();
  const remote = server.tables.documents.get(d.id)!;
  assert.equal(remote.content, "");
  assert.ok(remote.encrypted_content.startsWith("enc1:"));
  assert.ok(!JSON.stringify(remote).includes("secret diary"));
  assert.equal(await decryptText(key, remote.encrypted_content), secret);
  await assert.rejects(decryptText(wrong.key, remote.encrypted_content));
});

test("a large document (48,000 words) saves and syncs", async () => {
  device("A");
  const big = Array.from({ length: 6000 }, (_, i) => `Paragraph ${i} has some words in it here.`).join("\n\n");
  const d = await createDoc(UID);
  const t0 = performance.now();
  await saveText(d.id, big);
  const ms = performance.now() - t0;
  await syncNow();
  assert.equal(server.tables.documents.get(d.id)!.word_count, 48000);
  assert.ok(ms < 1000, `local save took ${ms.toFixed(0)} ms`);
});
