import { NextRequest, NextResponse } from "next/server";
import { assertSafeFileUrl } from "@/lib/safe-url";

export const maxDuration = 30;

const MAX_BYTES = 20 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const body = (await request.json()) as { url?: string };
  if (!body.url) return NextResponse.json({ error: "Paste a link." }, { status: 400 });

  try {
    let url = await assertSafeFileUrl(body.url);
    let upstream: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      const res = await fetch(url, {
        redirect: "manual",
        headers: { "User-Agent": "KeeplyFileFetch/1.0" },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) break;
        url = await assertSafeFileUrl(new URL(location, url).toString());
        continue;
      }
      upstream = res;
      break;
    }
    if (!upstream || !upstream.ok || !upstream.body) {
      return NextResponse.json({ error: "Could not download that file." }, { status: 400 });
    }
    const finalUrl = url;

    const type = upstream.headers.get("content-type") || "application/octet-stream";
    const allowed =
      type.startsWith("image/") ||
      type.startsWith("video/") ||
      type.startsWith("audio/") ||
      type.includes("pdf") ||
      type === "application/octet-stream";
    if (!allowed) {
      return NextResponse.json({ error: "That link is not a supported file." }, { status: 400 });
    }

    const length = Number(upstream.headers.get("content-length") || 0);
    if (length > MAX_BYTES) {
      return NextResponse.json({ error: "File is larger than 20 MB." }, { status: 413 });
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "File is larger than 20 MB." }, { status: 413 });
    }

    const fileName = decodeURIComponent(finalUrl.pathname.split("/").pop() || "download");
    return new NextResponse(buffer, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${fileName.replace(/["\r\n]/g, "")}"`,
        "X-Keeply-Filename": fileName.replace(/[\r\n]/g, ""),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Download failed." }, { status: 400 });
  }
}
