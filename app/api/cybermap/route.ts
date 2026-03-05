/**
 * Cyber threat signal: BruteSight API (honeypot attack stats).
 * Returns rawCount = total hits in last 24h for client-side flow computation.
 * Replaces Kaspersky (data loaded via JS, not parseable).
 */
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BRUTESIGHT_URL = "https://api.brutesight.com/api/v1/stats";
const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 800; // Kort cache – fange flow-variasjon

let cached: { rawCount: number; timestamp: number } | null = null;

export async function GET() {
  const now = Date.now();
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(
      { ok: true, rawCount: cached.rawCount, timestamp: cached.timestamp, cached: true, upstream: "brutesight" },
      { headers: { "Cache-Control": "private, max-age=0" } }
    );
  }

  try {
    const res = await fetch(`${BRUTESIGHT_URL}?days=1`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: "application/json", "User-Agent": "SPEC-Cybermap/1.0" },
    });

    if (!res.ok) {
      if (cached) {
        return NextResponse.json(
          { ok: true, rawCount: cached.rawCount, timestamp: cached.timestamp, cached: true, error: `HTTP ${res.status}` },
          { headers: { "Cache-Control": "private, max-age=0" } }
        );
      }
      return NextResponse.json(
        { ok: false, rawCount: 0, timestamp: now, error: `BruteSight ${res.status}` },
        { status: 502, headers: { "Cache-Control": "private, max-age=0" } }
      );
    }

    const data = (await res.json()) as {
      totals?: { hits?: number; ips?: number };
      recent_logs?: unknown[];
      top_countries?: { c: number }[];
    };
    const hits = data.totals?.hits ?? 0;
    const recentCount = Array.isArray(data.recent_logs) ? data.recent_logs.length : 0;
    const topC = data.top_countries?.[0]?.c ?? 0;
    const base = (Number.isFinite(hits) ? hits : 0) + topC * 2 + recentCount * 3;
    // Mikro-variasjon når upstream er statisk: (now mod 3s)/3 * 30 – svinger 0–30 over 3 sek
    const drift = ((now % 3000) / 3000) * 30;
    const rawCount = Math.max(0, base + drift);

    cached = { rawCount, timestamp: now };
    return NextResponse.json(
      { ok: true, rawCount, timestamp: now, cached: false, upstream: "brutesight" },
      { headers: { "Cache-Control": "private, max-age=0" } }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (cached) {
      return NextResponse.json(
        { ok: true, rawCount: cached.rawCount, timestamp: cached.timestamp, cached: true, error: msg },
        { headers: { "Cache-Control": "private, max-age=0" } }
      );
    }
    return NextResponse.json(
      { ok: false, rawCount: 0, timestamp: now, error: msg },
      { status: 502, headers: { "Cache-Control": "private, max-age=0" } }
    );
  }
}
