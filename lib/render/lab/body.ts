import * as THREE from "three";
import { BODY_MOVES, type BodyMove } from "./settings";
import type { Slots } from "./motion";

/**
 * Body moves that music can be connected to, like the shapes of the face. The audio pipeline sees them as
 * ordinary shapes (0..1), so INV, HIG, ART, Loop and Random work the same way.
 *
 * They are laid on top of whatever the skeleton is doing, REST or an animation: just before drawing, the
 * finished place of every skin bone is moved, and nothing is written back. The next frame starts clean.
 * The feet stay where the animation put them; the knees bend to make room.
 */

/** These swing the other way for each new hit */
const SIDEWAYS = new Set<BodyMove>(["Hips", "Step", "Twist", "Lean", "Arms_pump", "Head_tilt"]);

/** A slightly loose spring: quick to start, a little past the goal, then rest */
class Spring {
  at = 0;
  private speed = 0;
  step(goal: number, dt: number, stiff: number) {
    for (let left = dt; left > 1e-5; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.speed += (stiff * stiff * (goal - this.at) - 1.4 * stiff * this.speed) * h;
      this.at += this.speed * h;
    }
    if (goal === 0 && Math.abs(this.at) < 1e-3 && Math.abs(this.speed) < 1e-2) this.at = this.speed = 0;
  }
  put(value: number) {
    this.at = value;
    this.speed = 0;
  }
}

type Side = { hip: THREE.Object3D; knee: THREE.Object3D; ankle: THREE.Object3D; shoulder: THREE.Object3D; arm: THREE.Object3D; elbow: THREE.Object3D; wrist: THREE.Object3D };
type Part =
  | "spine0" | "spine1" | "spine2" | "spine3" | "spine4" | "spine5" | "spine6"
  | `${"thigh" | "kneecap" | "shin" | "foot" | "shoulder" | "arm" | "elbow" | "forearm"}${"L" | "R"}`;

/** Which piece of the body a skin bone belongs to. Names as three.js writes them, without dots. */
function partOf(name: string): Part | null {
  if (/^(but_|DEF-pelvis)/.test(name)) return "spine0";
  if (/^(breast|DEF-breast)/.test(name)) return "spine3";
  if (!name.startsWith("DEF-")) return null;
  const spine = name.match(/^DEF-spine(?:00(\d))?$/);
  if (spine) return `spine${spine[1] ?? 0}` as Part;
  const limb = name.match(/^DEF-(thigh|knee_share|shin|foot|toe|shoulder|upper_arm|elbow_share|forearm|hand|f_|thumb).*?([LR])\d*$/);
  if (!limb) return "spine6"; // the rest is the face
  const part = { thigh: "thigh", knee_share: "kneecap", shin: "shin", foot: "foot", toe: "foot", shoulder: "shoulder", upper_arm: "arm", elbow_share: "elbow" }[limb[1]] ?? "forearm";
  return `${part}${limb[2]}` as Part;
}

const V = () => new THREE.Vector3();
const place = (b: THREE.Object3D) => V().setFromMatrixPosition(b.matrixWorld);
/** Turn by `q`, and take the point `from` to `to` */
const rigid = (q: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3) =>
  new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(to.clone().sub(from.clone().applyQuaternion(q)));
const NONE = new THREE.Quaternion();

export class BodyMotion {
  private readonly amounts = BODY_MOVES.map(() => 0);
  private readonly springs = new Map<BodyMove, Spring>();
  private readonly held = BODY_MOVES.map(() => 0);
  private readonly swing = new Map<BodyMove, { side: number; low: number; since: number }>();
  /** The wave travels up: the chest and head get it a little later */
  private readonly past: { t: number; v: number }[] = [];
  private time = 0;
  private readonly bones: { bone: THREE.Object3D; part: Part }[] = [];
  private readonly spine: THREE.Object3D[] = [];
  private readonly sides: Record<"L" | "R", Side> | null = null;
  private moved = false;
  /** How far the moves have taken chest and hips, for the wiggle of the soft parts */
  readonly carried = { chest: new THREE.Vector3(), hips: new THREE.Vector3() };
  private readonly soft: { chest: THREE.Object3D[]; hips: THREE.Object3D[] } = { chest: [], hips: [] };
  /** Always the same side and no swinging, so that pictures can be compared */
  still = false;

  constructor(root: THREE.Object3D, slots: Slots) {
    const named = new Map<string, THREE.Object3D>();
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) return;
      named.set(o.name, o); // a joint that carries no skin is a plain Object3D
      const part = partOf(o.name);
      if (part) this.bones.push({ bone: o, part });
    });
    for (let i = 0; i < 7; i++) this.spine.push(named.get(i ? `DEF-spine00${i}` : "DEF-spine")!);
    const side = (s: string): Side => ({
      hip: named.get(`DEF-thigh${s}`)!, knee: named.get(`DEF-shin${s}`)!, ankle: named.get(`DEF-foot${s}`)!,
      shoulder: named.get(`DEF-shoulder${s}`)!, arm: named.get(`DEF-upper_arm${s}`)!, elbow: named.get(`DEF-forearm${s}`)!, wrist: named.get(`DEF-hand${s}`)!,
    });
    const sides = { L: side("L"), R: side("R") };
    if ([...this.spine, ...Object.values(sides.L), ...Object.values(sides.R)].some((b) => !b)) {
      console.warn("[lab] This skeleton is not the one the body moves are made for");
      return;
    }
    this.sides = sides;
    for (const s of ["L", "R"]) if (named.has(`breast${s}`)) this.soft.chest.push(named.get(`breast${s}`)!);
    for (const s of ["left", "right"]) if (named.has(`but_${s}`)) this.soft.hips.push(named.get(`but_${s}`)!);
    // To the audio pipeline a move is a shape on a mesh that is never drawn
    const stand = { name: "Body moves", uuid: "body-moves", morphTargetInfluences: this.amounts } as unknown as THREE.Mesh;
    BODY_MOVES.forEach((move, index) => {
      slots.set(`BODY_${move}`, [{ mesh: stand, index }]);
      this.springs.set(move, new Spring());
      if (SIDEWAYS.has(move)) this.swing.set(move, { side: 1, low: 0, since: 1 });
    });
  }

  /** Reads the sound and moves the bones. Call undo() when the frame is drawn. */
  apply(on: boolean, dt: number) {
    if (!this.sides) return;
    this.time += dt;
    let busy = 0;
    BODY_MOVES.forEach((move, i) => {
      const value = on ? THREE.MathUtils.clamp(this.amounts[i], 0, 1) : 0;
      const spring = this.springs.get(move)!;
      const swing = this.swing.get(move);
      if (swing && !this.still) {
        // A new hit: the sound has dropped and rises again
        swing.since += dt;
        swing.low = Math.min(swing.low, value);
        if (value > swing.low + 0.16 && swing.since > 0.2) {
          swing.side = -swing.side;
          swing.since = 0;
          swing.low = value;
        } else if (swing.since < 0.2) swing.low = value;
      }
      // A body is slower than a face: a short hit is held, long enough for the move to be carried out
      this.held[i] = this.still ? value : Math.max(value, this.held[i] * Math.exp(-dt / (swing ? 0.45 : 0.16)));
      if (this.held[i] < 0.002) this.held[i] = 0;
      const goal = this.held[i] * (swing && !this.still ? swing.side : 1);
      if (this.still) spring.put(goal);
      else spring.step(goal, dt, swing ? 20 : 27);
      busy = Math.max(busy, Math.abs(spring.at));
    });
    const wave = this.springs.get("Wave")!.at;
    this.past.push({ t: this.time, v: wave });
    while (this.past.length > 1 && this.past[1].t < this.time - 0.3) this.past.shift();
    if (this.past.some((p) => Math.abs(p.v) > 1e-3)) busy = Math.max(busy, 0.01);
    this.carried.chest.set(0, 0, 0);
    this.carried.hips.set(0, 0, 0);
    if (busy > 0) this.pose(busy);
  }

  /** Lets the skeleton decide over its bones again */
  undo() {
    if (!this.moved) return;
    this.moved = false;
    for (const { bone } of this.bones) bone.matrixWorldAutoUpdate = true;
  }

  private ago(seconds: number): number {
    if (this.still) return this.past[this.past.length - 1].v;
    const t = this.time - seconds;
    let i = this.past.length - 1;
    while (i > 0 && this.past[i].t > t) i--;
    return this.past[i].v;
  }

  private pose(busy: number) {
    const v = (move: BodyMove) => this.springs.get(move)!.at;
    const [bounce, hips, step, twist, lean, chest, shrug, armsUp, pump, nod, tilt] = (
      ["Bounce", "Hips", "Step", "Twist", "Lean", "Chest_pop", "Shoulders", "Arms_up", "Arms_pump", "Nod", "Head_tilt"] as const
    ).map(v);
    const wave = [0, 0.09, 0.18].map((s) => this.ago(s));
    const sides = this.sides!;

    // Her own directions: x to her left, y up, z forward. `unit` is one metre on her.
    const hipL = place(sides.L.hip), hipR = place(sides.R.hip);
    const Y = new THREE.Vector3(0, 1, 0);
    const X = hipL.clone().sub(hipR).setY(0).normalize();
    const Z = V().crossVectors(X, Y);
    const unit = (hipL.distanceTo(place(sides.L.knee)) + place(sides.L.knee).distanceTo(place(sides.L.ankle))) / 0.848;
    const turn = (x: number, y: number, z: number) =>
      new THREE.Quaternion().setFromAxisAngle(Y, y)
        .multiply(new THREE.Quaternion().setFromAxisAngle(X, x))
        .multiply(new THREE.Quaternion().setFromAxisAngle(Z, z));
    const dir = (x: number, y: number, z: number) => V().addScaledVector(X, x).addScaledVector(Y, y).addScaledVector(Z, z).normalize();

    const now = {} as Record<Part, THREE.Matrix4>;

    // Hips
    const centre = hipL.clone().add(hipR).multiplyScalar(0.5);
    const shift = V()
      .addScaledVector(X, unit * (0.1 * hips - 0.045 * step))
      .addScaledVector(Y, -unit * Math.min(0.2, Math.max(0, 0.14 * bounce + 0.025 * Math.abs(hips) + 0.02 * Math.abs(step) + 0.04 * wave[0])))
      .addScaledVector(Z, unit * (0.055 * wave[0] - 0.035 * bounce - 0.02 * chest));
    const hipTurn = turn(0.1 * bounce - 0.24 * wave[0], -0.14 * twist, 0.18 * hips - 0.05 * step);

    // The feet stay on the floor. If the hips go too far, they come down a little instead of lifting a foot.
    const legs = (["L", "R"] as const).map((s) => {
      const { hip, knee, ankle } = sides[s];
      const h = place(hip), k = place(knee), a = place(ankle);
      const lift = Math.max(0, s === "L" ? step : -step);
      const to = a.clone().addScaledVector(Y, unit * 0.24 * lift).addScaledVector(Z, unit * 0.1 * lift);
      const long = [h.distanceTo(k), k.distanceTo(a)];
      return { s, h, k, a, to, lift, long, reach: Math.max((long[0] + long[1]) * 0.997, h.distanceTo(a)) };
    });
    let down = 0;
    for (const { h, to, reach } of legs) {
      const at = h.clone().sub(centre).applyQuaternion(hipTurn).add(centre).add(shift);
      const flat = Math.hypot(at.x - to.x, at.z - to.z);
      down = Math.max(down, at.y - to.y - Math.sqrt(Math.max(0, reach * reach - flat * flat)));
    }
    shift.y -= Math.min(down, 0.12 * unit);
    now.spine0 = rigid(hipTurn, centre, centre.clone().add(shift));

    // Back, neck and head: each joint adds its share to the one below
    const share = [0, 0.3, 0.3, 0.4, 0.25, 0.3, 0.45];
    const back = [0, 0.36 * chest + 0.2 * wave[1], -0.12 * chest - 0.03 * wave[1], -0.66 * chest - 0.32 * wave[1] + 0.2 * wave[2]];
    const total = new THREE.Quaternion().copy(hipTurn);
    for (let i = 1; i < 7; i++) {
      const k = share[i];
      const own = i < 4
        ? turn(back[i] - 0.05 * k * bounce, k * 0.78 * twist, k * (-0.18 * hips + 0.05 * step - 0.44 * lean))
        : turn(k * (0.42 * chest + 0.56 * nod + 0.3 * wave[1] - 0.42 * wave[2]), -k * 0.42 * twist, k * (0.16 * lean - 0.46 * tilt));
      const joint = place(this.spine[i]);
      const below = now[`spine${i - 1}` as Part];
      total.premultiply(own);
      now[`spine${i}` as Part] = rigid(total, joint, joint.clone().applyMatrix4(below));
    }
    const chestTurn = new THREE.Quaternion().setFromRotationMatrix(now.spine3);

    for (const s of ["L", "R"] as const) {
      const out = s === "L" ? 1 : -1;
      const { shoulder, arm, elbow, wrist } = sides[s];
      const c = place(shoulder), a = place(arm), e = place(elbow);
      const up = THREE.MathUtils.clamp(armsUp, 0, 1.08);
      const beat = Math.max(0, pump * out) + 0.4 * Math.max(0, -pump * out);

      const collar = turn(0, 0, out * (0.56 * shrug + 0.3 * up)).multiply(chestTurn);
      now[`shoulder${s}`] = rigid(collar, c, c.clone().applyMatrix4(now.spine3).addScaledVector(Y, unit * 0.02 * shrug));
      const root = a.clone().applyMatrix4(now[`shoulder${s}`]);

      // Arms hang: they do not follow a leaning chest into the body, and leave room for the thighs
      const inward = lean * out > 0 ? 1 : 0.4;
      const upper = turn(0, 0, 0.44 * inward * lean + out * (0.14 * Math.abs(bounce) + 0.12 * Math.abs(hips) + 0.05 * shrug)).multiply(chestTurn);
      const lower = upper.clone();
      const was = e.clone().sub(a).normalize();
      const wasLower = place(wrist).sub(e).normalize();
      const aim = (q: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3, amount: number) =>
        q.premultiply(NONE.clone().slerp(new THREE.Quaternion().setFromUnitVectors(from.clone().applyQuaternion(q).normalize(), to), Math.min(1, amount)));
      const reachFor = (upperTo: THREE.Vector3, lowerTo: THREE.Vector3, amount: number) => {
        if (amount <= 0) return;
        const before = upper.clone().invert();
        aim(upper, was, upperTo.applyQuaternion(chestTurn), amount);
        lower.premultiply(before).premultiply(upper); // the forearm comes along
        aim(lower, wasLower, lowerTo.applyQuaternion(chestTurn), amount);
      };
      reachFor(dir(out * 0.3, -0.86, -0.38), dir(out * 0.06, 0.62, 0.78), beat);
      reachFor(dir(out * 0.66, 0.72, 0.16), dir(out * -0.1, 0.97, 0.2), up);

      now[`arm${s}`] = rigid(upper, a, root);
      const bend = e.clone().applyMatrix4(now[`arm${s}`]);
      now[`forearm${s}`] = rigid(lower, e, bend);
      now[`elbow${s}`] = rigid(upper.clone().slerp(lower, 0.5), e, bend);
    }

    for (const { s, h, k, a, to, lift, long, reach } of legs) {
      const hip = h.clone().applyMatrix4(now.spine0);
      const line = a.clone().sub(h).normalize();
      const outward = s === "L" ? 0.2 : -0.2;
      // The way the knee already points, with a little forward for legs that are straight
      const pole = k.clone().sub(h).addScaledVector(line, -k.clone().sub(h).dot(line))
        .addScaledVector(Z, 0.07 * unit * Math.min(1, busy * 5))
        .addScaledVector(X, 0.07 * unit * outward * Math.min(1, busy * 5))
        .normalize();
      const span = Math.min(hip.distanceTo(to), reach);
      const aim = to.clone().sub(hip).normalize();
      const along = (long[0] ** 2 - long[1] ** 2 + span ** 2) / (2 * span);
      const high = Math.sqrt(Math.max(0, long[0] ** 2 - along ** 2));
      const side = pole.clone().addScaledVector(aim, -pole.dot(aim)).normalize();
      const knee = hip.clone().addScaledVector(aim, along).addScaledVector(side, high);
      const ankle = hip.clone().addScaledVector(aim, span);
      const hingeWas = V().crossVectors(line, pole).normalize();
      const hinge = V().crossVectors(aim, pole).normalize();
      const frame = (d: THREE.Vector3, n: THREE.Vector3) => {
        const n2 = n.clone().addScaledVector(d, -n.dot(d)).normalize();
        return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d, n2, V().crossVectors(d, n2)));
      };
      const swing = (from: THREE.Vector3, goal: THREE.Vector3) => frame(goal.normalize(), hinge).multiply(frame(from.normalize(), hingeWas).invert());
      const thigh = swing(k.clone().sub(h), knee.clone().sub(hip));
      const shin = swing(a.clone().sub(k), ankle.clone().sub(knee));
      now[`thigh${s}`] = rigid(thigh, h, hip);
      now[`shin${s}`] = rigid(shin, k, knee);
      now[`kneecap${s}`] = rigid(thigh.clone().slerp(shin, 0.5), k, knee);
      now[`foot${s}`] = rigid(turn(0.45 * lift, 0, 0), a, ankle);
    }

    for (const [where, part] of [["chest", "spine3"], ["hips", "spine0"]] as const) {
      const from = V();
      for (const b of this.soft[where]) from.add(place(b));
      if (!this.soft[where].length) continue;
      from.divideScalar(this.soft[where].length);
      this.carried[where].copy(from).applyMatrix4(now[part]).sub(from);
    }

    for (const { bone, part } of this.bones) {
      bone.matrixWorld.premultiply(now[part]);
      bone.matrixWorldAutoUpdate = false; // until the frame is drawn
    }
    this.moved = true;
  }
}
