This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Golden State (Fallback)

**Golden State Files:** `*_GOLDEN.tsx/ts` (created manually as fallback)

**What works in golden state:**
- Stable wiggle system with `but_left`/`but_right` bones
- Dynamic model dropdown (reads from `/public/models/` via API)
- Single wiggle slider (0-100%) controlling all wiggle parameters
- Proper baseline/undo-apply system preventing drift
- Spring physics with reactivity/smoothness/maxOffset controls
- Safety resets and error handling
- Model loading error recovery

**Files preserved in `_archive/`:**
- `_archive/Wiggle_GOLDEN.ts`
- `_archive/RendererCanvas_GOLDEN.tsx`
- `_archive/page_GOLDEN.tsx`
- `_archive/route_GOLDEN.ts`

**To restore golden state:**
```bash
cp _archive/Wiggle_GOLDEN.ts lib/Wiggle.ts
cp _archive/RendererCanvas_GOLDEN.tsx components/RendererCanvas.tsx
cp _archive/page_GOLDEN.tsx app/play/page.tsx
cp _archive/route_GOLDEN.ts app/api/models/route.ts
```

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
