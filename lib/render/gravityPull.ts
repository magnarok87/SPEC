import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

/**
 * Press on the avatar with the mouse or one finger and drag, and the skin or cloth under the pointer comes along.
 *
 * With Shift a small spot is taken, without it a wider one. Skin tightens, bunches up and slides back. Cloth gathers in
 * folds and swings back. What cannot be taken hold of sways the whole figure like jelly instead.
 */

// ================================ DRAG: ADJUST HERE ================================
// Shift + drag takes a small spot. Drag without Shift does the same to a wider one, see WIDE.
// What is under the pointer decides which column applies.
//                                  skin    loose   tight
const FEEL = {
  radius: /* metres, size        */ [0.014, 0.052, 0.026],
  most: /*   metres, longest pull*/ [0.022, 0.080, 0.026],
  lift: /*   out from the body   */ [0.35, 0.45, 0.6],
  follow: /* speed while held    */ [32, 16, 28],
  back: /*   swings/s, let go    */ [5, 2.0, 6.0],
  damp: /*   1 = no after-swing  */ [0.3, 0.28, 0.5],
  lag: /*    s, edge trails      */ [0.05, 0.11, 0.03],
  stay: /*   share that lingers  */ [0.14, 0.05, 0.0],
  folds: /*  wrinkles, 0 = none  */ [1.0, 1.0, 1.0],
};
const WIDE = { radius: 3, most: 3, folds: 0.35, flush: 0.4, eyes: 2.2 }; // without Shift, skin: times the numbers above
const WIDE_LOOSE = { radius: 2.2, most: 2 }; // without Shift, loose garments
const WIDE_TIGHT = { radius: 1.8, most: 1.25 }; // without Shift, tight garments
// Without Shift, on skin: the joints give in too. The skin stretches first, then the body comes after.
const BODY = {
  share: 0.5, // how much of the drag the joints take, torso. 0 = the body stands still
  limb: 0.85, // the same for arms, legs and neck
  skin: 0.018, // metres the skin of arms, legs and neck can be pulled. More, and the bone inside looks broken
  head: 0.75, // how much of the drag neck and head take
  face: 0.03, // metres the skin of the head can be pulled. Eyes, teeth and tongue stay behind it
  most: 0.11, // metres the body can be moved at the grabbed point
  leg: 0.05, // the same for legs. The foot stays on the floor
  follow: 7, // how soon it comes after. Lower = heavier
  back: 1.2, // swings/s, let go
  damp: 0.4, // 1 = no after-swing
};
const EYE_HOLD = [0.012, 0.055]; // metres from the middle of an eye: still inside the first, free outside the second
const MOUTH = /teeth|tongue|nail/i; // cannot be grabbed with Shift, but follows the skin, or it would show through
const FACE = /head|lash|brow|occlusion|tear/i; // SPEC colours these itself: they are moved, and their colour is never touched
const EYES = /^eye(_|$|\.)/i; // names of the eyeballs
const FLUSH = 1.0; // skin: pale where held, red around it and for a moment after. 0 = off
const LOOSE = /dress|skirt|shirt|top|jacket|cloth/i; // names of loose garments
const TIGHT = /stocking|tape|underwear|tights|sock/i; // names of tight garments
const RIGID = /^eye(_|$|\.)|teeth|tongue|nail|sneaker|shoe/i; // not pulled with Shift, that sways the model instead
// ===================================================================================

type Kind = 0 | 1 | 2 | 3; // skin, loose, tight, rigid
const kindOf = (mesh: THREE.Object3D, material: THREE.Material): Kind => {
  const names = [material.name, mesh.name, mesh.parent?.name ?? ""];
  if (names.some((n) => RIGID.test(n))) return 3;
  if (names.some((n) => TIGHT.test(n))) return 2;
  if (names.some((n) => LOOSE.test(n))) return 1;
  return 0;
};

/** Shared by both shaders, so the light always matches the shape. `a` is the place at rest, seen from the grabbed point. */
const GRAB_PARS = /* glsl */ `
uniform vec4 uGrab; // on, radius, cloth, folds
uniform vec3 uGrabNormal;
uniform vec3 uGrabAlong;
uniform vec3 uGrabWay;
uniform vec3 uGrabLate;
uniform float uGrabMine;
uniform vec3 uGrabEyeA; // the eyes, seen from the grabbed point
uniform vec3 uGrabEyeB;
uniform float uGrabEyeEnd;
varying vec3 vGrabFrom;
float grabWeight( vec3 a ) {
  float x = dot( a, uGrabAlong );
  float q = ( dot( a, a ) - 0.35 * x * x ) / ( uGrab.y * uGrab.y ); // reaches further along the pull than across it
  // The eyeballs are not pulled, so the lids around them have to stay
  float eyes = smoothstep( ${EYE_HOLD[0].toFixed(3)}, uGrabEyeEnd, distance( a, uGrabEyeA ) ) * smoothstep( ${EYE_HOLD[0].toFixed(3)}, uGrabEyeEnd, distance( a, uGrabEyeB ) );
  return exp( 1.5 - 1.5 * sqrt( 1.0 + q ) ) * eyes;
}
// Cloth hardly stretches, so it gathers in folds that run out from the fingers, most on the side that is pulled taut
float grabFolds( vec3 a ) {
  vec3 side = cross( uGrabNormal, uGrabAlong );
  vec2 p = vec2( dot( a, uGrabAlong ), dot( a, side ) );
  float r = length( p ) / uGrab.y;
  float th = atan( p.y, p.x + 1e-6 );
  float f = 0.5 * cos( 7.0 * th + 1.0 + 0.7 * sin( 2.0 * th ) + 0.5 * r ) + 0.3 * cos( 11.0 * th + 2.3 - 0.4 * r ) + 0.2 * cos( 4.0 * th + 0.7 );
  float ridge = pow( clamp( 0.5 + 0.5 * f, 0.0, 1.0 ), 1.7 );
  return ridge * r * r * exp( 1.6 - 1.6 * r ) * mix( 0.45, 1.0, 0.5 - 0.5 * cos( th ) );
}
// Skin bunches up in front of the pull and is drawn into faint lines behind it
float grabWrinkles( vec3 a ) {
  vec3 side = cross( uGrabNormal, uGrabAlong );
  float x = dot( a, uGrabAlong ) / uGrab.y, y = dot( a, side ) / uGrab.y;
  float bend = x + 0.22 * y * y + 0.10 * sin( 3.1 * y + 1.0 ) + 0.05 * sin( 7.3 * y + 4.0 * x );
  float front = smoothstep( 0.25, 0.9, x ) * exp( - 1.1 * max( x - 0.9, 0.0 ) - 0.9 * y * y );
  float bunch = pow( 0.5 + 0.5 * sin( 11.0 * bend ), 1.6 ) * front;
  float back = smoothstep( 0.3, 1.1, - x ) * exp( - 0.9 * max( - x - 1.0, 0.0 ) - 1.2 * y * y );
  float taut = ( 0.5 + 0.5 * sin( 15.0 * y / ( 1.0 + 0.25 * abs( x ) ) + 1.3 * sin( 1.7 * x ) ) ) * back;
  return bunch + 0.3 * taut;
}
vec3 grabMove( vec3 a, vec3 n ) {
  float w = grabWeight( a );
  vec3 d = mix( uGrabWay, uGrabLate, smoothstep( 0.0, 3.0, length( a ) / uGrab.y ) ) * w;
  if ( uGrab.z < 0.5 ) {
    // Skin moves by place alone. Were it to depend on which way it faces, nostrils and lips would tear.
    d -= uGrabNormal * 0.5 * min( dot( d, uGrabNormal ), 0.0 ); // may dip a little inwards as it wobbles
    return d;
  }
  // Edges face up or inwards. They count as facing the grab, or they would hang on while the cloth beside them leaves.
  n = normalize( mix( uGrabNormal, n, smoothstep( 0.0, 0.7, dot( n, uGrabNormal ) ) ) );
  d += n * grabFolds( a ) * length( uGrabWay ) * 0.2 * uGrab.w;
  d += n * 0.22 * length( d ); // cloth clears the curves it is drawn across
  // The body is in the way: slide along it, never into it
  float into = dot( d, n );
  d += n * 0.5 * ( sqrt( into * into + 0.01 * dot( d, d ) ) - into );
  // The far side of the body stays, told by how deep it lies and not by which way it faces
  return d * ( 1.0 - smoothstep( 0.4 * uGrab.y + 0.01, 0.4 * uGrab.y + 0.11, - dot( a, uGrabNormal ) ) );
}
`;

const GRAB_VERTEX = (normals: boolean, light = false) => /* glsl */ `
vGrabFrom = vec3( 1e3 );
if ( uPullLive > 0.0 && uGrab.x > 0.0 && uGrabMine > 0.0 ) {
  vGrabFrom = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz - uGrabAt;
  #if ${normals ? 1 : 0} || defined( USE_SKINNING )
    vec3 grabN = inverseTransformDirection( normalize( transformedNormal ), viewMatrix );
  #else
    vec3 grabN = uGrabNormal;
  #endif
  vec3 grabStep = grabMove( vGrabFrom, grabN );
  mvPosition.xyz += ( viewMatrix * vec4( grabStep, 0.0 ) ).xyz;
  ${
    light
      ? `{
    vec3 gT = normalize( cross( grabN, abs( grabN.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
    vec3 gB = cross( grabN, gT );
    float gE = uGrab.y * 0.05;
    vec3 gNew = cross( gT + ( grabMove( vGrabFrom + gT * gE, grabN ) - grabStep ) / gE, gB + ( grabMove( vGrabFrom + gB * gE, grabN ) - grabStep ) / gE );
    vNormal = normalize( vNormal + ( viewMatrix * vec4( normalize( gNew + grabN * 0.15 ) - grabN, 0.0 ) ).xyz );
  }`
      : ""
  }
  gl_Position = projectionMatrix * mvPosition;
  // The body stays when cloth is pulled across it. Cloth facing the viewer counts as a little nearer and the far side as a
  // little further away, so the body never pokes out.
  if ( uGrab.z > 0.5 ) {
    float grabSide = clamp( - 4.0 * dot( ( viewMatrix * vec4( grabN, 0.0 ) ).xyz, normalize( mvPosition.xyz ) ), - 1.0, 1.0 );
    vec4 grabNear = projectionMatrix * vec4( mvPosition.xyz * ( 1.0 - grabSide * min( length( grabStep ), 0.05 ) / length( mvPosition.xyz ) ), 1.0 );
    gl_Position.z = grabNear.z / grabNear.w * gl_Position.w;
  }
}
`;

// The mesh is coarse next to a fold, so the light is worked out for every pixel
const GRAB_NORMAL = (kind: Kind) => /* glsl */ `
if ( uGrab.x > 0.0 && dot( vGrabFrom, vGrabFrom ) < 36.0 * uGrab.y * uGrab.y ) {
  vec3 gN = inverseTransformDirection( normalize( vNormal ), viewMatrix );
  vec3 gT = normalize( cross( gN, abs( gN.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
  vec3 gB = cross( gN, gT );
  float gE = uGrab.y * 0.02;
  vec3 g0 = grabMove( vGrabFrom, gN ), g1 = grabMove( vGrabFrom + gT * gE, gN ), g2 = grabMove( vGrabFrom + gB * gE, gN );
  ${
    kind === 0
      ? `if ( uGrab.z < 0.5 ) {
    float gH = length( uGrabWay ) * 0.05 * uGrab.w * smoothstep( 0.0, 0.5, dot( gN, uGrabNormal ) );
    g0 += gN * gH * grabWrinkles( vGrabFrom );
    g1 += gN * gH * grabWrinkles( vGrabFrom + gT * gE );
    g2 += gN * gH * grabWrinkles( vGrabFrom + gB * gE );
  }`
      : ""
  }
  vec3 gNew = cross( gT + ( g1 - g0 ) / gE, gB + ( g2 - g0 ) / gE );
  gNew = normalize( gNew + gN * 0.15 );
  normal = normalize( normal + faceDirection * ( viewMatrix * vec4( gNew - gN, 0.0 ) ).xyz );
}
#include <clearcoat_normal_fragment_begin>
`;

const GRAB_COLOUR = (kind: Kind) => /* glsl */ `
#include <color_fragment>
if ( uGrab.x > 0.0 && dot( vGrabFrom, vGrabFrom ) < 36.0 * uGrab.y * uGrab.y ) {
  float gHard = min( length( uGrabWay ) / uGrabMost, 1.0 );
  ${
    kind === 0
      ? `if ( uGrab.z < 0.5 ) {
    float gW = grabWeight( vGrabFrom );
    float gTip = smoothstep( 0.72, 0.98, gW );
    float gRed = smoothstep( 0.12, 0.6, gW ) * ( 1.0 - gTip * gHard ) * uGrabFlush * ${FLUSH.toFixed(2)};
    diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.03, 0.84, 0.82 ), gRed );
    diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.07, 1.06, 1.0 ), gTip * gHard * ${FLUSH.toFixed(2)} );
    diffuseColor.rgb *= 1.0 - 0.16 * gHard * uGrab.w * smoothstep( 0.3, 0.9, dot( vGrabFrom, uGrabAlong ) / uGrab.y ) * gW * ( 1.0 - min( grabWrinkles( vGrabFrom ), 1.0 ) );
  }`
      : `if ( uGrab.z > 0.5 ) {
    // Less light reaches the valleys between the folds
    float gR = length( vGrabFrom ) / uGrab.y;
    diffuseColor.rgb *= 1.0 - 0.3 * gHard * uGrab.w * smoothstep( 0.2, 0.8, gR ) * exp( - 0.6 * gR ) * ( 1.0 - min( 2.0 * grabFolds( vGrabFrom ), 1.0 ) );
  }`
  }
}
`;

// Joints from the hips outwards. The rig keeps spine and limbs in separate branches, so some joints turn two bones.
// ease: how willingly it turns. limit: radians
const JOINTS: { bones: string[]; ease: number; limit: number; hinge?: string; leg?: string[] }[] = [
  { bones: ["DEF-spine002", "spine_fk002"], ease: 0.04, limit: 0.12 },
  { bones: ["DEF-spine003", "spine_fk003"], ease: 0.05, limit: 0.12 },
  { bones: ["DEF-spine004", "ORG-spine004"], ease: 0.6, limit: 0.3 },
  { bones: ["DEF-spine006", "ORG-spine006"], ease: 0.6, limit: 0.25 },
  ...["L", "R"].flatMap((side) => [
    { bones: ["DEF-upper_arm" + side], ease: 1, limit: 0.35 },
    { bones: ["DEF-forearm" + side], ease: 0.8, limit: 0.5, hinge: "DEF-hand" + side },
    { bones: ["DEF-hand" + side], ease: 0.5, limit: 0.35 },
    { bones: ["DEF-thigh" + side], ease: 1, limit: 0.3, leg: ["DEF-shin" + side, "DEF-foot" + side] },
  ]),
];
type Joint = {
  bones: THREE.Object3D[]; ease: number; limit: number; hinge?: THREE.Object3D; leg?: THREE.Object3D[];
  now: THREE.Vector3; speed: THREE.Vector3; goal: THREE.Vector3; // turns: axis times radians
};
const placeOf = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);

const LIMB = /upper_arm|forearm|elbow|hand|palm|f_|thumb|thigh|shin|knee|foot|toe|spine00[45]$/;

/** Lets the joints give in to a pull, on top of whatever the animation does */
class Body {
  private joints: Joint[] = [];
  private chain: Joint[] = [];
  private planted = true;
  /** An arm, a leg or the neck is held */
  limb = false;
  head = false;
  private readonly skeletons = new Set<THREE.Skeleton>();
  private readonly bent = new Map<THREE.Object3D, { q: THREE.Quaternion; p: THREE.Vector3; q1: THREE.Quaternion; p1: THREE.Vector3 }>();

  attach(root: THREE.Object3D) {
    this.restore();
    const named = new Map<string, THREE.Object3D>();
    this.skeletons.clear();
    root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) this.skeletons.add((o as THREE.SkinnedMesh).skeleton);
      const name = o.name.replace(/[^\w-]/g, "");
      if (!(o as THREE.Mesh).isMesh && !named.has(name)) named.set(name, o);
    });
    this.chain = [];
    this.joints = JOINTS.flatMap((j) => {
      const bones = j.bones.map((n) => named.get(n)), hinge = j.hinge && named.get(j.hinge), leg = j.leg?.map((n) => named.get(n));
      if (bones.some((b) => !b) || (j.hinge && !hinge) || leg?.some((b) => !b)) return [];
      const zero = () => new THREE.Vector3();
      return [{ ease: j.ease, limit: j.limit, bones: bones as THREE.Object3D[], hinge: hinge || undefined, leg: leg as THREE.Object3D[] | undefined, now: zero(), speed: zero(), goal: zero() }];
    });
  }

  /** The joints between the hips and this bone will give in. Null: none */
  hold(bone: THREE.Object3D | null) {
    this.limb = !!bone && LIMB.test(bone.name);
    const above = new Set<THREE.Object3D>();
    for (let o = bone; o; o = o.parent) above.add(o);
    this.head = !this.limb && [...above].some((o) => /spine\.?006$/.test(o.name));
    this.chain = this.joints.filter((j) => j.bones.some((b) => above.has(b)));
    this.planted = !this.chain.some((j) => j.leg && above.has(j.leg[1]));
  }

  /** Takes back the bend, unless something else has written a new pose since */
  restore() {
    for (const [bone, b] of this.bent) {
      if (bone.quaternion.equals(b.q1)) bone.quaternion.copy(b.q);
      if (bone.position.equals(b.p1)) bone.position.copy(b.p);
    }
    const tops = [...this.bent.keys()];
    this.bent.clear();
    for (const o of tops) o.updateWorldMatrix(true, true);
  }

  /** `at` is the grabbed point in the pose of the animation, `way` how far the pointer is from where it took hold */
  aim(at: THREE.Vector3, way: THREE.Vector3 | null) {
    for (const j of this.joints) j.goal.set(0, 0, 0);
    if (!way || !this.chain.length) return;
    const most = this.chain.some((j) => j.leg) ? BODY.leg : BODY.most;
    const share = this.limb ? BODY.limb : this.head ? BODY.head : BODY.share, far = way.length() * share;
    if (far < 1e-6) return;
    const want = way.clone().multiplyScalar((most * Math.tanh(far / most)) / way.length());
    const arms = this.chain.map((j) => (j.bones[0].updateWorldMatrix(true, false), at.clone().sub(placeOf(j.bones[0]))));
    const all = this.chain.reduce((sum, j, i) => sum + j.ease * arms[i].lengthSq(), 0.003);
    this.chain.forEach((j, i) => {
      j.goal.crossVectors(arms[i], want).multiplyScalar(j.ease / all);
      if (j.hinge) {
        // An elbow bends one way only, and never past straight
        j.hinge.updateWorldMatrix(true, false);
        const elbow = placeOf(j.bones[0]), lower = placeOf(j.hinge).sub(elbow);
        const upper = elbow.sub(placeOf(this.chain[i - 1]?.bones[0] ?? j.bones[0].parent!));
        const axis = upper.clone().cross(lower), bend = upper.angleTo(lower);
        if (bend < 0.06) j.goal.set(0, 0, 0);
        else j.goal.copy(axis.normalize().multiplyScalar(THREE.MathUtils.clamp(j.goal.dot(axis), 0.05 - bend, j.limit)));
      }
      j.goal.clampLength(0, j.limit);
    });
  }

  /** True while anything is still bent */
  apply(dt: number, held: boolean) {
    const pull = held ? BODY.follow : 2 * Math.PI * BODY.back, brake = held ? 1 : BODY.damp;
    const steps = Math.max(1, Math.ceil(dt / 0.004)), h = dt / steps;
    let any = false;
    for (const j of this.joints) {
      for (let i = 0; i < steps; i++) {
        j.speed.addScaledVector(j.goal, h * pull * pull).addScaledVector(j.now, -h * pull * pull).multiplyScalar(Math.exp(-2 * brake * pull * h));
        j.now.addScaledVector(j.speed, h);
      }
      const angle = j.now.length();
      if (angle < 0.0004 && j.speed.length() < 0.002 && j.goal.lengthSq() === 0) {
        j.now.set(0, 0, 0);
        j.speed.set(0, 0, 0);
        continue;
      }
      any = true;
      if (angle < 1e-7) continue;
      for (const b of j.bones) b.updateWorldMatrix(true, true);
      const foot = j.leg && this.planted ? { at: placeOf(j.leg[1]), turn: j.leg[1].getWorldQuaternion(new THREE.Quaternion()) } : null;
      const pivot = placeOf(j.bones[0]);
      const turn = new THREE.Quaternion().setFromAxisAngle(j.now.clone().divideScalar(angle), angle);
      for (const b of j.bones) {
        // A bone that hangs under another one of this joint has already been turned with it
        let carried = false;
        for (let o = b.parent; o; o = o.parent) carried ||= j.bones.includes(o);
        if (!carried) this.turn(b, turn, pivot);
      }
      if (foot && j.leg) {
        const [shin, sole] = j.leg, knee = placeOf(shin);
        this.turn(shin, new THREE.Quaternion().setFromUnitVectors(placeOf(sole).sub(knee).normalize(), foot.at.clone().sub(knee).normalize()), knee);
        this.turn(sole, foot.turn.multiply(sole.getWorldQuaternion(new THREE.Quaternion()).invert()), placeOf(sole));
      }
    }
    // Eyes, teeth and tongue get the same pose as the head, also if they were made ready earlier in the frame
    if (any) for (const skeleton of this.skeletons) skeleton.update();
    return any;
  }

  /** Turns a bone with all it carries about a point in the room */
  private turn(bone: THREE.Object3D, turn: THREE.Quaternion, pivot: THREE.Vector3) {
    let b = this.bent.get(bone);
    if (!b) this.bent.set(bone, (b = { q: bone.quaternion.clone(), p: bone.position.clone(), q1: new THREE.Quaternion(), p1: new THREE.Vector3() }));
    const parent = bone.parent!, over = parent.getWorldQuaternion(new THREE.Quaternion());
    const place = placeOf(bone).sub(pivot).applyQuaternion(turn).add(pivot);
    bone.quaternion.premultiply(over.clone().invert().multiply(turn).multiply(over));
    if (place.distanceToSquared(placeOf(bone)) > 1e-14) bone.position.copy(parent.worldToLocal(place));
    b.q1.copy(bone.quaternion);
    b.p1.copy(bone.position);
    bone.updateWorldMatrix(false, true);
  }

  fade(by: number) {
    for (const j of this.joints) for (const v of [j.now, j.speed]) v.multiplyScalar(by);
  }

  clear() {
    this.restore();
    this.chain = [];
    for (const j of this.joints) for (const v of [j.now, j.speed, j.goal]) v.set(0, 0, 0);
  }
}

/** Takes hold of skin or cloth at one point of the figure and follows that point when she moves */
class Grab {
  private held = false;
  private kind: 0 | 1 | 2 = 0;
  private wide = false;
  private waited = 0;
  private calm = false;
  private face = false;
  private most = 1;
  private spot: { mesh: THREE.Mesh; index: number; bone: THREE.Object3D; bones: THREE.Object3D[]; turn: THREE.Quaternion; offset: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  readonly body = new Body();
  private readonly way = new THREE.Vector3(); // the drag as it is
  private readonly moved = new THREE.Vector3(); // how far the body had brought the spot when it was taken
  private readonly goal = new THREE.Vector3();
  private readonly speed = new THREE.Vector3();
  private readonly rest = new THREE.Vector3(); // what the skin has not given back yet
  private readonly mine = new Map<THREE.Material, { kind: Kind; inside: boolean; eye: boolean; uniform: { value: number } }>();
  private readonly uniforms = {
    uGrab: { value: new THREE.Vector4(0, 1, 0, 0) },
    uGrabAt: { value: new THREE.Vector3() },
    uGrabNormal: { value: new THREE.Vector3(0, 0, 1) },
    uGrabAlong: { value: new THREE.Vector3(1, 0, 0) },
    uGrabWay: { value: new THREE.Vector3() },
    uGrabLate: { value: new THREE.Vector3() },
    uGrabMost: { value: 1 },
    uGrabFlush: { value: 0 },
    uGrabEyeA: { value: new THREE.Vector3(1e3, 0, 0) },
    uGrabEyeB: { value: new THREE.Vector3(1e3, 0, 0) },
    uGrabEyeEnd: { value: EYE_HOLD[1] },
  };
  private readonly eyeMeshes: THREE.Mesh[] = [];
  private eyes: THREE.Vector3[] = []; // middle of each eye, in the grabbed bone

  addEyes(mesh: THREE.Mesh) {
    if (!this.eyeMeshes.includes(mesh)) this.eyeMeshes.push(mesh);
  }

  private findEyes(bone: THREE.Object3D) {
    const points: THREE.Vector3[] = [];
    for (const mesh of this.eyeMeshes) {
      mesh.updateWorldMatrix(true, false);
      const n = mesh.geometry.getAttribute("position").count;
      for (let i = 0; i < n; i++) points.push(mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
    }
    if (!points.length) return [];
    // Two heaps: left and right eye
    const far = (from: THREE.Vector3) => points.reduce((a, p) => (p.distanceToSquared(from) > a.distanceToSquared(from) ? p : a));
    const one = far(points[0]), two = far(one);
    return [one, two].map((end, i) => {
      const other = i ? one : two;
      const heap = points.filter((p) => p.distanceToSquared(end) <= p.distanceToSquared(other));
      const middle = heap.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(Math.max(1, heap.length));
      return bone.worldToLocal(middle);
    });
  }

  private placeEyes(bone: THREE.Object3D) {
    const u = this.uniforms;
    [u.uGrabEyeA.value, u.uGrabEyeB.value].forEach((out, i) => {
      if (this.eyes[i]) bone.localToWorld(out.copy(this.eyes[i])).sub(u.uGrabAt.value);
      else out.set(1e3, 0, 0);
    });
  }

  register(material: THREE.Material, kind: Kind, inside: boolean, eye: boolean) {
    const uniform = { value: 0 };
    this.mine.set(material, { kind, inside, eye, uniform });
    return { ...this.uniforms, uGrabMine: uniform };
  }

  /** Ties the point to the body where it was touched, so it is still the same place if the pull starts a little later */
  anchor(hit: Hit) {
    const { mesh, index } = hit;
    let bone: THREE.Object3D = mesh;
    const bones: THREE.Object3D[] = [];
    const skinned = mesh as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      const ids = mesh.geometry.getAttribute("skinIndex"), weights = mesh.geometry.getAttribute("skinWeight");
      let most = 0;
      for (let i = 0; i < 4; i++) {
        const w = weights.getComponent(index, i);
        if (w <= 0) continue;
        const b = skinned.skeleton.bones[ids.getComponent(index, i)];
        bones.push(b);
        if (w > most) [most, bone] = [w, b];
      }
    }
    const spot: Spot = { mesh, index, bone, bones, turn: bone.getWorldQuaternion(new THREE.Quaternion()).invert(), offset: new THREE.Vector3(), normal: hit.normal.clone() };
    spot.offset.copy(hit.at).sub(this.vertex(spot));
    return spot;
  }

  /** False when this part cannot be pulled */
  press(hit: Hit, wide: boolean): boolean {
    let kind = this.mine.get(hit.material)?.kind;
    if (kind === undefined) return false;
    if (kind === 3) {
      if (!wide && !this.eyeMeshes.includes(hit.mesh)) return false;
      kind = 0; // the skin around it is pulled
    }
    this.letLoose();
    this.kind = kind;
    this.wide = wide;
    this.calm = false;
    this.most = FEEL.most[kind] * (wide ? [WIDE, WIDE_LOOSE, WIDE_TIGHT][kind].most : 1);
    this.held = true;
    const spot = hit.spot ?? this.anchor(hit), { bone } = spot;
    this.spot = spot;
    this.body.hold(kind === 0 && wide ? bone : null);
    if (this.body.limb) this.most = Math.min(this.most, BODY.skin);
    if (this.body.head) this.most = Math.min(this.most, BODY.face);
    // She may still be swinging back from the last pull
    const seen = this.spotAt(spot).at;
    this.body.restore();
    this.moved.copy(seen).sub(this.spotAt(spot).at);
    const u = this.uniforms;
    const here = this.spotAt(spot);
    u.uGrabAt.value.copy(here.at);
    u.uGrabNormal.value.copy(spot.normal).applyQuaternion(here.turn);
    this.eyes = this.findEyes(bone);
    u.uGrabEyeEnd.value = EYE_HOLD[1] * (wide ? WIDE.eyes : 1);
    this.placeEyes(bone);
    u.uGrabMost.value = this.most;
    this.face = FACE.test(hit.material.name);
    u.uGrab.value.set(1, FEEL.radius[kind] * (wide ? [WIDE, WIDE_LOOSE, WIDE_TIGHT][kind].radius : 1), kind ? 1 : 0, FEEL.folds[kind] * (wide ? WIDE.folds : 1));
    // Garments follow the skin beneath them. The skin stays when a garment is pulled.
    for (const [material, m] of this.mine) m.uniform.value = kind === 0 ? (m.kind !== 3 || m.inside || (wide && !m.eye) ? 1 : 0) : material === hit.material ? 1 : 0;
    return true;
  }

  private vertex(s: NonNullable<Grab["spot"]>) {
    s.mesh.updateWorldMatrix(true, false);
    for (const b of s.bones) b.updateWorldMatrix(true, false);
    return s.mesh.getVertexPosition(s.index, new THREE.Vector3()).applyMatrix4(s.mesh.matrixWorld);
  }

  /** The place of the spot, taken along by its bone */
  private spotAt(s: NonNullable<Grab["spot"]>) {
    const turn = s.bone.getWorldQuaternion(new THREE.Quaternion()).multiply(s.turn);
    return { turn, at: this.vertex(s).add(s.offset.clone().applyQuaternion(turn)) };
  }

  /** `way` is how far the pointer has been dragged, in metres */
  drag(way: THREE.Vector3) {
    if (this.held) this.way.copy(way);
  }

  /** What the body does not give, the skin has to */
  private stretch(way: THREE.Vector3) {
    const n = this.uniforms.uGrabNormal.value, most = this.most;
    this.goal.copy(way).addScaledVector(n, way.length() * FEEL.lift[this.kind]);
    const far = this.goal.length();
    // Gives easily at first, then tightens
    if (far > 0) this.goal.multiplyScalar((most * Math.tanh(far / most)) / far);
  }

  /** `calm`: everything still moving fades at once, without swinging */
  release(calm = false) {
    this.held = false;
    this.calm = calm;
  }

  clear() {
    this.letLoose();
    this.body.clear();
  }

  private letLoose() {
    this.held = false;
    this.spot = null;
    for (const v of [this.way, this.goal, this.speed, this.rest, this.uniforms.uGrabWay.value, this.uniforms.uGrabLate.value]) v.set(0, 0, 0);
    this.uniforms.uGrabFlush.value = 0;
    this.uniforms.uGrab.value.x = 0;
    for (const m of this.mine.values()) m.uniform.value = 0;
  }

  /** Only notes the time. The rest happens as the frame is drawn, when animation and all else has had its say */
  update(dt: number) {
    this.waited = Math.min(0.1, this.waited + dt);
  }

  /** Right before the scene is drawn */
  begin() {
    const dt = this.waited;
    this.waited = 0;
    if (dt > 0) this.step(dt);
    else this.body.apply(0, this.held); // the same moment drawn once more
  }

  /** Right after: other code always finds the bones as it left them */
  end() {
    this.body.restore();
  }

  private step(dt: number) {
    const u = this.uniforms, s = this.spot, k = this.kind;
    this.body.restore();
    if (this.calm) {
      const fade = Math.exp(-dt / CALM);
      this.body.fade(fade);
      for (const v of [this.speed, this.rest, u.uGrabWay.value, u.uGrabLate.value]) v.multiplyScalar(fade);
      u.uGrabFlush.value *= fade;
    }
    const still = s ? this.spotAt(s).at : null;
    this.body.aim(still ?? this.moved, still && this.held ? this.way.clone().add(this.moved) : null);
    const bent = this.body.apply(dt, this.held);
    if (!s || !still) return;
    const { turn, at } = this.spotAt(s);
    if (this.held) this.stretch(this.way.clone().add(this.moved).sub(at.clone().sub(still)));
    u.uGrabAt.value.copy(at);
    u.uGrabNormal.value.copy(s.normal).applyQuaternion(turn);
    this.placeEyes(s.bone);

    const now = u.uGrabWay.value;
    if (this.held) this.rest.lerp(this.goal.clone().multiplyScalar(FEEL.stay[k]), 1 - Math.exp(-dt / 0.4));
    else this.rest.multiplyScalar(Math.exp(-dt / (k === 0 ? 0.2 : 0.45)));
    const goal = this.held ? this.goal : this.rest;
    const pull = this.held ? FEEL.follow[k] : 2 * Math.PI * FEEL.back[k];
    const brake = this.held ? 1 : FEEL.damp[k];
    const steps = Math.max(1, Math.ceil(dt / 0.002)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      for (const c of ["x", "y", "z"] as const) {
        this.speed[c] += h * (pull * pull * (goal[c] - now[c]) - 2 * brake * pull * this.speed[c]);
        now[c] += h * this.speed[c];
      }
    }
    u.uGrabLate.value.lerp(now, 1 - Math.exp(-dt / FEEL.lag[k]));

    // Direction along the surface. Kept while it swings back, or the folds would flip over.
    if (this.held) {
      const n = u.uGrabNormal.value;
      const along = now.clone().addScaledVector(n, -now.dot(n));
      if (along.length() > 0.0005) u.uGrabAlong.value.copy(along.normalize());
      else if (Math.abs(u.uGrabAlong.value.dot(n)) > 0.05) u.uGrabAlong.value.set(n.y, -n.x, 0).addScaledVector(n, 1e-4).normalize();
    }
    const hard = Math.min(1, now.length() / this.most) * (this.face ? 0 : this.wide ? WIDE.flush : 1);
    const flush = u.uGrabFlush;
    flush.value += ((this.held ? hard : 0) - flush.value) * (1 - Math.exp(-dt / (this.held ? 0.25 : 0.9)));
    if (!this.held && flush.value < 0.02 && now.length() < 0.0002 && u.uGrabLate.value.length() < 0.0002 && this.speed.length() < 0.002 && !bent) this.letLoose();
  }
}

type Hit = { depth: number; at: THREE.Vector3; mesh: THREE.Mesh; material: THREE.Material; index: number; normal: THREE.Vector3; spot?: Spot };
type Spot = { mesh: THREE.Mesh; index: number; bone: THREE.Object3D; bones: THREE.Object3D[]; turn: THREE.Quaternion; offset: THREE.Vector3; normal: THREE.Vector3 };

const SECOND_FINGER = 100; // milliseconds
const CALM = 0.06; // seconds: how fast everything settles when a second finger takes the camera
const SAMPLES = 32;
const SPEED = 1.4; // metres per second the movement travels
const REACH = 1.7; // metres covered by the samples
const STEP = REACH / SPEED / (SAMPLES - 1); // seconds between samples
const WIDTH = 0.326; // metres: half the movement is left 25 cm from the pointer. Wide on purpose, so a whole region sways together
const MOST = 0.05; // metres, however far the pointer is dragged
const SWING = 2 * Math.PI * 1.5; // the way back: one and a half swings a second

const PARS = /* glsl */ `
uniform float uPullOn;
uniform float uPullLive; // 0 in every picture but the one the viewer sees
uniform vec3 uPullAt;
uniform vec3 uPullPath[ ${SAMPLES} ]; // where the pull was: now, one step ago, two steps ago...
vec3 pullPath( float r ) {
  float s = clamp( ( sqrt( r * r + 0.01 ) - 0.1 ) * ${((SAMPLES - 1) / REACH).toFixed(4)}, 0.0, ${(SAMPLES - 1.001).toFixed(3)} );
  int i = int( s );
  float t = s - float( i );
  vec3 a = uPullPath[ max( i - 1, 0 ) ], b = uPullPath[ i ], c = uPullPath[ i + 1 ], d = uPullPath[ min( i + 2, ${SAMPLES - 1} ) ];
  vec3 p = b + 0.5 * t * ( c - a + t * ( 2.0 * a - 5.0 * b + 4.0 * c - d + t * ( 3.0 * ( b - c ) + d - a ) ) );
  float near = 1.0 + r * r * ${(1 / (WIDTH * WIDTH)).toFixed(3)};
  return p / ( near * sqrt( near ) );
}
`;

const VERTEX = (lit: boolean) => /* glsl */ `
#include <project_vertex>
if ( uPullLive > 0.0 && uPullOn > 0.0 ) {
  vec3 pullAway = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz - uPullAt;
  float pullR = length( pullAway );
  vec3 pullStep = pullPath( pullR );
  mvPosition.xyz += ( viewMatrix * vec4( pullStep, 0.0 ) ).xyz;
  gl_Position = projectionMatrix * mvPosition;
  ${
    lit
      ? `vec3 pullSlope = ( viewMatrix * vec4( ( pullPath( pullR + 0.02 ) - pullStep ) / 0.02, 0.0 ) ).xyz;
  vNormal = normalize( vNormal - ( viewMatrix * vec4( pullAway / ( pullR + 0.02 ), 0.0 ) ).xyz * dot( pullSlope, vNormal ) );`
      : ""
  }
}
`;

export class GravityPull {
  /** Where the drag wants the figure, or null when let go */
  private goal: THREE.Vector3 | null = null;
  private readonly now = new THREE.Vector3();
  private readonly speed = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly past: { time: number; at: THREE.Vector3 }[] = [];
  private time = 0;
  private readonly uniforms = {
    uPullOn: { value: 0 },
    uPullLive: { value: 0 },
    uPullAt: { value: new THREE.Vector3() },
    uPullPath: { value: Array.from({ length: SAMPLES }, () => new THREE.Vector3()) },
  };
  private readonly extended = new WeakSet<THREE.Material>();
  /** Skin and cloth under the pointer */
  readonly grab = new Grab();

  /** Call when every other change to the materials is in place */
  attach(root: THREE.Object3D, wire: THREE.Material) {
    this.grab.body.attach(root);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.__isWireOverlay) return;
      if ([mesh.name, mesh.parent?.name ?? ""].some((n) => EYES.test(n))) this.grab.addEyes(mesh);
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.extend(m, kindOf(mesh, m), [m.name, mesh.name, mesh.parent?.name ?? ""]);
    });
    this.extend(wire, 0);
  }

  private extend(material: THREE.Material, kind: Kind, names: string[] = []) {
    if (this.extended.has(material)) return;
    this.extended.add(material);
    const base = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    const lit = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
    const grab = this.grab.register(material, kind, names.some((n) => MOUTH.test(n)), names.some((n) => EYES.test(n)));
    const face = kind === 0 && names.some((n) => FACE.test(n));
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, grab);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + PARS + "uniform vec3 uGrabAt;\n" + GRAB_PARS)
        .replace("#include <project_vertex>", VERTEX(lit) + GRAB_VERTEX(lit, lit && face));
      if (lit && kind !== 3 && !face) {
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float uGrabMost, uGrabFlush;\n" + GRAB_PARS)
          .replace("#include <color_fragment>", GRAB_COLOUR(kind))
          .replace("#include <clearcoat_normal_fragment_begin>", GRAB_NORMAL(kind));
      }
    };
    material.customProgramCacheKey = () => baseKey + "-pull" + (lit ? "-lit" + (face ? "face" : kind === 0 ? 0 : kind === 3 ? 3 : 1) : "");
    material.needsUpdate = true;
  }

  private drawing = 0;
  /** Everything still moving fades at once, without swinging */
  private calm = false;
  /** Inside still() */
  quiet = false;

  /** Around everything that draws her. `seen`: this is the picture for the viewer, so skin and cloth are pulled in it */
  begin(seen: boolean) {
    if (!this.drawing++) this.grab.begin();
    const before = this.uniforms.uPullLive.value;
    this.uniforms.uPullLive.value = seen ? 1 : 0;
    return before;
  }

  end(before: number) {
    this.uniforms.uPullLive.value = before;
    if (!--this.drawing) this.grab.end();
  }

  /**
   * For helper pictures, such as the flattened head that catches the light: `draw` sees her in the pose of this frame,
   * with the joints bent, but with no skin or cloth pulled out of place.
   */
  still(draw: () => void) {
    const before = this.begin(false), quiet = this.quiet;
    this.quiet = true;
    try {
      draw();
    } finally {
      this.quiet = quiet;
      this.end(before);
    }
  }

  /** The pointer is pressed at this point */
  press(at: THREE.Vector3) {
    this.from.copy(at);
    // At rest the centre can move at once. While she still swings it glides over, or she would jump.
    if (!this.uniforms.uPullOn.value) this.uniforms.uPullAt.value.copy(at);
    this.goal = new THREE.Vector3();
    this.calm = false;
    this.uniforms.uPullOn.value = 1;
  }

  /** `way` is how far the pointer has been dragged, in metres */
  drag(way: THREE.Vector3) {
    if (!this.goal) return;
    const far = way.length();
    this.goal.copy(way).multiplyScalar(far > 0 ? (MOST * Math.tanh((0.3 * far) / MOST)) / far : 0);
  }

  release(calm = false) {
    this.goal = null;
    this.calm = calm;
    if (calm) this.grab.release(true);
  }

  clear() {
    this.grab.clear();
    this.clearPull();
  }

  private clearPull() {
    this.goal = null;
    this.now.set(0, 0, 0);
    this.speed.set(0, 0, 0);
    this.past.length = 0;
    this.uniforms.uPullOn.value = 0;
  }

  /** Once a frame. Before or after the animation makes no difference. */
  update(dt: number) {
    this.grab.update(dt);
    const { uPullOn, uPullAt, uPullPath } = this.uniforms;
    if (!uPullOn.value) return;
    // Held: follows softly without swinging. Let go: swings back and comes to rest.
    const pull = this.goal ? 9 : SWING;
    const brake = this.goal ? 0.85 : 0.2;
    const steps = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      for (const k of ["x", "y", "z"] as const) {
        this.speed[k] += h * (pull * pull * ((this.goal?.[k] ?? 0) - this.now[k]) - 2 * brake * pull * this.speed[k]);
        this.now[k] += h * this.speed[k];
      }
    }
    if (this.calm) for (const v of [this.now, this.speed, ...this.past.map((p) => p.at)]) v.multiplyScalar(Math.exp(-dt / CALM));
    uPullAt.value.lerp(this.from, 1 - Math.exp(-dt / 0.15));

    this.time += dt;
    this.past.unshift({ time: this.time, at: this.now.clone() });
    const oldest = this.time - STEP * SAMPLES;
    while (this.past.length > 2 && this.past[this.past.length - 2].time < oldest) this.past.pop();
    let most = this.speed.length() * 0.1;
    let i = 0;
    for (let s = 0; s < SAMPLES; s++) {
      const time = this.time - s * STEP;
      while (i < this.past.length && this.past[i].time > time) i++;
      const late = this.past[i], early = this.past[i - 1];
      const out = uPullPath.value[s];
      if (!late) out.set(0, 0, 0); // before the press
      else if (!early) out.copy(late.at);
      else out.lerpVectors(late.at, early.at, (time - late.time) / Math.max(1e-6, early.time - late.time));
      most = Math.max(most, out.length());
    }
    if (!this.goal && most < 0.0002) this.clearPull();
  }
}

/**
 * Presses and drags on the avatar go to the pull. Beside it, the camera works as usual.
 * Two fingers only move and zoom the camera, wherever they are.
 */
export class PullPointer {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  // Three small answers from the GPU, with bones and shapes as drawn: distance, which vertex, which way the surface faces
  private readonly picker = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    uniforms: { uAsk: { value: 0 }, uMesh: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <morphtarget_pars_vertex>
      #include <skinning_pars_vertex>
      varying vec3 vAt;
      varying float vFar;
      flat varying int vIndex;
      void main() {
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinbase_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vFar = - mvPosition.z;
        vIndex = gl_VertexID;
      }`,
    fragmentShader: /* glsl */ `
      uniform int uAsk;
      uniform float uMesh;
      varying vec3 vAt;
      varying float vFar;
      flat varying int vIndex;
      void main() {
        vec3 n = normalize( cross( dFdx( vAt ), dFdy( vAt ) ) );
        float d = clamp( vFar / 40.0, 0.0, 0.9999 ) * 256.0;
        vec3 far = vec3( floor( d ), floor( fract( d ) * 256.0 ), floor( fract( d * 256.0 ) * 256.0 ) );
        vec3 id = vec3( vIndex & 255, ( vIndex >> 8 ) & 255, ( vIndex >> 16 ) & 255 );
        gl_FragColor = vec4( uAsk == 0 ? far / 255.0 : uAsk == 1 ? id / 255.0 : n * 0.5 + 0.5, uMesh / 255.0 );
      }`,
  });
  private held: { id: number; x: number; y: number; size: number; hit: Hit; wide: boolean; from: number; pulls: boolean; grab: boolean } | null = null;
  private readonly fingers = new Set<number>();
  private readonly off = new AbortController();
  private readonly unhook: () => void;

  constructor(
    private readonly pull: GravityPull,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: OrbitControls | null,
    private readonly avatar: () => THREE.Object3D | null
  ) {
    const { onBeforeRender, onAfterRender } = scene;
    const open: number[] = [];
    const quiet = () => pull.quiet;
    const before: typeof onBeforeRender = (...a) => {
      onBeforeRender.apply(scene, a);
      // Another camera, or this one looking at a layer of its own, draws a helper picture: the unfolded head in skinBlur.ts
      const eye = a[2] as THREE.Camera;
      open.push(pull.begin(eye === camera && eye.layers.isEnabled(0) && !quiet()));
    };
    const after: typeof onAfterRender = (...a) => {
      if (open.length) pull.end(open.pop()!);
      onAfterRender.apply(scene, a);
    };
    scene.onBeforeRender = before;
    scene.onAfterRender = after;
    this.unhook = () => {
      while (open.length) pull.end(open.pop()!);
      if (scene.onBeforeRender === before) scene.onBeforeRender = onBeforeRender;
      if (scene.onAfterRender === after) scene.onAfterRender = onAfterRender;
    };
    const el = renderer.domElement;
    const signal = this.off.signal;
    // Before OrbitControls sees it
    el.addEventListener("pointerdown", (e) => {
      const touch = e.pointerType === "touch";
      if (touch && this.fingers.add(e.pointerId).size > 1) {
        this.letGo();
        pull.release(true);
        // The last finger to be lifted must not turn the camera
        if (controls) controls.touches.ONE = null;
        return;
      }
      if (e.button !== 0 || this.held) return;
      const box = el.getBoundingClientRect();
      const hit = this.pick((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
      if (!hit) return;
      pull.grab.body.apply(0, false); // as she is seen right now
      hit.spot = pull.grab.anchor(hit);
      pull.grab.body.restore();
      // One pixel of the pointer, in metres at that distance
      const size = (2 * hit.depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / camera.zoom / box.height;
      // Two fingers never land at once: with touch, wait and see if a second one comes before anything moves
      this.held = {
        id: e.pointerId, x: e.clientX, y: e.clientY, size, hit, wide: touch || !e.shiftKey,
        from: e.timeStamp + (touch ? SECOND_FINGER : 0), pulls: false, grab: false,
      };
      if (controls && touch) controls.touches.ONE = null;
      else if (controls) controls.enabled = false;
      el.style.cursor = "grabbing";
    }, { signal, capture: true });
    window.addEventListener("pointermove", (e) => {
      const h = this.held;
      if (!h || e.pointerId !== h.id || e.timeStamp < h.from) return;
      if (!h.pulls) {
        h.pulls = true;
        if (e.pointerType === "touch") [h.x, h.y] = [e.clientX, e.clientY];
        pull.grab.body.apply(0, false);
        h.grab = pull.grab.press(h.hit, h.wide);
        pull.grab.body.restore();
        if (!h.grab) pull.press(h.hit.at);
      }
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      const way = right.multiplyScalar((e.clientX - h.x) * h.size).addScaledVector(up, (h.y - e.clientY) * h.size);
      if (h.grab) pull.grab.drag(way);
      else pull.drag(way);
    }, { signal });
    const release = (e: PointerEvent) => {
      if (e.pointerId === this.held?.id) this.letGo();
      if (this.fingers.delete(e.pointerId) && !this.fingers.size && controls) controls.touches.ONE = THREE.TOUCH.ROTATE;
    };
    window.addEventListener("pointerup", release, { signal });
    window.addEventListener("pointercancel", release, { signal });
  }

  private letGo() {
    if (!this.held) return;
    if (this.held.grab) this.pull.grab.release();
    else this.pull.release();
    this.held = null;
    if (this.controls) this.controls.enabled = true;
    this.renderer.domElement.style.cursor = "";
  }

  /** Draws the one pixel under the pointer. x and y run from 0 to 1. */
  private pick(x: number, y: number): Hit | null {
    const root = this.avatar();
    if (!root) return null;
    const { renderer, scene, camera } = this;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const view = camera.view ? { ...camera.view } : null;
    const ray = new THREE.Ray(camera.position.clone(), new THREE.Vector3(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera).sub(camera.position).normalize());
    const hidden: THREE.Object3D[] = [];
    const meshes: { mesh: THREE.Mesh; material: THREE.Material; before: THREE.Object3D["onBeforeRender"]; after: THREE.Object3D["onAfterRender"] }[] = [];
    const picker = this.picker;
    root.traverse((o) => {
      if (o.userData.__isWireOverlay) {
        if (o.visible) hidden.push(o);
        return;
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes.push({ mesh, material: Array.isArray(mesh.material) ? mesh.material[0] : mesh.material, before: mesh.onBeforeRender, after: mesh.onAfterRender });
      const number = meshes.length; // 0 is "not the avatar"
      mesh.onBeforeRender = () => {
        picker.uniforms.uMesh.value = number;
        picker.uniformsNeedUpdate = true;
      };
      mesh.onAfterRender = () => {
        picker.uniforms.uMesh.value = 0;
        picker.uniformsNeedUpdate = true;
      };
    });
    for (const o of hidden) o.visible = false;
    const before = {
      target: renderer.getRenderTarget(), material: scene.overrideMaterial, background: scene.background,
      colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), shadows: renderer.shadowMap.needsUpdate,
    };
    scene.overrideMaterial = this.picker;
    scene.background = null;
    renderer.shadowMap.needsUpdate = false;
    renderer.setClearColor(0x000000, 0);
    camera.setViewOffset(size.x, size.y, Math.floor(x * size.x), Math.floor(y * size.y), 1, 1);
    renderer.setRenderTarget(this.target);
    const answers = [0, 1, 2].map((ask) => {
      picker.uniforms.uAsk.value = ask;
      picker.uniformsNeedUpdate = true;
      renderer.clear();
      renderer.render(scene, camera);
      const pixel = new Uint8Array(4);
      renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, pixel);
      return pixel;
    });
    for (const m of meshes) {
      m.mesh.onBeforeRender = m.before;
      m.mesh.onAfterRender = m.after;
    }
    renderer.setRenderTarget(before.target);
    if (view?.enabled) camera.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
    else camera.clearViewOffset();
    renderer.setClearColor(before.colour, before.alpha);
    renderer.shadowMap.needsUpdate = before.shadows;
    scene.overrideMaterial = before.material;
    scene.background = before.background;
    for (const o of hidden) o.visible = true;

    const [far, id, way] = answers;
    const found = meshes[far[3] - 1];
    if (!found) return null;
    const depth = ((far[0] + far[1] / 256 + far[2] / 65536) / 256) * 40;
    const normal = new THREE.Vector3(way[0], way[1], way[2]).multiplyScalar(2 / 255).subScalar(1).normalize();
    if (normal.dot(ray.direction) > 0) normal.negate();
    return {
      depth, normal, mesh: found.mesh, material: found.material,
      index: id[0] + id[1] * 256 + id[2] * 65536,
      at: ray.at(depth / ray.direction.dot(camera.getWorldDirection(new THREE.Vector3())), new THREE.Vector3()),
    };
  }

  dispose() {
    this.off.abort();
    this.letGo();
    if (this.fingers.size && this.controls) this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.unhook();
    this.target.dispose();
    this.picker.dispose();
  }
}
