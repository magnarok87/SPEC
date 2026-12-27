"use client";

import React, { memo, useEffect, useMemo, useRef } from "react";
import Popover from "../ui/Popover";
import { Choice, Dropdown, Switch } from "../ui/controls";
import type { AudioFeatures } from "../AudioController";
import type { LiveValue } from "../../lib/liveValue";
import type { SignalId } from "../../lib/parameterStorage";
import { groupMorphs, morphFullName } from "../../lib/morphLabels";
import {
  AUDIO_SIGNAL_IDS,
  AUDIO_SIGNAL_LABELS,
  LOOP_KEY,
  PARAMETER_TO_FEATURE_KEY,
  RANDOM_KEY,
  WORLD_SIGNALS,
  type FeatureKey,
} from "../../lib/signals";

export type SignalSettings = { sensitivity: number; invert: boolean; HIG: boolean; art: boolean };
export type SignalToggle = "invert" | "HIG" | "art";

const MODES: { key: SignalToggle; label: string; hint: string }[] = [
  { key: "invert", label: "INV", hint: "Flips the signal: loud becomes low" },
  { key: "HIG", label: "HIG", hint: "Only active while intensity is high" },
  { key: "art", label: "ART", hint: "Holds each peak and alternates direction" },
];

const NO_TARGETS: string[] = [];

/** Thin line under a source showing its live level. Written straight to the DOM. */
function SignalLevel({ live, featureKey }: { live: LiveValue<AudioFeatures>; featureKey: FeatureKey }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const draw = () => {
      const v = Math.max(0, Math.min(1, live.current[featureKey] ?? 0));
      if (ref.current) ref.current.style.transform = `scaleX(${v.toFixed(3)})`;
    };
    draw();
    return live.subscribe(draw);
  }, [live, featureKey]);
  return (
    <span className="signalLevel" aria-hidden="true">
      <span ref={ref} />
    </span>
  );
}

function describeTargets(targets: string[]): string {
  if (targets.includes(RANDOM_KEY)) return "Random";
  const picked = targets.filter((t) => t !== LOOP_KEY);
  const loop = targets.includes(LOOP_KEY);
  if (!picked.length) return loop ? "Loop: pick targets" : "Connect";
  if (loop) return `Loop ${picked.length}`;
  return picked.length === 1 ? morphFullName(picked[0]) : `${morphFullName(picked[0])} +${picked.length - 1}`;
}

const SignalRow = memo(function SignalRow({
  id,
  label,
  targets,
  settings,
  morphGroups,
  live,
  onToggleTarget,
  onClearTargets,
  onToggleMode,
}: {
  id: SignalId;
  label: string;
  targets: string[];
  settings: SignalSettings | undefined;
  morphGroups: ReturnType<typeof groupMorphs>;
  live: LiveValue<AudioFeatures>;
  onToggleTarget: (id: SignalId, target: string) => void;
  onClearTargets: (id: SignalId) => void;
  onToggleMode: (id: SignalId, mode: SignalToggle) => void;
}) {
  const random = targets.includes(RANDOM_KEY);
  const active = MODES.filter((m) => settings?.[m.key]);

  return (
    <div className="signal">
      <div className="signalHead">
        <h3>{label}</h3>
        {active.length > 0 && <span className="signalModes">{active.map((m) => m.label).join(" ")}</span>}
        <Popover
          label={`${label} options`}
          triggerLabel={`${label} options`}
          className={`dots${active.length ? " isOn" : ""}`}
          align="end"
          width={250}
          trigger={
            <svg width="15" height="3" viewBox="0 0 15 3" aria-hidden="true" fill="currentColor">
              <circle cx="1.5" cy="1.5" r="1.5" />
              <circle cx="7.5" cy="1.5" r="1.5" />
              <circle cx="13.5" cy="1.5" r="1.5" />
            </svg>
          }
        >
          {() =>
            MODES.map((m) => (
              <Switch
                key={m.key}
                label={m.label}
                hint={m.hint}
                checked={!!settings?.[m.key]}
                onChange={() => onToggleMode(id, m.key)}
              />
            ))
          }
        </Popover>
      </div>
      <Dropdown label={`${label} target`} text={describeTargets(targets)} empty={targets.length === 0} align="end" width={270}>
        {(close) => (
          <>
            <div className="choices">
              <Choice selected={random} onClick={() => onToggleTarget(id, RANDOM_KEY)}>
                Random
              </Choice>
              <Choice selected={targets.includes(LOOP_KEY)} onClick={() => onToggleTarget(id, LOOP_KEY)}>
                Loop
              </Choice>
            </div>
            {morphGroups.length === 0 && <p className="popoverNote">Loading targets…</p>}
            {morphGroups.map(({ group, morphs }) => (
              <div key={group} className="choiceGroup">
                <h4>{group}</h4>
                <div className="choices">
                  {morphs.map((m) => (
                    <Choice key={m.key} selected={targets.includes(m.key)} disabled={random} onClick={() => onToggleTarget(id, m.key)}>
                      {m.name}
                    </Choice>
                  ))}
                </div>
              </div>
            ))}
            <div className="popoverFoot">
              <button type="button" disabled={targets.length === 0} onClick={() => onClearTargets(id)}>
                Clear
              </button>
              <button type="button" onClick={close}>
                Done
              </button>
            </div>
          </>
        )}
      </Dropdown>
      <SignalLevel live={live} featureKey={PARAMETER_TO_FEATURE_KEY[id]} />
    </div>
  );
});

type Props = {
  world: boolean;
  routes: Partial<Record<FeatureKey, string[]>>;
  settings: Partial<Record<SignalId, SignalSettings>>;
  morphKeys: string[];
  live: LiveValue<AudioFeatures>;
  onToggleTarget: (id: SignalId, target: string) => void;
  onClearTargets: (id: SignalId) => void;
  onToggleMode: (id: SignalId, mode: SignalToggle) => void;
};

function SignalPanel({ world, routes, settings, morphKeys, live, onToggleTarget, onClearTargets, onToggleMode }: Props) {
  const morphGroups = useMemo(() => groupMorphs(morphKeys), [morphKeys]);
  const signals: { id: SignalId; label: string }[] = world
    ? WORLD_SIGNALS
    : AUDIO_SIGNAL_IDS.map((id) => ({ id, label: AUDIO_SIGNAL_LABELS[id] }));
  return (
    <aside className="panel signalPanel" aria-label="Signal">
      <h2>Signal</h2>
      <div className="panelScroll">
        {signals.map(({ id, label }) => (
          <SignalRow
            key={id}
            id={id}
            label={label}
            targets={routes[PARAMETER_TO_FEATURE_KEY[id]] ?? NO_TARGETS}
            settings={settings[id]}
            morphGroups={morphGroups}
            live={live}
            onToggleTarget={onToggleTarget}
            onClearTargets={onClearTargets}
            onToggleMode={onToggleMode}
          />
        ))}
      </div>
    </aside>
  );
}

export default memo(SignalPanel);
