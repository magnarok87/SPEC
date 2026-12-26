"use client";

import React, { memo } from "react";
import { Choice, Dropdown, SliderRow, Switch } from "../ui/controls";
import type { AudioParameter, LightConfigs } from "../../lib/lightStorage";
import { useLiveValue, type LiveValue } from "../../lib/liveValue";
import { AUDIO_SIGNAL_LABELS, PARAMETER_IDS } from "../../lib/signals";

const LIGHTS: { id: string; label: string }[] = [
  { id: "KeyLight", label: "Key" },
  { id: "Fill", label: "Fill" },
  { id: "Rim", label: "Rim" },
  { id: "Top", label: "Top" },
  { id: "Ambient", label: "Ambient" },
];

const SOURCES: { value: AudioParameter; label: string }[] = [
  { value: "Manual", label: "Manual" },
  { value: "INTENSITY", label: "Intensity" },
  { value: "MOOD", label: "Mood" },
  ...PARAMETER_IDS.map((id) => ({ value: id as AudioParameter, label: AUDIO_SIGNAL_LABELS[id] })),
];

type UpdateLight = (id: string, updates: Partial<LightConfigs[string]>) => void;

const LightRow = memo(function LightRow({
  id,
  label,
  config,
  computed,
  onUpdate,
}: {
  id: string;
  label: string;
  config: LightConfigs[string];
  computed: LiveValue<Record<string, number>>;
  onUpdate: UpdateLight;
}) {
  // Manual: the fader sets the light. Otherwise the fader follows the sound.
  const mapped = config.modSource !== "Manual";
  const value = useLiveValue(computed, (params) =>
    mapped ? Math.round((params[config.modSource] || 0) * 100) : config.baseIntensity ?? 50
  );
  const source = SOURCES.find((s) => s.value === config.modSource)?.label ?? String(config.modSource);
  return (
    <SliderRow
      label={label}
      value={value}
      max={100}
      step={1}
      text={`${Math.round(value)}`}
      disabled={mapped}
      onChange={(v) => onUpdate(id, { baseIntensity: v })}
    >
      <Dropdown label={`${label} light source`} text={source} align="end" width={250}>
        {(close) => (
          <div className="choices">
            {SOURCES.map((s) => (
              <Choice
                key={s.value}
                selected={s.value === config.modSource}
                onClick={() => {
                  onUpdate(id, { modSource: s.value });
                  close();
                }}
              >
                {s.label}
              </Choice>
            ))}
          </div>
        )}
      </Dropdown>
    </SliderRow>
  );
});

function LightingSection({
  lights,
  computed,
  onUpdate,
  wireframe,
  onWireframe,
}: {
  lights: LightConfigs;
  computed: LiveValue<Record<string, number>>;
  onUpdate: UpdateLight;
  wireframe: boolean;
  onWireframe: (on: boolean) => void;
}) {
  return (
    <section className="section" data-section="lighting">
      <h2>Lightning</h2>
      <Switch label="Wireframe" checked={wireframe} onChange={onWireframe} />
      <div className="rowGroup">
        {LIGHTS.map(({ id, label }) =>
          lights[id] ? <LightRow key={id} id={id} label={label} config={lights[id]} computed={computed} onUpdate={onUpdate} /> : null
        )}
      </div>
    </section>
  );
}

export default memo(LightingSection);
