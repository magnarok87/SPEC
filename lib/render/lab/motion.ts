import * as THREE from "three";
import type { LabState } from "./settings";

/**
 * How the face moves. The sound decides which shapes are asked for, exactly as today; this decides how a
 * face would do it. Values written by the audio pipeline are put back before the pipeline runs again.
 */

type Slot = { mesh: THREE.Mesh; index: number };
export type Slots = Map<string, Slot[]>;

/** Seconds to reach 63 % when a shape is asked for, and when it is let go */
const TIMING: [test: RegExp, attack: number, release: number][] = [
  [/^BODY_/, 0.02, 0.1], // the weight of the body is in the springs of body.ts
  [/blink|wide|squint|eye/i, 0.035, 0.12],
  [/brow/i, 0.06, 0.26],
  [/open|mouth_up|bite|jaw/i, 0.045, 0.13],
  [/smile|cheek|duck|mouth/i, 0.07, 0.24],
  [/ticks|head/i, 0.11, 0.38],
];
export function follow(key: string, from: number, to: number, dt: number): number {
  const t = TIMING.find(([test]) => test.test(key));
  const time = t ? (to > from ? t[1] : t[2]) : 0.09;
  return from + (to - from) * (1 - Math.exp(-dt / time));
}

/** How far a shape is driven, 0..1 of what today's profile allows. Rises quickly, so half-loud music already shows. */
const part = (x: number, max: number) => Math.pow(Math.min(1, Math.max(0, x / max)), 0.8);
const TICKS = ["HEAD_Ticks_01", "HEAD_Ticks_02", "HEAD_Ticks_03", "HEAD_Ticks_04"];
const noise = (t: number, seed: number) =>
  (Math.sin(t * 1.0 + seed) + Math.sin(t * 2.13 + seed * 1.7) * 0.6 + Math.sin(t * 4.7 + seed * 3.1) * 0.25) / 1.85;

export class FaceMotion {
  private readonly saved = new Map<string, number>();
  private readonly now = new Map<string, number>();
  private time = Math.random() * 100;
  private nextLook = 1;
  private readonly look = new THREE.Vector2();
  private readonly lookTo = new THREE.Vector2();
  private energy = 0;
  private turn: string | null = null;
  private turned = 0;
  /** Fixed randomness, so that pictures can be compared */
  still = false;
  /** No animation chosen: she only does what the sound asks for */
  resting = false;
  private life = 0;

  constructor(private readonly slots: Slots) {}

  /** Strength of a shape as drawn */
  readonly weight = (name: string): number => this.now.get(name) ?? this.read(name);

  private read(name: string): number {
    const s = this.slots.get(name)?.[0];
    return s?.mesh.morphTargetInfluences?.[s.index] ?? 0;
  }
  private write(name: string, value: number) {
    const list = this.slots.get(name);
    if (!list) return;
    if (!this.saved.has(name)) this.saved.set(name, this.read(name));
    this.now.set(name, value);
    for (const s of list) if (s.mesh.morphTargetInfluences) s.mesh.morphTargetInfluences[s.index] = value;
  }
  private add(name: string, value: number) {
    if (value !== 0) this.write(name, this.weight(name) + value);
  }

  /** Puts back what the audio pipeline wrote */
  restore() {
    for (const [name, value] of this.saved) for (const s of this.slots.get(name) ?? []) s.mesh.morphTargetInfluences![s.index] = value;
    this.saved.clear();
    this.now.clear();
  }

  apply(on: LabState, dt: number, loudness: number) {
    this.time += dt;
    if (on.expressions) this.wholeFace();
    // Comes and goes softly, so choosing REST does not make her jerk
    this.life += ((on.alive && !this.resting ? 1 : 0) - this.life) * (1 - Math.exp(-dt / 0.25));
    if (this.life < 0.002) this.life = 0;
    if (on.alive && this.life > 0) this.alive(dt, loudness, this.life);
    if (on.expressions) {
      this.oneTurn(dt);
      // A closing lid wins over a wide eye
      for (const [lid, ...wide] of [["EYE_Blink_L", "EYE_Wide", "Eyelash_Upper_Up_L"], ["EYE_Blink_R", "Eye_Wide_R", "Eyelash_Upper_Up_R"]]) {
        const shut = Math.min(1, Math.max(0, this.weight(lid)));
        if (shut > 0) for (const k of wide) if (this.weight(k) > 0) this.write(k, this.weight(k) * (1 - shut));
      }
    }
    // A turning head follows an arc, not a straight line
    for (const k of TICKS) {
      const w = this.weight(k);
      if (w > 0) this.write(`FX_${k}_Mid`, 4 * w * (1 - w));
    }
    const jaw = this.weight("FX_Jaw_Open");
    if (jaw > 0) this.write("FX_Jaw_Mid", 4 * jaw * (1 - jaw));
  }

  /** Each HEAD_Ticks shape turns the whole head. Two at once would flatten it, so one is let go before the next. */
  private oneTurn(dt: number) {
    let leader: string | null = null;
    for (const k of TICKS) if (this.read(k) > (leader ? this.read(leader) : 0.001)) leader = k;
    // Stay with the one that is showing until another is clearly stronger
    if (this.turn && leader && this.read(this.turn) > this.read(leader) - 0.12) leader = this.turn;
    const change = leader !== null && leader !== this.turn;
    if (change && this.turned < 0.03) this.turn = leader;
    const goal = this.turn && leader === this.turn ? Math.min(1, this.read(this.turn)) : 0;
    this.turned += (goal - this.turned) * (1 - Math.exp(-dt / (change ? 0.05 : 0.04)));
    if (this.turned < 0.001) this.turned = 0;
    for (const k of TICKS) if (this.slots.has(k) && (k === this.turn || this.read(k) > 0)) this.write(k, k === this.turn ? this.turned : 0);
  }

  /**
   * Each expression takes the whole face with it, and goes further than a person would: at full strength the
   * numbers are above 1, the end of the sculpted shape. Checked in pictures up to these values, alone and combined.
   */
  private wholeFace() {
    const r = (n: string) => this.read(n);
    const both = (name: string, left: number, right = left) => {
      this.add(`${name}_L`, left);
      this.add(`${name}_R`, right);
    };
    // A mouth opens with the jaw. Today only the lower lip is pulled down, up to three times its shape.
    const open = part(r("MOUTH_open"), 3);
    if (open > 0) {
      this.write("FX_Jaw_Open", 1.12 * open);
      this.write("MOUTH_open", 0.75 * open);
      this.write("Mouth_Shrug_Upper", 0.8 * open);
      both("CC_Mouth_Up_Upper", 0.7 * open);
      both("CC_Nose_Nostril_Dilate", 0.8 * open);
    }
    // A smile that reaches the eyes
    const smile = part(Math.max(r("MOUTH_Smile"), r("HEAD_Mouth_Smile_R")), 2);
    if (smile > 0) {
      this.write("MOUTH_Smile", 1.7 * smile * (1 - 0.35 * open));
      this.write("HEAD_Mouth_Smile_R", 1.62 * smile * (1 - 0.35 * open));
      both("CC_Mouth_Smile", 0.45 * smile, 0.42 * smile);
      both("CC_Mouth_Dimple", 0.35 * smile);
      both("CC_Mouth_Up_Upper", 0.75 * smile * (1 - open));
      both("CC_Mouth_Down_Lower", 0.5 * smile * (1 - open)); // shows the teeth
      this.add("Cheek_Raise_L", 0.95 * smile);
      this.add("CC_Cheek_Raise_R", 0.92 * smile);
    }
    // Today only her left eye narrows, helped by the left side of the nose
    const squint = part(r("EYE_Squint"), 1.5);
    if (squint > 0) {
      this.write("EYE_Squint", 1.45 * squint);
      this.write("CC_Eye_Squint_R", 1.4 * squint);
      this.write("Nose_Sneer_L", 0.95 * squint);
      this.write("CC_Nose_Sneer_R", 0.9 * squint);
      this.add("Cheek_Raise_L", 0.7 * squint);
      this.add("CC_Cheek_Raise_R", 0.7 * squint);
      both("CC_Brow_Compress", 0.5 * squint);
    }
    const bite = part(r("MOUTH_Bite"), 1.5); // today: her right side only
    if (bite > 0) {
      this.write("MOUTH_Bite", 1.5 * bite);
      this.write("CC_Mouth_Roll_In_Lower_L", 1.45 * bite);
      this.add("Mouth_Shrug_Upper", 0.5 * bite);
    }
    const drop = part(Math.max(r("BROW_Drop"), r("Brow_Drop_R")), 2);
    if (drop > 0) {
      this.write("BROW_Drop", 2 * drop);
      this.write("Brow_Drop_R", 1.95 * drop);
      both("CC_Brow_Compress", 1.1 * drop);
      this.add("Nose_Sneer_L", 0.4 * drop);
      this.add("CC_Nose_Sneer_R", 0.38 * drop);
    }
    for (const s of ["L", "R"]) {
      const up = Math.max(part(r(`BROW_Raise_${s}`), 2), 0.3 * open);
      if (up > 0) {
        this.write(`BROW_Raise_${s}`, 2.2 * up);
        this.add(`CC_Brow_Raise_Inner_${s}`, 1.3 * up);
      }
      const puff = part(r(`CHEEK_Puff_${s}`), 2);
      if (puff > 0) this.write(`CHEEK_Puff_${s}`, 2.5 * puff);
    }
    const wide = part(r("EYE_Wide"), 2);
    if (wide > 0) {
      for (const k of ["EYE_Wide", "Eye_Wide_R", "Eyelash_Upper_Up_L", "Eyelash_Upper_Up_R"]) this.write(k, 1.9 * wide);
      both("CC_Brow_Raise_Inner", 0.6 * wide);
      both("BROW_Raise", 0.6 * wide);
    }
    const duck = part(r("MOUTH_DuckFace"), 2.5);
    if (duck > 0) {
      // Pouting with the jaw down would push the inside of the cheeks through the skin
      const free = 1 - open;
      this.write("MOUTH_DuckFace", (0.5 + 2.3 * free) * duck);
      both("CC_Mouth_Pucker_Up", 0.45 * duck * free);
      both("CC_Mouth_Pucker_Down", 0.45 * duck * free);
    }
  }

  /** No blinks here: she only blinks when a signal in the music is connected to it. */
  private alive(dt: number, loudness: number, life: number) {
    const t = this.still ? 0 : this.time;
    this.energy += (loudness - this.energy) * (1 - Math.exp(-dt / 0.25));

    // Eyes rest on a point, then jump. They mostly come back to the viewer.
    this.nextLook -= dt;
    if (this.nextLook <= 0 && !this.still) {
      const away = Math.random() < 0.3;
      this.lookTo.set((Math.random() * 2 - 1) * (away ? 0.75 : 0.14), (Math.random() * 2 - 1) * (away ? 0.35 : 0.09));
      this.nextLook = away ? 0.35 + Math.random() * 0.8 : 0.5 + Math.random() * 2.2;
    }
    this.look.lerp(this.lookTo, 1 - Math.exp(-dt / 0.018));
    const busy = Math.max(this.read("EYE_Left"), this.read("EYE_Right"), this.read("EYE_dead"), this.read("HEAD_Ahego"));
    const free = life * (1 - Math.min(1, busy * 2));

    // The head is never quite still, and moves more with louder music
    const sway = life * (this.still ? 0 : 1) * (0.1 + 0.22 * this.energy);
    const yaw = sway * noise(t * 0.55, 1);
    const pitch = sway * 0.8 * noise(t * 0.47, 5) + 0.12 * this.energy * life * (this.still ? 0 : 1);
    this.write("FX_Head_Yaw", yaw);
    this.write("FX_Head_Pitch", pitch);
    this.write("FX_Head_Roll", sway * 0.6 * noise(t * 0.4, 9));
    // The gaze holds still while the head moves
    const x = free * (this.look.x - yaw * 0.9);
    const y = free * (this.look.y + pitch * 0.9);
    this.write("FX_Eye_X", x);
    this.write("FX_Eye_Y", y);
    // The lids go with the eyes (the shapes are made for 30 degrees)
    for (const s of ["L", "R"]) {
      if (y > 0) this.write(`CC_Eye_${s}_Look_Up`, y / 3);
      else this.write(`CC_Eye_${s}_Look_Down`, -y / 3);
      if (x > 0) this.write(`CC_Eye_${s}_Look_L`, x / 3);
      else this.write(`CC_Eye_${s}_Look_R`, -x / 3);
    }
    // No face is the same on both sides, and none is completely blank
    this.add("CC_Mouth_Dimple_L", 0.05 * life * (1 + noise(t * 0.31, 3)));
    this.add("BROW_Raise_R", 0.03 * life * (1 + noise(t * 0.23, 7)));
    this.add("CC_Nose_Nostril_Dilate_L", 0.15 * life * Math.max(0, Math.sin(t * 1.5)));
    this.add("CC_Nose_Nostril_Dilate_R", 0.15 * life * Math.max(0, Math.sin(t * 1.5)));
  }
}
