"use client";

import React, { memo } from "react";
import { Choice, Dropdown, SliderRow } from "../ui/controls";
import type { OutfitOption } from "../../lib/avatars/outfitTypes";
import type { MorphUIControl } from "../../lib/avatars/types";

type Props = {
  outfits: OutfitOption[];
  outfitVisibility: Record<string, boolean>;
  outfitLoading: boolean;
  onToggleOutfit: (id: string) => void;
  onAllOutfits: () => void;
  onNoOutfits: () => void;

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

function describeOutfits(outfits: OutfitOption[], visible: Record<string, boolean>, loading: boolean): string {
  if (!outfits.length) return loading ? "Loading…" : "None available";
  const on = outfits.filter((o) => visible[o.id]);
  if (on.length === outfits.length) return "All on";
  if (on.length === 0) return "None";
  return on.length === 1 ? on[0].displayName : `${on.length} of ${outfits.length}`;
}

function AvatarSection(p: Props) {
  return (
    <section className="section" data-section="avatar">
      <h2>Avatar</h2>
      <div className="row">
        <span className="rowLabel">Outfit</span>
        <Dropdown label="Outfit" text={describeOutfits(p.outfits, p.outfitVisibility, p.outfitLoading)} empty={!p.outfits.length}>
          {(close) => (
            <>
              <div className="choices">
                {p.outfits.map((o) => (
                  <Choice key={o.id} selected={!!p.outfitVisibility[o.id]} onClick={() => p.onToggleOutfit(o.id)}>
                    {o.displayName}
                  </Choice>
                ))}
              </div>
              <div className="popoverFoot">
                <button type="button" onClick={p.onAllOutfits}>
                  All
                </button>
                <button type="button" onClick={p.onNoOutfits}>
                  None
                </button>
                <button type="button" onClick={close}>
                  Done
                </button>
              </div>
            </>
          )}
        </Dropdown>
      </div>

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
