import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import {
  createPostgresStore,
  decodeStoredBuffer,
  encodeStoredBuffer,
} from "@/lib/store/postgres";

test("Postgres store initializes its JSONB table and supports CRUD and prefix scans", async () => {
  const rows = new Map<string, unknown>();
  const statements: string[] = [];
  const pool = {
    async query<Row>(sql: string, values: unknown[] = []) {
      statements.push(sql);
      if (sql.includes("CREATE TABLE IF NOT EXISTS")) {
        return { rows: [] as Row[], rowCount: null };
      }
      if (sql.startsWith("INSERT") && sql.includes("DO NOTHING")) {
        const key = String(values[0]);
        if (rows.has(key)) return { rows: [] as Row[], rowCount: 0 };
        rows.set(key, JSON.parse(String(values[1])));
        return { rows: [{ key } as Row], rowCount: 1 };
      }
      if (sql.startsWith("INSERT")) {
        rows.set(String(values[0]), JSON.parse(String(values[1])));
        return { rows: [] as Row[], rowCount: 1 };
      }
      if (sql.startsWith("SELECT value")) {
        const value = rows.get(String(values[0]));
        return { rows: value === undefined ? [] : [{ value } as Row], rowCount: value === undefined ? 0 : 1 };
      }
      if (sql.startsWith("SELECT key")) {
        const prefix = String(values[0]);
        const keys = [...rows.keys()].filter((key) => key.startsWith(prefix)).sort();
        return {
          rows: keys.map((key) => ({ key }) as Row),
          rowCount: keys.length,
        };
      }
      if (sql.startsWith("DELETE") && sql.includes("left(key")) {
        const prefix = String(values[0]);
        for (const key of rows.keys()) if (key.startsWith(prefix)) rows.delete(key);
        return { rows: [] as Row[], rowCount: null };
      }
      if (sql.startsWith("DELETE")) {
        rows.delete(String(values[0]));
        return { rows: [] as Row[], rowCount: null };
      }
      throw new Error("Unexpected test query");
    },
  } as unknown as Pick<Pool, "query">;

  const store = createPostgresStore(pool);
  assert.equal(await store.createIfAbsent("users/a/profile.json", { name: "test" }), true);
  assert.deepEqual(await store.get("users/a/profile.json"), { name: "test" });
  await store.set("users/a/history.json", [{ id: "one" }]);
  assert.deepEqual(await store.listPrefix("users/a/"), [
    "users/a/history.json",
    "users/a/profile.json",
  ]);
  assert.equal(await store.createIfAbsent("users/a/profile.json", { name: "test" }), false);
  assert.equal(await store.createIfAbsent("users/a/profile.json", { name: "other" }), false);
  await store.delete("users/a/profile.json");
  assert.equal(await store.get("users/a/profile.json"), null);
  await store.deletePrefix("users/a/");
  assert.deepEqual(await store.listPrefix("users/a/"), []);
  assert.equal(statements.filter((statement) => statement.includes("CREATE TABLE IF NOT EXISTS")).length, 1);
  assert.match(statements[0], /value JSONB NOT NULL/);
});

test("Postgres binary values round-trip through the JSONB-safe encoding", () => {
  const original = Buffer.from([0, 1, 2, 255]);
  const encoded = encodeStoredBuffer(original);
  assert.deepEqual(decodeStoredBuffer(encoded), original);
  assert.equal(decodeStoredBuffer({ unrelated: "value" }), null);
});
