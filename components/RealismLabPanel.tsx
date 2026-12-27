"use client";

import { useEffect, useState } from "react";
import { LAB_EFFECTS, labDefaults, type LabState } from "@/lib/render/lab/settings";

/** Switches for the realism lab. Hold "Hold: compare" to see the picture with everything off. */
export default function RealismLabPanel({ state, onChange }: { state: LabState; onChange: (next: LabState) => void }) {
  // Only drawn in the browser. On a wide screen it sits next to the left panel: free of the signals and the face.
  const [wide] = useState(() => window.innerWidth >= 900);
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState<LabState | null>(null);

  useEffect(() => {
    if (!held) return;
    const release = () => { onChange(held); setHeld(null); };
    window.addEventListener("pointerup", release);
    window.addEventListener("blur", release);
    return () => { window.removeEventListener("pointerup", release); window.removeEventListener("blur", release); };
  }, [held, onChange]);

  const none = Object.fromEntries(LAB_EFFECTS.map((e) => [e.id, false])) as LabState;
  const button = { flex: 1, padding: "7px 8px", borderRadius: 7, border: "1px solid rgba(255,255,255,.16)", background: "rgba(255,255,255,.06)", color: "inherit", font: "inherit", cursor: "pointer" } as const;

  return (
    <section
      aria-label="Realism lab"
      style={{ position: "fixed", top: 12, ...(wide ? { left: 320 } : { left: "50%", transform: "translateX(-50%)" }), zIndex: 60, width: !open ? "auto" : wide ? 186 : 300, maxWidth: "calc(100vw - 24px)", maxHeight: wide ? "calc(100vh - 24px)" : "60vh", overflowY: "auto", padding: 10, borderRadius: 12, background: "rgba(12,12,16,.96)", border: "1px solid rgba(255,255,255,.12)", color: "#eee", fontSize: 12, touchAction: "manipulation" }}
    >
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ ...button, width: "100%", border: 0, background: "none", textAlign: "left", fontWeight: 600 }}>
        Realism lab {open ? "−" : "+"}
      </button>
      {open && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "4px 0 8px" }}>
            <button type="button" style={button} onClick={() => onChange(labDefaults())}>Best</button>
            <button type="button" style={button} onClick={() => onChange(none)}>All off</button>
            <button type="button" style={button} onPointerDown={() => { setHeld(state); onChange(none); }}>Hold: compare</button>
          </div>
          <p style={{ margin: "0 4px 6px", opacity: 0.75 }}>Turn Wireframe off to see the skin.</p>
          {LAB_EFFECTS.map((e) => (
            <label key={e.id} title={e.hint} style={{ display: "flex", alignItems: "center", gap: 9, padding: "5px 4px", cursor: "pointer" }}>
              <input type="checkbox" checked={state[e.id]} onChange={(ev) => onChange({ ...state, [e.id]: ev.target.checked })} />
              <span style={{ flex: "0 0 auto" }}>{e.label}</span>
              {!wide && <span style={{ opacity: 0.55, fontSize: 10.5, lineHeight: 1.25 }}>{e.hint}</span>}
            </label>
          ))}
        </>
      )}
    </section>
  );
}
