import { readFile } from "fs/promises";
import path from "path";
import { Pool, type QueryResultRow } from "pg";

const globalForDb = globalThis as unknown as { keeplyPool?: Pool; keeplySchema?: Promise<void> };

export function db() {
  if (!process.env.DATABASE_URL) return null;
  if (!globalForDb.keeplyPool) {
    globalForDb.keeplyPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 4,
    });
  }
  return globalForDb.keeplyPool;
}

export async function query<T extends QueryResultRow>(text: string, values: unknown[] = []) {
  const client = db();
  if (!client) throw new Error("Database is not configured.");
  return client.query<T>(text, values);
}

async function migrateAccounts() {
  const existing = await query<{ count: string }>("SELECT COUNT(*)::text AS count FROM keeply_accounts");
  if (Number(existing.rows[0]?.count || 0) > 0) return;
  try {
    const raw = await readFile(path.join(process.cwd(), "data", "accounts.json"), "utf8");
    const accounts = JSON.parse(raw) as {
      id: string;
      email: string;
      name: string;
      passwordHash?: string;
      googleSub?: string;
      createdAt?: string;
    }[];
    for (const account of accounts) {
      await query(
        `INSERT INTO keeply_accounts (id, email, name, password_hash, google_sub, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [account.id, account.email, account.name, account.passwordHash ?? null, account.googleSub ?? null, account.createdAt || new Date().toISOString()],
      );
    }
  } catch {
    /* first run can start with an empty account table */
  }
}

export async function ensureSchema() {
  if (!db()) return;
  if (!globalForDb.keeplySchema) {
    globalForDb.keeplySchema = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_accounts (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT,
          google_sub TEXT,
          plan TEXT NOT NULL DEFAULT 'free',
          plus_until TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_plans (
          id TEXT PRIMARY KEY,
          plan TEXT NOT NULL DEFAULT 'free',
          plus_until TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_logins (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          ip TEXT NOT NULL,
          device_name TEXT NOT NULL,
          device_id TEXT,
          user_agent TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_devices (
          user_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL,
          ip TEXT NOT NULL,
          last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, device_id)
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_usage (
          user_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          period TEXT NOT NULL,
          used INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, kind, period)
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_chats (
          user_id TEXT NOT NULL,
          id TEXT NOT NULL,
          title TEXT NOT NULL,
          billed BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, id)
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS keeply_messages (
          user_id TEXT NOT NULL,
          chat_id TEXT NOT NULL,
          id TEXT NOT NULL,
          role TEXT NOT NULL,
          text TEXT NOT NULL,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, chat_id, id)
        )
      `);
      await migrateAccounts();
    })().catch((error) => {
      globalForDb.keeplySchema = undefined;
      throw error;
    });
  }
  await globalForDb.keeplySchema;
}
