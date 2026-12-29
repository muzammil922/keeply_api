import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, query } from "@/lib/db";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";

type ChatPayload = {
  id?: string;
  title?: string;
  billed?: boolean;
  updatedAt?: string;
  messages?: { id?: string; role?: string; text?: string; [key: string]: unknown }[];
};

export async function GET() {
  const identity = await getIdentity();
  if (!identity.user) return NextResponse.json({ error: "Login first." }, { status: 401 });
  await ensureSchema();
  const chats = await query<{ id: string; title: string; billed: boolean; updated_at: Date | string }>(
    "SELECT id, title, billed, updated_at FROM keeply_chats WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 40",
    [identity.user.id],
  );
  const messages = await query<{ chat_id: string; id: string; role: string; text: string; payload: Record<string, unknown> }>(
    "SELECT chat_id, id, role, text, payload FROM keeply_messages WHERE user_id = $1 ORDER BY created_at ASC",
    [identity.user.id],
  );
  const grouped = new Map<string, ChatPayload["messages"]>();
  for (const message of messages.rows) {
    const list = grouped.get(message.chat_id) ?? [];
    list.push({ ...(message.payload || {}), id: message.id, role: message.role, text: message.text });
    grouped.set(message.chat_id, list);
  }
  const response = NextResponse.json({
    chats: chats.rows.map((chat) => ({
      id: chat.id,
      title: chat.title,
      billed: chat.billed,
      updatedAt: new Date(chat.updated_at).toISOString(),
      messages: grouped.get(chat.id) ?? [],
    })),
  });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}

export async function PUT(request: NextRequest) {
  const identity = await getIdentity();
  if (!identity.user) return NextResponse.json({ error: "Login first." }, { status: 401 });
  const body = (await request.json()) as { chats?: ChatPayload[] };
  const chats = Array.isArray(body.chats) ? body.chats.slice(0, 40) : [];
  await ensureSchema();
  for (const chat of chats) {
    if (!chat.id) continue;
    await query(
      `INSERT INTO keeply_chats (user_id, id, title, billed, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, id)
       DO UPDATE SET title = $3, billed = $4, updated_at = $5`,
      [identity.user.id, chat.id, (chat.title || "Chat").slice(0, 80), Boolean(chat.billed), chat.updatedAt || new Date().toISOString()],
    );
    await query("DELETE FROM keeply_messages WHERE user_id = $1 AND chat_id = $2", [identity.user.id, chat.id]);
    const messages = (Array.isArray(chat.messages) ? chat.messages.slice(-80) : []).filter((message) => message.id && message.role);
    if (!messages.length) continue;
    const values: unknown[] = [];
    const rows = messages.map((message, index) => {
      const { id, role, text, ...payload } = message;
      const offset = index * 7;
      values.push(identity.user!.id, chat.id, id, role, String(text || "").slice(0, 4000), JSON.stringify(payload), index);
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}::jsonb, NOW() + ($${offset + 7} || ' milliseconds')::interval)`;
    });
    await query(
      `INSERT INTO keeply_messages (user_id, chat_id, id, role, text, payload, created_at) VALUES ${rows.join(", ")}`,
      values,
    );
  }
  const response = NextResponse.json({ ok: true });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
