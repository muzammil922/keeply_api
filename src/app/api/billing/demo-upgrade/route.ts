import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "Plus subscription is coming soon." }, { status: 403 });
}
