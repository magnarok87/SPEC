"use client";

import React, { useEffect, useRef, useState } from "react";
import { DataDrivers } from "../../lib/drivers/DataDrivers";
import type { AllSnapshots } from "../../lib/drivers/types";
import { WORLD_SIGNALS } from "../../lib/signals";

const UPDATE_MS = 200;

/** The latest event in plain words; the drivers' own text is written for debugging. */
function lastEvent(snapshots: AllSnapshots, source: string): string {
  const s = snapshots[source as keyof AllSnapshots] as
    | { status?: string; lastDescriptor?: string; aircraftCount?: number; flowPerSecond?: number }
    | undefined;
  if (s?.status === "error" || s?.lastDescriptor?.startsWith("error")) return "Not available right now";
  if (!s?.lastDescriptor || s.lastDescriptor.startsWith("connecting")) return "Waiting for data";
  if (source === "atmosphere") return `${s.aircraftCount ?? 0} aircraft in view`;
  if (source === "cybermap") return `${(s.flowPerSecond ?? 0).toFixed(1)} hits per second`;
  return s.lastDescriptor.replace(/^(trade|tick|file|headline): /, "").replace(" | ", ": ");
}

/** The seven live sources: name, latest event, level. Updates only while it can be seen. */
export default function WorldDataList({ getValues }: { getValues: () => Record<string, number> }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rows, setRows] = useState<{ value: number; last: string }[]>([]);

  useEffect(() => {
    const update = () => {
      const snapshots = DataDrivers.getAllSnapshots();
      const values = getValues();
      setRows(WORLD_SIGNALS.map(({ source }) => ({ value: values[source] ?? 0, last: lastEvent(snapshots, source) })));
    };
    let timer: ReturnType<typeof setInterval> | null = null;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[entries.length - 1].isIntersecting;
      if (visible && timer === null) {
        update();
        timer = setInterval(update, UPDATE_MS);
      } else if (!visible && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    });
    if (rootRef.current) observer.observe(rootRef.current);
    return () => {
      observer.disconnect();
      if (timer !== null) clearInterval(timer);
    };
  }, [getValues]);

  return (
    <div ref={rootRef} className="worldList">
      {WORLD_SIGNALS.map(({ source, label, about }, i) => (
        <div key={source} className="worldRow" title={about}>
          <span>{label}</span>
          <span className="worldLast">{rows[i]?.last ?? ""}</span>
          <span className="worldBar">
            <span style={{ transform: `scaleX(${(rows[i]?.value ?? 0).toFixed(2)})` }} />
          </span>
        </div>
      ))}
    </div>
  );
}
