import { NextResponse } from "next/server";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { getQuota, setPlan } from "@/lib/store";

export async function POST() {
  if (process.env.STRIPE_SECRET_KEY || process.env.DEMO_BILLING !== "true") {
    return NextResponse.json({ error: "Demo billing is disabled." }, { status: 403 });
  }
  const identity = await getIdentity();
  await setPlan(identity.subjectId, "free");
  const response = NextResponse.json({ ok: true, quota: await getQuota(identity.subjectId) });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
