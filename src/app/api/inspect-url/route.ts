import { NextRequest, NextResponse } from "next/server";
import { assertSafeFileUrl } from "@/lib/safe-url";

export async function POST(request: NextRequest) {
  const body = (await request.json()) as { url?: string };
  if (!body.url) return NextResponse.json({ error: "Paste a link." }, { status: 400 });
  try {
    const url = await assertSafeFileUrl(body.url);
    return NextResponse.json({ ok: true, url: url.toString() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Link not allowed." }, { status: 400 });
  }
}
