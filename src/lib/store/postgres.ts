import type { Pool, QueryResultRow } from "pg";
import { retryTransientStoreOperation } from "@/lib/store/retry";

type QueryablePool = Pick<Pool, "query">;

const TABLE = "linkme_kv_store";
const BUFFER_MARKER = "__linkme_buffer_base64";

export interface PostgresStore {
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown): Promise<void>;
  createIfAbsent(key: string, value: unknown): Promise<boolean>;
  delete(key: string): Promise<void>;
  listPrefix(prefix: string): Promise<string[]>;
  deletePrefix(prefix: string): Promise<void>;
}

export function encodeStoredBuffer(value: Buffer): Record<typeof BUFFER_MARKER, string> {
  return { [BUFFER_MARKER]: value.toString("base64") };
}

export function decodeStoredBuffer(value: unknown): Buffer | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !(BUFFER_MARKER in value) ||
    typeof (value as Record<string, unknown>)[BUFFER_MARKER] !== "string"
  ) return null;
  return Buffer.from((value as Record<string, string>)[BUFFER_MARKER], "base64");
}

export function createPostgresStore(pool: QueryablePool): PostgresStore {
  let initialization: Promise<void> | null = null;

  async function ensureInitialized(): Promise<void> {
    if (!initialization) {
      initialization = retryTransientStoreOperation(async () => {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS ${TABLE} (
            key TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
      }).catch((error: unknown) => {
        initialization = null;
        throw error;
      });
    }
    await initialization;
  }

  async function query<T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []) {
    await ensureInitialized();
    return retryTransientStoreOperation(() => pool.query<T>(sql, values));
  }

  return {
    async get(key) {
      const result = await query<{ value: unknown }>(
        `SELECT value FROM ${TABLE} WHERE key = $1`,
        [key]
      );
      return result.rows[0]?.value ?? null;
    },
    async set(key, value) {
      await query(
        `INSERT INTO ${TABLE} (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, JSON.stringify(value)]
      );
    },
    async createIfAbsent(key, value) {
      const result = await query(
        `INSERT INTO ${TABLE} (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO NOTHING RETURNING key`,
        [key, JSON.stringify(value)]
      );
      return Boolean(result.rowCount);
    },
    async delete(key) {
      await query(`DELETE FROM ${TABLE} WHERE key = $1`, [key]);
    },
    async listPrefix(prefix) {
      const result = await query<{ key: string }>(
        `SELECT key FROM ${TABLE} WHERE left(key, char_length($1)) = $1 ORDER BY key`,
        [prefix]
      );
      return result.rows.map(({ key }) => key);
    },
    async deletePrefix(prefix) {
      await query(`DELETE FROM ${TABLE} WHERE left(key, char_length($1)) = $1`, [prefix]);
    },
  };
}
