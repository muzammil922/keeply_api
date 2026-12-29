import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "crypto";
import { ensureSchema, query } from "./db";

export type Account = {
  id: string;
  email: string;
  name: string;
  passwordHash?: string;
  googleSub?: string;
  createdAt: string;
};

type AccountRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  google_sub: string | null;
  created_at: Date | string;
};

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function fromRow(row: AccountRow): Account {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.password_hash ?? undefined,
    googleSub: row.google_sub ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | undefined) {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

export async function findAccountById(id: string) {
  await ensureSchema();
  const result = await query<AccountRow>("SELECT id, email, name, password_hash, google_sub, created_at FROM keeply_accounts WHERE id = $1 LIMIT 1", [id]);
  return result.rows[0] ? fromRow(result.rows[0]) : null;
}

export async function findAccountByEmail(email: string) {
  await ensureSchema();
  const result = await query<AccountRow>(
    "SELECT id, email, name, password_hash, google_sub, created_at FROM keeply_accounts WHERE email = $1 LIMIT 1",
    [normalizeEmail(email)],
  );
  return result.rows[0] ? fromRow(result.rows[0]) : null;
}

export async function createAccount(input: { email: string; name: string; password?: string; googleSub?: string }) {
  await ensureSchema();
  const email = normalizeEmail(input.email);
  const existing = await findAccountByEmail(email);
  if (existing) throw new Error("That email already has an account.");
  const account: Account = {
    id: randomUUID(),
    email,
    name: input.name.trim() || email.split("@")[0],
    passwordHash: input.password ? hashPassword(input.password) : undefined,
    googleSub: input.googleSub,
    createdAt: new Date().toISOString(),
  };
  await query(
    `INSERT INTO keeply_accounts (id, email, name, password_hash, google_sub, plan, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'free', $6, NOW())`,
    [account.id, account.email, account.name, account.passwordHash ?? null, account.googleSub ?? null, account.createdAt],
  );
  await query(
    `INSERT INTO keeply_plans (id, plan, updated_at) VALUES ($1, 'free', NOW())
     ON CONFLICT (id) DO NOTHING`,
    [account.id],
  );
  return account;
}

export async function linkGoogle(account: Account, googleSub: string, name?: string) {
  await ensureSchema();
  const nextName = account.name || name || account.name;
  await query("UPDATE keeply_accounts SET google_sub = $2, name = $3, updated_at = NOW() WHERE id = $1", [account.id, googleSub, nextName]);
  return { ...account, googleSub, name: nextName };
}

export function publicAccount(account: Account) {
  return { id: account.id, email: account.email, name: account.name };
}

export function validEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}
