/**
 * Flight Traffic Atmospheric Signal: aggregate stress from ADS-B state vectors.
 * Primary: adsb.lol (free, no rate limit). Fallback: OpenSky (429-prone).
 * Raw signal = variance in ground speed, vertical rate, track across aircraft.
 */
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ADSB_LOL_URL = "https://api.adsb.lol/v2/point";
const OPENSKY_URL = "https://opensky-network.org/api/states/all";
const CACHE_TTL_MS = 2_000; // 2s cache
const FETCH_TIMEOUT_MS = 12_000;

// Norge/sør: lat 60, lon 10, radius 50 nm
const LAT = 60;
const LON = 10;
const RADIUS_NM = 50;

const LAMIN = 58;
const LAMAX = 62;
const LOMIN = 4;
const LOMAX = 12;

type StateRow = unknown[];
const IDX_ON_GROUND = 8;
const IDX_VELOCITY = 9;
const IDX_TRUE_TRACK = 10;
const IDX_VERTICAL_RATE = 11;

interface AdsbAc {
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  lat?: number;
  lon?: number;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function variance(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1);
}

function circularVariance(deg: number[]): number {
  if (deg.length === 0) return 0;
  const rad = deg.map((d) => (d * Math.PI) / 180);
  const cosMean = rad.reduce((s, r) => s + Math.cos(r), 0) / rad.length;
  const sinMean = rad.reduce((s, r) => s + Math.sin(r), 0) / rad.length;
  const R = Math.sqrt(cosMean * cosMean + sinMean * sinMean);
  return 1 - R;
}

function computeStress(velocities: number[], verticalRates: number[], tracks: number[]): number {
  const n = Math.max(velocities.length, 1);
  const velVar = variance(velocities);
  const vertVar = variance(verticalRates);
  const trackVar = circularVariance(tracks);
  const velStress = Math.sqrt(velVar) / 15;
  const vertStress = Math.sqrt(vertVar) / 8;
  const trackStress = trackVar * 2;
  return velStress + vertStress + trackStress;
}

let cached: { raw: number; count: number; ts: number; upstream: string } | null = null;

export async function GET() {
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return NextResponse.json({
      ok: true,
      raw: cached.raw,
      aircraftCount: cached.count,
      cached: true,
      upstream: cached.upstream,
    });
  }

  // 1) Try adsb.lol (free, no key, generous limits)
  const adsbUrl = `${ADSB_LOL_URL}/${LAT}/${LON}/${RADIUS_NM}`;
  try {
    const res = await fetch(adsbUrl, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: "application/json", "User-Agent": "SPEC-Atmosphere/1.0" },
    });
    if (res.ok) {
      const data = (await res.json()) as { ac?: AdsbAc[] };
      const ac = Array.isArray(data.ac) ? data.ac : [];
      const velocities: number[] = [];
      const verticalRates: number[] = [];
      const tracks: number[] = [];

      for (const a of ac) {
        const gs = a.gs;
        const track = a.track;
        const vert = a.baro_rate ?? a.geom_rate;
        if (typeof gs === "number" && Number.isFinite(gs) && gs >= 0) velocities.push(gs);
        if (typeof track === "number" && Number.isFinite(track)) {
          const t = ((track % 360) + 360) % 360;
          tracks.push(t);
        }
        if (typeof vert === "number" && Number.isFinite(vert)) verticalRates.push(vert);
      }

      const raw = computeStress(velocities, verticalRates, tracks);
      const n = Math.max(velocities.length, 1);
      cached = { raw, count: n, ts: now, upstream: "adsb.lol" };
      return NextResponse.json({
        ok: true,
        raw,
        aircraftCount: n,
        cached: false,
        upstream: adsbUrl,
      });
    }
  } catch {
    // Fall through to OpenSky
  }

  // 2) Fallback: OpenSky
  const url = `${OPENSKY_URL}?lamin=${LAMIN}&lamax=${LAMAX}&lomin=${LOMIN}&lomax=${LOMAX}`;
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(to);

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          raw: 0,
          aircraftCount: 0,
          error: `OpenSky ${res.status}`,
          upstream: url,
        },
        { status: 502 }
      );
    }

    const data = (await res.json()) as { states?: StateRow[] };
    const states = Array.isArray(data.states) ? data.states : [];
    const velocities: number[] = [];
    const verticalRates: number[] = [];
    const tracks: number[] = [];

    for (const row of states) {
      const onGround = row[IDX_ON_GROUND];
      if (onGround === true) continue;
      const vel = row[IDX_VELOCITY];
      const track = row[IDX_TRUE_TRACK];
      const vert = row[IDX_VERTICAL_RATE];
      if (typeof vel === "number" && Number.isFinite(vel) && vel >= 0) velocities.push(vel);
      if (typeof track === "number" && Number.isFinite(track)) {
        const t = ((track % 360) + 360) % 360;
        tracks.push(t);
      }
      if (typeof vert === "number" && Number.isFinite(vert)) verticalRates.push(vert);
    }

    const raw = computeStress(velocities, verticalRates, tracks);
    const n = Math.max(velocities.length, 1);
    cached = { raw, count: n, ts: now, upstream: "opensky" };
    return NextResponse.json({
      ok: true,
      raw,
      aircraftCount: n,
      cached: false,
      upstream: url,
    });
  } catch (e) {
    clearTimeout(to);
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        ok: false,
        raw: 0,
        aircraftCount: 0,
        error: msg,
        upstream: url,
      },
      { status: 502 }
    );
  }
}
