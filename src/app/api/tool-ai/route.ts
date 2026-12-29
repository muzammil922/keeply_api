import { NextResponse } from "next/server";

export const maxDuration = 20;

export async function POST() {
  return NextResponse.json({ error: "AI Plus tools are coming soon." }, { status: 403 });
}
