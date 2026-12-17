// A tiny in-memory stand-in for the parts of supabase-js the sync engine uses.
// It behaves like the real schema: server_updated_at is set by the "server" on every write.

type Row = Record<string, any>;

export class FakeServer {
  tables: Record<string, Map<string, Row>> = {
    documents: new Map(),
    document_versions: new Map(),
    writing_stats: new Map(),
    user_settings: new Map(),
  };
  private tick = Date.parse("2030-01-01T00:00:00Z");
  calls = 0;
  down = false;

  nextTs() {
    this.tick += 1000;
    return new Date(this.tick).toISOString();
  }

  key(table: string, row: Row) {
    if (table === "writing_stats") return `${row.user_id}:${row.date}`;
    if (table === "user_settings") return row.user_id;
    return row.id;
  }

  client(userId: string) {
    const server = this;
    return {
      from: (table: string) => new Query(server, table, userId),
      rpc: async (fn: string, args: Row) => {
        if (server.down) return { data: null, error: { message: "network down" } };
        if (fn !== "add_words") return { data: null, error: { message: "unknown rpc" } };
        const k = `${userId}:${args.p_date}`;
        const cur = server.tables.writing_stats.get(k);
        const words = Math.max(0, (cur?.words_written ?? 0) + args.p_delta);
        server.tables.writing_stats.set(k, { user_id: userId, date: args.p_date, words_written: words });
        return { data: words, error: null };
      },
      removeChannel: async () => {},
    };
  }
}

class Query implements PromiseLike<{ data: any; error: any }> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: Row | Row[] | null = null;
  private filters: ((r: Row) => boolean)[] = [];
  private orderCol: string | null = null;
  private asc = true;
  private lim = Infinity;
  private single = false;
  private ignoreDup = false;

  constructor(
    private server: FakeServer,
    private table: string,
    private userId: string,
  ) {}

  select(_fields?: string) {
    return this;
  }
  insert(row: Row) {
    this.op = "insert";
    this.payload = row;
    return this;
  }
  update(row: Row) {
    this.op = "update";
    this.payload = row;
    return this;
  }
  upsert(rows: Row | Row[], opts?: { ignoreDuplicates?: boolean }) {
    this.op = "upsert";
    this.payload = rows;
    this.ignoreDup = !!opts?.ignoreDuplicates;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(c: string, v: any) {
    this.filters.push((r) => r[c] === v);
    return this;
  }
  gt(c: string, v: any) {
    this.filters.push((r) => r[c] > v);
    return this;
  }
  gte(c: string, v: any) {
    this.filters.push((r) => r[c] >= v);
    return this;
  }
  in(c: string, vs: any[]) {
    this.filters.push((r) => vs.includes(r[c]));
    return this;
  }
  not(c: string, op: string, v: string) {
    if (op !== "like") throw new Error("fake: only not like");
    const prefix = v.replace(/%$/, "");
    this.filters.push((r) => !String(r[c] ?? "").startsWith(prefix));
    return this;
  }
  order(c: string, o?: { ascending?: boolean }) {
    this.orderCol = c;
    this.asc = o?.ascending !== false;
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }

  private rows() {
    // RLS: only the signed-in user's rows.
    return [...this.server.tables[this.table].values()].filter((r) => r.user_id === this.userId && this.filters.every((f) => f(r)));
  }

  private stamp(r: Row): Row {
    return this.table === "documents" ? { ...r, server_updated_at: this.server.nextTs() } : { ...r };
  }

  run(): { data: any; error: any } {
    const s = this.server;
    s.calls++;
    if (s.down) return { data: null, error: { message: "network down" } };
    const t = s.tables[this.table];
    let out: Row[] = [];
    if (this.op === "select") {
      out = this.rows().map((r) => ({ ...r }));
      if (this.orderCol) {
        const c = this.orderCol;
        out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (this.asc ? 1 : -1));
      }
      out = out.slice(0, this.lim);
    } else if (this.op === "insert") {
      const row = { user_id: this.userId, ...(this.payload as Row) };
      const k = s.key(this.table, row);
      if (t.has(k)) return { data: null, error: { code: "23505", message: "duplicate" } };
      const stored = this.stamp(row);
      t.set(k, stored);
      out = [{ ...stored }];
    } else if (this.op === "update") {
      for (const r of this.rows()) {
        const stored = this.stamp({ ...r, ...(this.payload as Row) });
        t.set(s.key(this.table, stored), stored);
        out.push({ ...stored });
      }
    } else if (this.op === "upsert") {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload!];
      for (const p of list) {
        const row = { user_id: this.userId, ...p };
        const k = s.key(this.table, row);
        if (t.has(k) && this.ignoreDup) continue;
        const stored = this.stamp({ ...(t.get(k) ?? {}), ...row });
        t.set(k, stored);
        out.push({ ...stored });
      }
    } else if (this.op === "delete") {
      for (const r of this.rows()) {
        t.delete(s.key(this.table, r));
        if (this.table === "documents") {
          // on delete cascade
          for (const [vk, v] of s.tables.document_versions) if (v.document_id === r.id) s.tables.document_versions.delete(vk);
        }
        out.push(r);
      }
    }
    const data = this.single ? (out[0] ?? null) : out;
    return { data, error: null };
  }

  then<A, B>(onF?: ((v: { data: any; error: any }) => A | PromiseLike<A>) | null, onR?: ((e: any) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.run()).then(onF, onR);
  }
}
