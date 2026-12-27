"use client";

import React, { memo } from "react";
import { SliderRow } from "../ui/controls";
import type { MorphUIControl } from "../../lib/avatars/types";

type Props = {
  morphs: MorphUIControl[];
  morphValues: Record<string, number>;
  onMorph: (key: string, value: number) => void;

  speed: number;
  onSpeed: (value: number) => void;
  wiggle: number;
  onWiggle: (value: number) => void;
  rotation: number;
  onRotation: (value: number) => void;
};

function AvatarSection(p: Props) {
  return (
    <section className="section" data-section="avatar">
      <h2>Avatar</h2>
      <div className="rowGroup">
        {p.morphs.map((m) => {
          const value = p.morphValues[m.key] ?? m.default ?? 0;
          return (
            <SliderRow key={m.key} label={m.label} value={value} text={String(Math.round(value * 100))} onChange={(v) => p.onMorph(m.key, v)} />
          );
        })}
      </div>

      <div className="rowGroup">
        <SliderRow label="Speed" value={p.speed} min={0.5} max={1.5} text={`${p.speed.toFixed(2)}×`} onChange={p.onSpeed} />
        <SliderRow label="Wiggle" value={p.wiggle} max={100} step={1} text={String(Math.round(p.wiggle))} onChange={p.onWiggle} />
        <SliderRow
          label="Rotation"
          value={p.rotation}
          text={p.rotation === 0 ? "Off" : p.rotation.toFixed(2)}
          onChange={p.onRotation}
        />
      </div>
    </section>
  );
}

export default memo(AvatarSection);
