import { NextRequest, NextResponse } from "next/server";
import { createAccount, findAccountByEmail, linkGoogle, publicAccount } from "@/lib/accounts";
import { getIdentity } from "@/lib/identity";
import { applyDeviceCookie, applyUserCookie } from "@/lib/session";
import { getQuota } from "@/lib/store";
import { recordLogin } from "@/lib/visit";

type GoogleToken = {
  aud?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  sub?: string;
};

export async function POST(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json({ error: "Google login is not set up yet." }, { status: 503 });
  }

  const body = (await request.json()) as { credential?: string; deviceName?: string };
  if (!body.credential) {
    return NextResponse.json({ error: "Google sign-in did not return a credential." }, { status: 400 });
  }

  const check = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential)}`);
  if (!check.ok) {
    return NextResponse.json({ error: "Google could not confirm this sign-in." }, { status: 401 });
  }
  const token = (await check.json()) as GoogleToken;
  const verified = token.email_verified === true || token.email_verified === "true";
  if (token.aud !== clientId || !token.email || !token.sub || !verified) {
    return NextResponse.json({ error: "Google could not confirm this sign-in." }, { status: 401 });
  }

  let account = await findAccountByEmail(token.email);
  if (account) {
    if (account.googleSub && account.googleSub !== token.sub) {
      return NextResponse.json({ error: "This email is already linked to another Google account." }, { status: 409 });
    }
    if (!account.googleSub) account = await linkGoogle(account, token.sub, token.name);
  } else {
    account = await createAccount({ email: token.email, name: token.name || token.email, googleSub: token.sub });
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
