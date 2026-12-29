import { NextRequest, NextResponse } from "next/server";
import { createAccount, publicAccount, validEmail } from "@/lib/accounts";
import { getIdentity } from "@/lib/identity";
import { checkRateLimit } from "@/lib/rate-limit";
import { applyDeviceCookie, applyUserCookie } from "@/lib/session";
import { getQuota } from "@/lib/store";
import { recordLogin } from "@/lib/visit";

export async function POST(request: NextRequest) {
  if (!checkRateLimit(request, "register", 10, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many sign up attempts. Please wait a few minutes." }, { status: 429 });
  }
  const body = (await request.json()) as { email?: string; password?: string; name?: string; deviceName?: string };
  const email = body.email?.trim() || "";
  const password = body.password || "";
  const name = body.name?.trim() || "";

  if (!validEmail(email)) {
    return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
  }

  try {
    const account = await createAccount({ email, password, name });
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
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not create the account." }, { status: 409 });
  }
}
