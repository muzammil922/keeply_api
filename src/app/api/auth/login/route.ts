import { NextRequest, NextResponse } from "next/server";
import { findAccountByEmail, publicAccount, verifyPassword } from "@/lib/accounts";
import { getIdentity } from "@/lib/identity";
import { checkRateLimit } from "@/lib/rate-limit";
import { applyDeviceCookie, applyUserCookie } from "@/lib/session";
import { getQuota } from "@/lib/store";
import { recordLogin } from "@/lib/visit";

export async function POST(request: NextRequest) {
  if (!checkRateLimit(request, "login", 15, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many login attempts. Please wait a few minutes." }, { status: 429 });
  }
  const body = (await request.json()) as { email?: string; password?: string; deviceName?: string };
  const email = body.email?.trim() || "";
  const password = body.password || "";
  const account = await findAccountByEmail(email);

  if (!account || !verifyPassword(password, account.passwordHash)) {
    return NextResponse.json({ error: "Email or password is wrong." }, { status: 401 });
  }

  const identity = await getIdentity();
  await recordLogin(request, account.id, identity.device.id, body.deviceName);
  const response = NextResponse.json({
    ok: true,
    user: publicAccount(account),
    quota: await getQuota(account.id),
  });
  if (identity.device.isNew) applyDeviceCookie(response, identity.device.packed);
  applyUserCookie(response, account.id);
  return response;
}
