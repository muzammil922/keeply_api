import { NextResponse } from "next/server";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie } from "@/lib/session";
import { getQuota } from "@/lib/store";

export async function GET() {
  const identity = await getIdentity();
  const quota = await getQuota(identity.subjectId);
  const response = NextResponse.json(quota);
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  return response;
}
