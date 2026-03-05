import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CACHE_TTL_MS = 10_000; // 10s so polling sees movement
const FETCH_TIMEOUT_MS = 10_000;

type Item = { title: string | null; url: string | null; date: string | null; source: string | null };
type Normalized = {
  ok: boolean;
  httpStatus?: number;
  upstream?: string;
  items: Item[];
  count: number;
  error?: string;
  cached?: boolean;
};

let cached: { data: Normalized; ts: number } | null = null;

const GDELT_ENDPOINTS: Array<{ url: string; name: string }> = [
  {
    url: "https://api.gdeltproject.org/api/v2/doc/doc?query=sourcelang:english&mode=ArtList&format=json&maxrecords=5",
    name: "gdelt_doc_english",
  },
  {
    url: "https://api.gdeltproject.org/api/v2/doc/doc?query=*&mode=ArtList&format=json&maxrecords=5",
    name: "gdelt_doc_wildcard",
  },
  {
    url: "https://api.gdeltproject.org/api/v2/doc/doc?query=obama&mode=ArtList&format=json&maxrecords=3",
    name: "gdelt_doc_obama",
  },
];

function bestEffortSource(a: Record<string, unknown>, urlStr: string | null): string | null {
  const s =
    (a.source as string) ??
    (a.sourceCountry as string) ??
    (a.domain as string) ??
    (a.publisher as string) ??
    (a.sourceurl as string);
  if (typeof s === "string" && s.trim()) return s.trim();
  if (urlStr && typeof urlStr === "string") {
    try {
      const u = new URL(urlStr);
      return u.hostname || null;
    } catch {
      return null;
    }
  }
  return null;
}

async function tryFetch(
  url: string,
  name: string,
  controller: AbortController
): Promise<{ ok: boolean; data: Normalized }> {
  const res = await fetch(url, {
    signal: controller.signal,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    return {
      ok: false,
      data: {
        ok: false,
        httpStatus: res.status,
        upstream: name,
        items: [],
        count: 0,
        error: `upstream ${res.status}`,
      },
    };
  }
  const raw = (await res.json()) as {
    articles?: Array<{
      title?: string;
      url?: string;
      date?: string;
      source?: string;
      sourceCountry?: string;
      domain?: string;
      publisher?: string;
      sourceurl?: string;
      [k: string]: unknown;
    }>;
  };
  const articles = Array.isArray(raw.articles) ? raw.articles : [];
  const items: Item[] = articles.slice(0, 10).map((a) => {
    const url = a.url ?? null;
    const urlStr = typeof url === "string" ? url : null;
    const source = bestEffortSource(a as Record<string, unknown>, urlStr);
    return {
      title: a.title ?? null,
      url: urlStr,
      date: a.date ?? null,
      source: source ?? null,
    };
  });
  return {
    ok: true,
    data: {
      ok: true,
      httpStatus: res.status,
      upstream: name,
      items,
      count: items.length,
    },
  };
}

export async function GET() {
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    const body = { ...cached.data, cached: true };
    return NextResponse.json(body, {
      headers: {
        "Cache-Control": "private, max-age=10",
        "X-GDELT-Upstream": cached.data.upstream ?? "",
      },
    });
  }

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (const ep of GDELT_ENDPOINTS) {
      try {
        const { ok, data } = await tryFetch(ep.url, ep.name, controller);
        if (ok) {
          clearTimeout(to);
          cached = { data, ts: now };
          return NextResponse.json(
            { ...data, cached: false },
            {
              headers: {
                "Cache-Control": "private, max-age=10",
                "X-GDELT-Upstream": data.upstream ?? "",
              },
            }
          );
        }
      } catch {
        // try next endpoint
      }
    }
    clearTimeout(to);
    const fallback: Normalized = {
      ok: false,
      httpStatus: 502,
      upstream: "fallback_chain",
      items: [],
      count: 0,
      error: "all endpoints failed",
    };
    return NextResponse.json(fallback, { status: 502 });
  } catch (e) {
    clearTimeout(to);
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        ok: false,
        httpStatus: 502,
        upstream: undefined,
        items: [],
        count: 0,
        error: msg,
      } satisfies Normalized,
      { status: 502 }
    );
  }
}
