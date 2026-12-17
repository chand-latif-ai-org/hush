import Dexie, { type Table } from "dexie";

export type Status = "idea" | "draft" | "finished";

export interface Doc {
  id: string;
  user_id: string;
  title: string;
  title_is_manual: boolean;
  /** Plain Markdown. Empty for locked documents (their text lives only in encrypted_content). */
  content: string;
  tags: string[];
  status: Status;
  pinned: boolean;
  is_locked: boolean;
  encrypted_content: string | null;
  word_count: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  // --- local only ---
  /** 1 when this device has changes the server hasn't seen. */
  dirty: 0 | 1;
  /** server_updated_at of the server copy this local copy is based on (null = never synced). */
  base_server_updated_at: string | null;
}

export interface Version {
  id: string;
  document_id: string;
  user_id: string;
  content: string;
  word_count: number;
  reason: "auto" | "manual" | "session" | "restore" | "conflict";
  created_at: string;
  dirty: 0 | 1;
}

export interface DayStat {
  /** `${user_id}:${date}` */
  key: string;
  user_id: string;
  date: string;
  /** Last known total from the server plus local pending words. */
  words: number;
  /** Words written on this device not yet added on the server. */
  pending: number;
}

export interface Settings {
  user_id: string;
  theme: "system" | "light" | "dark" | "sepia";
  font: "serif" | "sans" | "mono";
  font_size: number;
  line_height: number;
  line_width: number;
  daily_word_goal: number;
  signature: string;
  pin_hash: string | null;
  pin_salt: string | null;
  updated_at: string;
  dirty: 0 | 1;
}

export interface Meta {
  key: string;
  value: string;
}

class HushDB extends Dexie {
  documents!: Table<Doc, string>;
  versions!: Table<Version, string>;
  stats!: Table<DayStat, string>;
  settings!: Table<Settings, string>;
  meta!: Table<Meta, string>;

  constructor(name = "hush") {
    super(name);
    this.version(1).stores({
      documents: "id, user_id, updated_at, created_at, dirty, deleted_at, [user_id+deleted_at]",
      versions: "id, document_id, user_id, created_at, dirty",
      stats: "key, user_id, date, pending",
      settings: "user_id, dirty",
      meta: "key",
    });
  }
}

let _db: HushDB | null = null;
export function db(): HushDB {
  if (!_db) _db = new HushDB();
  return _db;
}

/** Tests only: point the app at a separate database (simulates another device). */
export function __useDb(name: string) {
  _db = new HushDB(name);
  return _db;
}

export const DEFAULT_SETTINGS: Omit<Settings, "user_id" | "updated_at" | "dirty"> = {
  theme: "system",
  font: "serif",
  font_size: 19,
  line_height: 1.7,
  line_width: 68,
  daily_word_goal: 500,
  signature: "",
  pin_hash: null,
  pin_salt: null,
};

export async function getMeta(key: string): Promise<string | null> {
  return (await db().meta.get(key))?.value ?? null;
}
export async function setMeta(key: string, value: string) {
  await db().meta.put({ key, value });
}

export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();
