"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { debugBus, DebugEntry } from "@/lib/debugBus";

const MAX = 50;

function levelRank(level: DebugEntry["level"]) {
  if (level === "error") return 3;
  if (level === "warn") return 2;
  return 1;
}

function fmtTime(ts: number) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function safeStringify(x: any) {
  try {
    return typeof x === "string" ? x : JSON.stringify(x, null, 2);
  } catch {
    return String(x);
  }
}

export default function DebugCard() {
  const [open, setOpen] = useState(true);
  const [entries, setEntries] = useState<DebugEntry[]>([]);
  const [bootTs] = useState(() => Date.now());
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = debugBus.subscribe((e) => {
      setEntries((prev) => [...prev, e].slice(-MAX));
    });
    return unsub;
  }, []);

  useEffect(() => {
    debugBus.log("Debug panel active");
    debugBus.log("Client UI mounted");
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries]);

  const status = useMemo(() => {
    if (entries.length === 0) return "OK";
    let top: DebugEntry["level"] = "log";
    for (const e of entries) if (levelRank(e.level) > levelRank(top)) top = e.level;
    return top === "error" ? "ERROR" : top === "warn" ? "WARN" : "OK";
  }, [entries]);

  const statusColor = status === "ERROR" ? "#ff4e42" : status === "WARN" ? "#ffb347" : "#6ee7b7";

  const clear = () => setEntries([]);

  const copy = async () => {
    const lines = entries.map((e) => {
      const t = fmtTime(e.ts);
      const data = e.data !== undefined ? ` | ${safeStringify(e.data)}` : "";
      return `${t} [${e.level.toUpperCase()}] ${e.message}${data}`;
    });
    const header = `DEBUG LOG (uptime ${Math.round((Date.now() - bootTs) / 1000)}s)`;
    const text = [header, ...lines].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      debugBus.log("Copied debug log to clipboard");
    } catch (err) {
      debugBus.warn("Clipboard copy failed", err);
    }
  };

  const btnStyle: React.CSSProperties = {
    fontSize: 11,
    cursor: "pointer",
    padding: "4px 8px",
    borderRadius: 8,
    border: "1px solid rgba(255,255,255,0.10)",
    background: "rgba(255,255,255,0.04)",
    color: "rgba(255,255,255,0.92)", // ✅ force readable text
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        style={{
          position: "fixed",
          top: 12,
          left: 12,
          zIndex: 9999,
          padding: "6px 10px",
          fontSize: 11,
          background: "rgba(255,78,66,0.9)",
          color: "#000",
          borderRadius: 8,
          cursor: "pointer",
        }}
      >
        DEBUG
      </button>
    );
  }

  return (
    <div
      style={{
        position: "fixed",
        top: 12,
        left: 12,
        width: 360,
        maxHeight: 300,
        display: "flex",
        flexDirection: "column",
        background: "rgba(10,10,16,0.88)",
        border: "1px solid rgba(255,78,66,0.35)",
        borderRadius: 12,
        boxShadow: "0 12px 40px rgba(0,0,0,0.6)",
        backdropFilter: "blur(10px)",
        zIndex: 9999,
        color: "rgba(255,255,255,0.92)", // ✅ main fix
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "8px 10px",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: 999,
              background: statusColor,
              boxShadow: `0 0 14px ${statusColor}66`,
            }}
          />
          <div style={{ display: "grid", gap: 2 }}>
            <div
              style={{
                fontSize: 11,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                opacity: 0.9,
              }}
            >
              Debug • {status}
            </div>
            <div style={{ fontSize: 11, opacity: 0.65 }}>
              uptime {Math.round((Date.now() - bootTs) / 1000)}s • entries {entries.length}/{MAX}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button onClick={copy} style={btnStyle}>Copy</button>
          <button onClick={clear} style={btnStyle}>Clear</button>
          <button onClick={() => setOpen(false)} style={{ ...btnStyle, opacity: 0.75 }}>
            Hide
          </button>
        </div>
      </div>

      <div
        style={{
          padding: "8px 10px",
          overflowY: "auto",
          fontSize: 11,
          lineHeight: 1.4,
          fontFamily:
            "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Courier New', monospace",
        }}
      >
        {entries.length === 0 ? (
          <div style={{ opacity: 0.8 }}>
            <div style={{ marginBottom: 6 }}>
              <span style={{ color: statusColor }}>●</span> No issues detected.
            </div>
            <div style={{ opacity: 0.7 }}>
              Tip: we can also log “Renderer loaded”, “Audio ready”, “Morphs ok”.
            </div>
          </div>
        ) : (
          entries.map((e) => (
            <div key={e.id} style={{ marginBottom: 6 }}>
              <span style={{ opacity: 0.55 }}>{fmtTime(e.ts)}</span>{" "}
              <span
                style={{
                  color: e.level === "error" ? "#ff4e42" : e.level === "warn" ? "#ffb347" : "#9fd3ff",
                }}
              >
                [{e.level.toUpperCase()}]
              </span>{" "}
              {e.message}
              {e.data !== undefined && (
                <div style={{ opacity: 0.75, marginTop: 2, whiteSpace: "pre-wrap" }}>
                  {safeStringify(e.data)}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
