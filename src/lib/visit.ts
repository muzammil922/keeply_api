import { randomUUID } from "crypto";
import type { NextRequest } from "next/server";
import { ensureSchema, query } from "./db";

export function clientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || request.headers.get("x-real-ip") || request.headers.get("x-keeply-client-ip") || "127.0.0.1").slice(0, 80);
}

export function deviceName(request: NextRequest, given?: string) {
  return (given?.trim() || request.headers.get("x-keeply-device-name") || request.headers.get("user-agent") || "Unknown device").slice(0, 120);
}

export async function recordLogin(request: NextRequest, userId: string, deviceId: string, givenName?: string) {
  await ensureSchema();
  const ip = clientIp(request);
  const name = deviceName(request, givenName);
  const agent = (request.headers.get("user-agent") || "").slice(0, 240);
  await query(
    `INSERT INTO keeply_logins (id, user_id, ip, device_name, device_id, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), userId, ip, name, deviceId, agent],
  );
  await query(
    `INSERT INTO keeply_devices (user_id, device_id, device_name, ip, last_seen)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id, device_id)
     DO UPDATE SET device_name = $3, ip = $4, last_seen = NOW()`,
    [userId, deviceId, name, ip],
  );
}
