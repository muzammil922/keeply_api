import { NextRequest, NextResponse } from "next/server";
import { assertSafeFileUrl } from "@/lib/safe-url";
import { packDeviceId, unpackDeviceId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Context = { params: Promise<{ path: string[] }> };
type DirectJob = {
  id: string;
  url: string;
  quality: string;
  target: string;
  status: "done" | "error" | "cancelled";
  progress: number;
  downloaded_bytes: number | null;
  total_bytes: number | null;
  speed: number | null;
  eta: number | null;
  title: string | null;
  thumbnail: string | null;
  files: { target: string; label: string; name: string; size: number; location: string; url: string }[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

const directJobs = new Map<string, DirectJob[]>();

async function safeFetch(rawUrl: string, method: "HEAD" | "GET") {
  let url = await assertSafeFileUrl(rawUrl);
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await fetch(url, {
      method,
      redirect: "manual",
      headers: { "User-Agent": "KeeplyFileFetch/1.0" },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) break;
      url = await assertSafeFileUrl(new URL(location, url).toString());
      continue;
    }
    return { res, finalUrl: url };
  }
  throw new Error("Too many redirects.");
}

function fileInfoFromUrl(url: URL, contentType: string) {
  const name = decodeURIComponent(url.pathname.split("/").pop() || "download");
  const lower = name.toLowerCase();
  const isImage = contentType.startsWith("image/") || /\.(jpg|jpeg|png|webp|gif)$/.test(lower);
  const isAudio = contentType.startsWith("audio/") || /\.(mp3|wav|m4a)$/.test(lower);
  return { name, isImage, isAudio };
}

async function handleDirectGrab(request: NextRequest, path: string[], devId: string) {
  const route = path.join("/");

  if (request.method === "GET" && route === "health") {
    return NextResponse.json({ ok: true, ffmpeg: true, storage: ["local"], mode: "direct" });
  }

  if (request.method === "GET" && route === "targets") {
    return NextResponse.json({
      default: "local",
      targets: [{ id: "local", label: "This device", detail: "Direct download" }],
    });
  }

  if (request.method === "GET" && route === "jobs") {
    return NextResponse.json({ jobs: directJobs.get(devId) || [] });
  }

  if (request.method === "POST" && route === "probe") {
    try {
      const body = (await request.json()) as { url?: string };
      const rawUrl = String(body.url || "").trim();
      if (!rawUrl) return NextResponse.json({ error: "Paste a link." }, { status: 400 });
      const { res, finalUrl } = await safeFetch(rawUrl, "HEAD");
      const type = res.headers.get("content-type") || "";
      const { name, isImage, isAudio } = fileInfoFromUrl(finalUrl, type);
      return NextResponse.json({
        title: name,
        duration: null,
        thumbnail: isImage ? finalUrl.toString() : null,
        uploader: finalUrl.hostname,
        extractor: "direct",
        webpageUrl: finalUrl.toString(),
        isLive: false,
        kind: isImage ? "image" : isAudio ? "audio" : "video",
      });
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Could not read that link." }, { status: 400 });
    }
  }

  if (request.method === "POST" && route === "jobs") {
    try {
      const body = (await request.json()) as { url?: string; quality?: string; title?: string; thumbnail?: string };
      const rawUrl = String(body.url || "").trim();
      if (!rawUrl) return NextResponse.json({ error: "Paste a link." }, { status: 400 });
      const { res, finalUrl } = await safeFetch(rawUrl, "HEAD");
      if (!res.ok && res.status !== 405) {
        return NextResponse.json({ error: "Could not read that file link." }, { status: 400 });
      }
      const type = res.headers.get("content-type") || "application/octet-stream";
      const size = Number(res.headers.get("content-length") || 0) || 0;
      const { name, isImage } = fileInfoFromUrl(finalUrl, type);
      const token = packDeviceId(Buffer.from(finalUrl.toString(), "utf8").toString("base64url"));
      const now = new Date().toISOString();
      const job: DirectJob = {
        id: crypto.randomUUID(),
        url: rawUrl,
        quality: body.quality || "best",
        target: "local",
        status: "done",
        progress: 100,
        downloaded_bytes: size || null,
        total_bytes: size || null,
        speed: null,
        eta: 0,
        title: body.title || name,
        thumbnail: body.thumbnail || (isImage ? finalUrl.toString() : null),
        files: [
          {
            target: "local",
            label: "Direct file",
            name,
            size,
            location: "direct",
            url: `/api/files/${encodeURIComponent(token)}/${encodeURIComponent(name)}`,
          },
        ],
        error: null,
        createdAt: now,
        updatedAt: now,
      };
      const list = [job, ...(directJobs.get(devId) || [])].slice(0, 20);
      directJobs.set(devId, list);
      return NextResponse.json(job);
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Grab failed." }, { status: 400 });
    }
  }

  if (request.method === "GET" && path[0] === "files" && path[1]) {
    try {
      const payload = unpackDeviceId(decodeURIComponent(path[1]));
      if (!payload) return NextResponse.json({ error: "Invalid download link." }, { status: 403 });
      const targetUrl = Buffer.from(payload, "base64url").toString("utf8");
      const { res, finalUrl } = await safeFetch(targetUrl, "GET");
      if (!res.ok || !res.body) {
        return NextResponse.json({ error: "Could not download that file." }, { status: 400 });
      }
      const type = res.headers.get("content-type") || "application/octet-stream";
      const fileName = decodeURIComponent(path[2] || finalUrl.pathname.split("/").pop() || "download").replace(/["\r\n]/g, "");
      const headers = new Headers({
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      });
      const len = res.headers.get("content-length");
      if (len) headers.set("Content-Length", len);
      return new NextResponse(res.body, { status: 200, headers });
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Download failed." }, { status: 400 });
    }
  }

  if (path[0] === "jobs" && path[1]) {
    const list = directJobs.get(devId) || [];
    if (request.method === "DELETE") {
      directJobs.set(devId, list.filter((item) => item.id !== path[1]));
      return NextResponse.json({ ok: true });
    }
    if (request.method === "POST" && path[2] === "cancel") {
      directJobs.set(devId, list.map((item) => (item.id === path[1] ? { ...item, status: "cancelled" } : item)));
      return NextResponse.json({ ok: true });
    }
  }

  return NextResponse.json({ error: "Not found." }, { status: 404 });
}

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
  const { path } = await context.params;
  const device = deviceId(request);
  if (!base) {
    const response = await handleDirectGrab(request, path, device.id);
    if (device.created) {
      response.cookies.set("keeply_device", device.id, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
      });
    }
    return response;
  }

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
