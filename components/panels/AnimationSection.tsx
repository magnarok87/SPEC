"use client";

import React, { memo } from "react";
import { Choice } from "../ui/controls";
import { REST_KEY } from "../../lib/signals";

const clipLabel = (name: string) => name.replace(/^ANIM-/, "").replace(/[_-]+/g, " ").trim();

function AnimationSection({
  clips,
  selected,
  onSelect,
}: {
  clips: string[];
  selected: string;
  onSelect: (name: string) => void;
}) {
  return (
    <section className="section" data-section="ani">
      <h2>Animation</h2>
      <div className="choices isLarge">
        <Choice selected={selected === REST_KEY} onClick={() => onSelect(REST_KEY)}>
          Rest
        </Choice>
        {clips.map((name) => (
          <Choice key={name} selected={selected === name} onClick={() => onSelect(name)}>
            {clipLabel(name)}
          </Choice>
        ))}
      </div>
    </section>
  );
}

export default memo(AnimationSection);
