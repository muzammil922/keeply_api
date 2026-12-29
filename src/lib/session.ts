import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";

const COOKIE = "keeply_did";
const USER_COOKIE = "keeply_user";

function secret() {
  const value = process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production" && (!value || value === "dev-keeply-session-secret" || value.length < 16)) {
    throw new Error("SESSION_SECRET must be set to a strong secret in production.");
  }
  return value || "dev-keeply-session-secret";
}

function sign(value: string) {
  return createHmac("sha256", secret()).update(value).digest("hex");
}

export function packDeviceId(id: string) {
  return `${id}.${sign(id)}`;
}

export function unpackDeviceId(raw: string | undefined) {
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  if (!id || mac.length !== 64) return null;
  const expected = sign(id);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return id;
}

export async function getOrCreateDeviceId() {
  const jar = await cookies();
  const existing = unpackDeviceId(jar.get(COOKIE)?.value);
  if (existing) return { id: existing, isNew: false, packed: packDeviceId(existing) };
  const id = randomUUID();
  return { id, isNew: true, packed: packDeviceId(id) };
}

export function applyDeviceCookie(response: Response, packed: string) {
  const secure = process.env.NODE_ENV === "production";
  response.headers.append(
    "Set-Cookie",
    `${COOKIE}=${packed}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
  );
}

export async function readUserId() {
  const jar = await cookies();
  return unpackDeviceId(jar.get(USER_COOKIE)?.value);
}

export function applyUserCookie(response: Response, userId: string) {
  const secure = process.env.NODE_ENV === "production";
  response.headers.append(
    "Set-Cookie",
    `${USER_COOKIE}=${packDeviceId(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
  );
}

export function clearUserCookie(response: Response) {
  const secure = process.env.NODE_ENV === "production";
  response.headers.append(
    "Set-Cookie",
    `${USER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
  );
}
