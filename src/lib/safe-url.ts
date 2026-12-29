import { lookup } from "dns/promises";
import { isIP } from "net";
import { ALLOWED_EXT, BLOCKED_HOST_PARTS } from "./limits";

function isPrivateIp(rawIp: string) {
  const ip = rawIp.toLowerCase().replace(/^::ffff:/, "");
  if (ip === "127.0.0.1" || ip === "::1" || ip === "::" || ip === "0.0.0.0") return true;
  if (ip.startsWith("0.") || ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("169.254.") || ip.startsWith("127.")) return true;
  if (ip.startsWith("100.")) {
    const second = Number(ip.split(".")[1]);
    if (second >= 64 && second <= 127) return true;
  }
  if (ip.startsWith("172.")) {
    const second = Number(ip.split(".")[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80")) return true;
  return false;
}

export function hostBlocked(hostname: string) {
  const host = hostname.toLowerCase();
  return BLOCKED_HOST_PARTS.some((part) => host === part || host.endsWith(`.${part}`));
}

export function hasAllowedExtension(pathname: string) {
  const lower = pathname.toLowerCase();
  return ALLOWED_EXT.some((ext) => lower.endsWith(ext));
}

export async function assertSafeFileUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only http(s) links are allowed.");
  }
  if (hostBlocked(url.hostname)) {
    throw new Error("This site's page links cannot be saved. Share the file itself, or paste a direct file link you are allowed to keep.");
  }
  if (!hasAllowedExtension(url.pathname)) {
    throw new Error("Paste a direct file link ending in pdf, image, audio, or video.");
  }
  const addresses = isIP(url.hostname)
    ? [{ address: url.hostname }]
    : await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some((item) => isPrivateIp(item.address))) {
    throw new Error("That link cannot be fetched.");
  }
  return url;
}
