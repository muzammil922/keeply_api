import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Context = { params: Promise<{ path: string[] }> };

function baseUrl() {
  return (process.env.GRABBER_ORIGIN || "").replace(/\/+$/, "");
}

function clientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = request.headers.get("x-real-ip")?.trim();
  const raw = (forwarded || real || "127.0.0.1").toLowerCase();
  const mapped = raw.startsWith("::ffff:") ? raw.slice(7) : raw;
  return mapped === "::1" || mapped === "localhost" ? "127.0.0.1" : mapped;
}

function isLoopback(ip: string) {
  return ip === "127.0.0.1" || ip === "::1" || ip === "localhost";
}

function deviceId(request: NextRequest) {
  const cookie = request.cookies.get("keeply_device")?.value?.trim();
  if (cookie && cookie.length <= 80) return { id: cookie, created: false };
  const header = request.headers.get("x-keeply-device")?.trim();
  if (header && header.length <= 80) return { id: header, created: false };
  return { id: crypto.randomUUID(), created: true };
}

async function proxy(request: NextRequest, context: Context) {
  const base = baseUrl();
  if (!base) {
    return NextResponse.json(
      { error: "The grabber service is not configured. Set GRABBER_ORIGIN on the API project." },
      { status: 503 },
    );
  }

  const { path } = await context.params;
  const search = new URL(request.url).search;
  const target =
    path[0] === "health" ? `${base}/health` : `${base}/api/${path.map(encodeURIComponent).join("/")}${search}`;

  const headers = new Headers();
  const type = request.headers.get("content-type");
  if (type) headers.set("content-type", type);
  const accept = request.headers.get("accept");
  if (accept) headers.set("accept", accept);
  const token = process.env.GRABBER_TOKEN;
  if (token) headers.set("authorization", `Bearer ${token}`);

  const seenIp = clientIp(request);
  const forwardedRaw = request.headers.get("x-keeply-client-ip")?.trim().toLowerCase() || "";
  const forwardedMapped = forwardedRaw.startsWith("::ffff:") ? forwardedRaw.slice(7) : forwardedRaw;
  const forwardedIp =
    forwardedMapped === "::1" || forwardedMapped === "localhost" ? "127.0.0.1" : forwardedMapped;
  const ip = isLoopback(seenIp) && forwardedIp ? forwardedIp : seenIp;
  const device = deviceId(request);
  headers.set("x-keeply-client-ip", ip);
  headers.set("x-keeply-device", device.id);

  const sendBody = request.method !== "GET" && request.method !== "HEAD";

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: sendBody ? request.body : undefined,
      duplex: "half",
      cache: "no-store",
      redirect: "manual",
    } as RequestInit & { duplex: "half" });

    const out = new Headers();
    for (const key of ["content-type", "content-length", "content-disposition", "x-grabber-origin"]) {
      const value = upstream.headers.get(key);
      if (value) out.set(key, value);
    }
    const response = new NextResponse(upstream.body, { status: upstream.status, headers: out });
    if (device.created) {
      response.cookies.set("keeply_device", device.id, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
      });
    }
    return response;
  } catch {
    return NextResponse.json(
      { error: "Cannot reach the grabber service. Is it running on GRABBER_ORIGIN?" },
      { status: 502 },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
export const DELETE = proxy;
