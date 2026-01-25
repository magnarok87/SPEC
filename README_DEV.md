# Development Guide

## Starting the Dev Server

**Always start the dev server from the terminal**, not from Cursor's auto-start feature.

### Quick Start

```bash
npm run dev
```

The dev server will automatically find an available port and print the URL:
```
  ▲ Next.js 16.1.1
  - Local:        http://localhost:XXXXX
  - Network:      http://192.168.x.x:XXXXX
```

**Important:** Use the printed `Local` URL from the terminal output. Do not rely on Cursor's "open URL" feature, as it may use a cached/stale port number.

### Port Management

The dev server uses `-p 0` which tells Next.js to automatically find an available port. This prevents `EADDRINUSE` port collision errors.

**Common ports used:**
- 3000 (default Next.js)
- 3001 (fallback)
- 3006 (common fallback)
- 3010 (common fallback)

### Killing Stuck Processes

If you encounter port conflicts or stuck processes:

```bash
npm run kill:dev
```

This will kill any processes using ports 3000, 3001, 3006, or 3010.

### Troubleshooting

**Port already in use:**
1. Run `npm run kill:dev` to free up ports
2. Restart dev server: `npm run dev`
3. Use the printed URL from terminal output

**Server won't start:**
1. Clear cache: `rm -rf .next node_modules/.cache`
2. Kill stuck processes: `npm run kill:dev`
3. Restart: `npm run dev`

**Wrong URL in browser:**
- Always check the terminal output for the actual port
- The dev server prints the correct URL when it starts
- Don't rely on browser bookmarks or Cursor's auto-open

## Best Practices

1. **Always start from terminal** - Use `npm run dev` in your terminal
2. **Check terminal output** - The printed URL is the source of truth
3. **Kill before restart** - Run `npm run kill:dev` if you see port errors
4. **Clear cache when needed** - If builds seem stale, clear `.next` directory

## Environment Variables

Create `.env.local` for local development:

```bash
# YAMNet AI Intensity (optional)
NEXT_PUBLIC_ENABLE_YAMNET=0
```

See `env.example` for all available variables.
