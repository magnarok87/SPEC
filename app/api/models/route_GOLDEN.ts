import { NextResponse } from "next/server";
import path from "node:path";
import { readdir } from "node:fs/promises";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ModelEntry = { id: string; name: string; url: string };

function prettifyName(filename: string) {
  const base = filename.replace(/\.[^.]+$/, "");
  return base
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function GET() {
  const modelsDir = path.join(process.cwd(), "public", "models");

  let files: string[] = [];
  try {
    files = await readdir(modelsDir);
  } catch {
    // If missing/unreadable, return empty list (client will fall back to manual registry)
    return NextResponse.json([] satisfies ModelEntry[]);
  }

  const modelFiles = files
    .filter((f) => {
      const lower = f.toLowerCase();
      return lower.endsWith(".glb") || lower.endsWith(".gltf");
    })
    .sort((a, b) => a.localeCompare(b));

  const out: ModelEntry[] = modelFiles.map((filename) => ({
    id: filename, // stable id: filename (includes extension)
    name: prettifyName(filename),
    url: `/models/${filename}`,
  }));

  if (process.env.DEBUG_MODELS === "1") {
    console.log("[/api/models] dir:", modelsDir);
    console.log("[/api/models] glbs:", out);
  }

  return NextResponse.json(out);
}

