import { NextResponse } from "next/server";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { consumeQuota } from "@/lib/store";

export async function POST() {
  const identity = await getIdentity();
  const consumed = await consumeQuota(identity.subjectId, "ask");
  if (!consumed.ok) {
    const reset = consumed.quota.plan === "plus" ? "this month" : "in 24 hours";
    const response = NextResponse.json(
      {
        error: `Chat limit reached. ${consumed.quota.askUsed}/${consumed.quota.askLimit} used. It resets ${reset}.`,
        quota: consumed.quota,
      },
      { status: 429 },
    );
    if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
    return response;
  }
  const response = NextResponse.json({ ok: true, quota: consumed.quota });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
