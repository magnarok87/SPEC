import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NOAA_ALERTS_URL = "https://api.weather.gov/alerts/active";
const USER_AGENT = "SPEC/1.0 (Data Drivers Debug; contact optional)";
const CACHE_TTL_MS = 60_000; // 60s
const FETCH_TIMEOUT_MS = 15_000;

let cached: { data: unknown; ts: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    const body = Array.isArray((cached.data as { features?: unknown[] }).features)
      ? { ...(cached.data as object), meta: { upstream: "api.weather.gov", httpStatus: 200, cached: true } }
      : cached.data;
    return NextResponse.json(body, {
      headers: { "Cache-Control": "private, max-age=60" },
    });
  }

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(NOAA_ALERTS_URL, {
      signal: controller.signal,
      headers: {
        Accept: "application/geo+json, application/json",
        "User-Agent": USER_AGENT,
      },
    });
    clearTimeout(to);
    if (!res.ok) {
      return NextResponse.json(
        {
          type: "FeatureCollection",
          features: [],
          meta: { upstream: "api.weather.gov", httpStatus: res.status, cached: false },
        },
        { status: 502 }
      );
    }
    const data = await res.json();
    const out = { ...data, meta: { upstream: "api.weather.gov", httpStatus: res.status, cached: false } };
    cached = { data: out, ts: now };
    return NextResponse.json(out, {
      headers: { "Cache-Control": "private, max-age=60" },
    });
  } catch (e) {
    clearTimeout(to);
    return NextResponse.json(
      {
        type: "FeatureCollection",
        features: [],
        meta: { upstream: "api.weather.gov", httpStatus: 502, cached: false },
      },
      { status: 502 }
    );
  }
}
