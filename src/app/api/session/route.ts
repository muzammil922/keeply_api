import { NextResponse } from "next/server";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { getQuota } from "@/lib/store";

export async function GET() {
  const identity = await getIdentity();
  const quota = await getQuota(identity.subjectId);
  const response = NextResponse.json({
    ok: true,
    quota,
    user: identity.user,
    googleClientId: process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "",
    billingMode: process.env.STRIPE_SECRET_KEY ? "stripe" : process.env.DEMO_BILLING === "true" ? "demo" : "off",
  });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
