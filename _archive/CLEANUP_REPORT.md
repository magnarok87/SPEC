# SPEC – Oppryddingsrapport

**Dato:** 2025-02-10

## A) Kart over kodebasen

### Entrypoints i bruk (runtime)
| Fil | Bruk |
|-----|------|
| `app/page.tsx` | Redirect til /play |
| `app/play/page.tsx` | Hovedside – bruker `RendererCanvas` |
| `app/canvas/page.tsx` | Canvas-only – mottar pixel stream fra main window |
| `app/api/models/route.ts` | API – lister GLB-modeller |
| `components/RendererCanvas.tsx` | Hovedrenderer – importeres av `page.tsx` |
| `lib/Wiggle.ts` | Wiggle-controller – importeres av `RendererCanvas` |

### *_GOLDEN-filer (backup/snapshot, IKKE importert)
| Fil | Status | Kommentar |
|-----|--------|-----------|
| `components/RendererCanvas_GOLDEN.tsx` | Backup | ~22 linjer mindre enn RendererCanvas |
| `app/play/page_GOLDEN.tsx` | Backup | Bruker `broadcastCanvasState` i stedet for pixel stream |
| `lib/Wiggle_GOLDEN.ts` | Identisk med Wiggle.ts | Kan slettes etter arkivering |
| `app/api/models/route_GOLDEN.ts` | Identisk med route.ts | Kan slettes etter arkivering |

### Forskjell page.tsx vs page_GOLDEN.tsx
- **page.tsx (canonical):** Pixel stream til canvas-only – `onAfterRender` → `createImageBitmap` → `postMessage(bitmap)`. Matcher `app/canvas/page.tsx` som forventer `canvas-frame` med bitmap.
- **page_GOLDEN.tsx:** State broadcast – `broadcastCanvasState` ved 15 Hz. Canvas-only siden støtter IKKE dette (forventer bitmap-frames).

### Duplisert logikk (innen samme fil)
- Wireframe: base material + overlay creation + toggle + dispose – samlet i RendererCanvas
- Emissive loops: emissiveMeshesCache – én cache, brukes i lights on/off
- Material traverse: én traverse ved model load (originalMaterial, emissive, skin tuning)

## B) Fjernede/arkiverte filer

- `components/RendererCanvas_GOLDEN.tsx` → `_archive/RendererCanvas_GOLDEN.tsx`
- `app/play/page_GOLDEN.tsx` → `_archive/page_GOLDEN.tsx`
- `lib/Wiggle_GOLDEN.ts` → `_archive/Wiggle_GOLDEN.ts`
- `app/api/models/route_GOLDEN.ts` → `_archive/route_GOLDEN.ts`

## C) Konsoliderte funksjoner

Ingen endringer – alle GOLDEN-filer var backups, ikke aktive duplikater i runtime. Canonical filer er beholdt som de er.

## D) Bekreftelse

- [x] _archive ekskludert fra TypeScript (tsconfig.json exclude)
- [ ] Build: `npm run build` – feiler på eksisterende typefeil i page.tsx (ParameterSettings.art)
- [ ] Dev: `npm run dev` – sjekk /play, wireframe, audio, canvas-only
- [x] Ingen endring i UI/feature-oppførsel
