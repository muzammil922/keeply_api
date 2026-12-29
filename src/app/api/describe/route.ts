import { NextRequest, NextResponse } from "next/server";
import { describeFile } from "@/lib/ai";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { consumeQuota } from "@/lib/store";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const identity = await getIdentity();
  const body = (await request.json()) as {
    fileName?: string;
    mimeType?: string;
    extractedText?: string;
    frames?: string[];
    durationSec?: number;
  };

  if (!body.fileName || !body.mimeType) {
    return NextResponse.json({ error: "File name and type are required." }, { status: 400 });
  }

  const frames = (body.frames || []).filter((frame) => typeof frame === "string" && frame.startsWith("data:image/")).slice(0, 3);
  const payloadSize = JSON.stringify(body).length;
  if (payloadSize > 1_800_000) {
    return NextResponse.json({ error: "This file preview is too large to describe." }, { status: 413 });
  }

  const consumed = await consumeQuota(identity.subjectId, "describe");
  if (!consumed.ok) {
    const response = NextResponse.json(
      { error: "Daily describe limit reached.", quota: consumed.quota },
      { status: 429 },
    );
    if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
    return response;
  }

  const note = await describeFile({
    fileName: body.fileName.slice(0, 180),
    mimeType: body.mimeType.slice(0, 80),
    extractedText: body.extractedText?.slice(0, 8000),
    frames,
    durationSec: body.durationSec,
  });

  const response = NextResponse.json({ ...note, quota: consumed.quota });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
