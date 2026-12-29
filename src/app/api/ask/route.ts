import { NextRequest, NextResponse } from "next/server";
import { askNotes } from "@/lib/ai";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { consumeQuota, getQuota } from "@/lib/store";

export const maxDuration = 20;

export async function POST(request: NextRequest) {
  const identity = await getIdentity();
  const body = (await request.json()) as {
    question?: string;
    fromChat?: boolean;
    history?: { role?: string; text?: string }[];
    notes?: { title: string; summary: string; createdAt: string; sourceName?: string; bullets?: string[]; extractedText?: string }[];
  };
  if (!body.question?.trim()) {
    return NextResponse.json({ error: "Ask a question about your notes." }, { status: 400 });
  }

  const consumed = body.fromChat ? { ok: true as const, quota: null } : await consumeQuota(identity.subjectId, "ask");
  if (!consumed.ok) {
    const response = NextResponse.json({ error: "Chat limit reached.", quota: consumed.quota }, { status: 429 });
    if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
    return response;
  }

  const result = await askNotes({
    question: body.question,
    notes: Array.isArray(body.notes) ? body.notes.slice(0, 40) : [],
    history: Array.isArray(body.history) ? body.history.slice(-8) : [],
  });
  const response = NextResponse.json({ ...result, quota: consumed.quota ?? (await getQuota(identity.subjectId)) });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
