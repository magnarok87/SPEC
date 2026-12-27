import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Only allow probing our own model host — this proxies an outbound request,
// so it must not become an open SSRF relay for arbitrary URLs.
const ALLOWED_HOST_SUFFIX = ".public.blob.vercel-storage.com";

// Browsers can't request uncompressed transfer themselves (Accept-Encoding is a
// forbidden header in fetch/XHR), and the CDN omits Content-Length when it serves
// a Brotli-compressed response — which is what browsers get by default. A plain
// server-side HEAD request isn't subject to that restriction, so it's the only
// reliable way to learn the real (uncompressed) file size for progress reporting.
const sizeCache = new Map<string, number>();

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get("url");
  if (!url) return NextResponse.json({ size: null }, { status: 400 });

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ size: null }, { status: 400 });
  }
  if (!parsed.hostname.endsWith(ALLOWED_HOST_SUFFIX)) {
    return NextResponse.json({ size: null }, { status: 400 });
  }

  const cached = sizeCache.get(url);
  if (cached) return NextResponse.json({ size: cached });

  try {
    const resp = await fetch(url, { method: "HEAD", headers: { "Accept-Encoding": "identity" }, signal: AbortSignal.timeout(5000) });
    const contentLength = resp.ok ? resp.headers.get("content-length") : null; // a missing file has a size too
    const size = contentLength ? parseInt(contentLength, 10) : null;
    if (size && size > 0) sizeCache.set(url, size);
    return NextResponse.json({ size: size ?? null });
  } catch {
    return NextResponse.json({ size: null });
  }
}
