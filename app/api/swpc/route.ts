import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SWPC_URL = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";
const CACHE_TTL_MS = 60_000; // 60s
const FETCH_TIMEOUT_MS = 10_000;

let cached: { data: unknown; ts: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    const body = typeof (cached.data as { kpIndex?: number }).kpIndex === "number"
      ? { ...(cached.data as object), meta: { upstream: "services.swpc.noaa.gov", httpStatus: 200, cached: true } }
      : cached.data;
    return NextResponse.json(body, {
      headers: { "Cache-Control": "private, max-age=60" },
    });
  }

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(SWPC_URL, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(to);
    if (!res.ok) {
      return NextResponse.json(
        {
          kpIndex: null,
          error: `Upstream ${res.status}`,
          meta: { upstream: "services.swpc.noaa.gov", httpStatus: res.status, cached: false },
        },
        { status: 502 }
      );
    }
    const raw = (await res.json()) as unknown;
    const arr = Array.isArray(raw) ? raw : [];
    const last = arr.length > 0 ? arr[arr.length - 1] : null;
    const kpIndex =
      last && typeof (last as { kp_index?: number }).kp_index === "number"
        ? (last as { kp_index: number }).kp_index
        : null;
    const data = { kpIndex, meta: { upstream: "services.swpc.noaa.gov", httpStatus: res.status, cached: false } };
    cached = { data, ts: now };
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, max-age=60" },
    });
  } catch (e) {
    clearTimeout(to);
    return NextResponse.json(
      {
        kpIndex: null,
        error: e instanceof Error ? e.message : String(e),
        meta: { upstream: "services.swpc.noaa.gov", httpStatus: 502, cached: false },
      },
      { status: 502 }
    );
  }
}
