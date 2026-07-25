import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ModelEntry = { id: string; name: string; url: string };

const DESKTOP_URL =
  "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com/models/Female-Gn0elB8y2vMHtx8R8mC1Z5uVfhAIJN.glb";
const MOBILE_URL =
  "https://n2ua1smvdnzlzemf.public.blob.vercel-storage.com/models/Female-mobile-v2.glb";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const isMobile = searchParams.get("mobile") === "1";
  const models: ModelEntry[] = [
    { id: "Female.glb", name: "Female", url: isMobile ? MOBILE_URL : DESKTOP_URL },
  ];
  return NextResponse.json(models);
}
