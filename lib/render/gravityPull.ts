import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

/**
 * Mouse mode "Model": press on the avatar and drag, and gravity leans that way.
 *
 * The region around the pointer sways after it like jelly and fades out into the rest of the figure. What is further
 * away follows a little later, so a slow wave runs outwards, and it all swings back when let go.
 *
 * A point is moved by its place in the room alone, and neighbours always move almost alike. Skin, garments, eyes and
 * wireframe are therefore one surface: nothing is dented, and nothing opens up.
 */

// ============================ SHIFT + DRAG: ADJUST HERE ============================
// What is under the pointer decides which column applies.
//                                  skin    loose   tight
const FEEL = {
  radius: /* metres, size        */ [0.016, 0.060, 0.030],
  most: /*   metres, longest pull*/ [0.015, 0.070, 0.032],
  lift: /*   out from the body   */ [0.35, 0.45, 0.6],
  follow: /* speed while held    */ [32, 16, 28],
  back: /*   swings/s, let go    */ [4.5, 2.0, 6.0],
  damp: /*   1 = no after-swing  */ [0.8, 0.28, 0.5],
  lag: /*    s, edge trails      */ [0.025, 0.11, 0.03],
  stay: /*   share that lingers  */ [0.14, 0.05, 0.0],
  folds: /*  wrinkles, 0 = none  */ [1.0, 1.0, 1.0],
};
const FLUSH = 1.0; // skin: pale where held, red around it and for a moment after. 0 = off
const LOOSE = /dress|skirt|shirt|top|jacket|cloth/i; // names of loose garments
const TIGHT = /stocking|tape|underwear|tights|sock/i; // names of tight garments
const RIGID = /^eye(_|$|\.)|teeth|tongue|nail|sneaker|shoe/i; // never pulled. Shift + drag here sways the model instead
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
varying vec3 vGrabFrom;
float grabWeight( vec3 a ) {
  float x = dot( a, uGrabAlong );
  float q = ( dot( a, a ) - 0.35 * x * x ) / ( uGrab.y * uGrab.y ); // reaches further along the pull than across it
  return exp( 1.5 - 1.5 * sqrt( 1.0 + q ) );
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
  if ( uGrab.z > 0.5 ) d += n * grabFolds( a ) * length( uGrabWay ) * 0.2 * uGrab.w;
  if ( uGrab.z > 0.5 ) d += n * 0.22 * length( d ); // cloth clears the curves it is drawn across
  // The body is in the way: slide along it, never into it
  float into = dot( d, n );
  d += n * 0.5 * ( sqrt( into * into + 0.01 * dot( d, d ) ) - into );
  return d * smoothstep( -0.3, 0.4, dot( n, uGrabNormal ) );
}
`;

const GRAB_VERTEX = (normals: boolean) => /* glsl */ `
vGrabFrom = vec3( 1e3 );
if ( uGrab.x > 0.0 && uGrabMine > 0.0 ) {
  vGrabFrom = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz - uGrabAt;
  #if ${normals ? 1 : 0} || defined( USE_SKINNING )
    vec3 grabN = inverseTransformDirection( normalize( transformedNormal ), viewMatrix );
  #else
    vec3 grabN = uGrabNormal;
  #endif
  mvPosition.xyz += ( viewMatrix * vec4( grabMove( vGrabFrom, grabN ), 0.0 ) ).xyz;
  gl_Position = projectionMatrix * mvPosition;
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

/** Shift + drag: takes hold of skin or cloth at one point of the figure and follows that point when she moves */
class Grab {
  private held = false;
  private kind: 0 | 1 | 2 = 0;
  private spot: { mesh: THREE.Mesh; index: number; bone: THREE.Object3D; bones: THREE.Object3D[]; turn: THREE.Quaternion; offset: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  private readonly goal = new THREE.Vector3();
  private readonly speed = new THREE.Vector3();
  private readonly rest = new THREE.Vector3(); // what the skin has not given back yet
  private readonly mine = new Map<THREE.Material, { kind: Kind; uniform: { value: number } }>();
  private readonly uniforms = {
    uGrab: { value: new THREE.Vector4(0, 1, 0, 0) },
    uGrabAt: { value: new THREE.Vector3() },
    uGrabNormal: { value: new THREE.Vector3(0, 0, 1) },
    uGrabAlong: { value: new THREE.Vector3(1, 0, 0) },
    uGrabWay: { value: new THREE.Vector3() },
    uGrabLate: { value: new THREE.Vector3() },
    uGrabMost: { value: 1 },
    uGrabFlush: { value: 0 },
  };

  register(material: THREE.Material, kind: Kind) {
    const uniform = { value: 0 };
    this.mine.set(material, { kind, uniform });
    return { ...this.uniforms, uGrabMine: uniform };
  }

  /** False when this part cannot be pulled */
  press(hit: Hit): boolean {
    const kind = this.mine.get(hit.material)?.kind ?? 3;
    if (kind === 3) return false;
    this.clear();
    this.kind = kind;
    this.held = true;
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
    const spot = { mesh, index, bone, bones, turn: bone.getWorldQuaternion(new THREE.Quaternion()).invert(), offset: new THREE.Vector3(), normal: hit.normal.clone() };
    this.spot = spot;
    spot.offset.copy(hit.at).sub(this.vertex(spot));
    const u = this.uniforms;
    u.uGrabAt.value.copy(hit.at);
    u.uGrabNormal.value.copy(hit.normal);
    u.uGrabMost.value = FEEL.most[kind];
    u.uGrab.value.set(1, FEEL.radius[kind], kind ? 1 : 0, FEEL.folds[kind]);
    // Garments follow the skin beneath them. The skin stays when a garment is pulled.
    for (const [material, m] of this.mine) m.uniform.value = m.kind !== 3 && (kind === 0 || material === hit.material) ? 1 : 0;
    return true;
  }

  private vertex(s: NonNullable<Grab["spot"]>) {
    s.mesh.updateWorldMatrix(true, false);
    for (const b of s.bones) b.updateWorldMatrix(true, false);
    return s.mesh.getVertexPosition(s.index, new THREE.Vector3()).applyMatrix4(s.mesh.matrixWorld);
  }

  /** `way` is how far the pointer has been dragged, in metres */
  drag(way: THREE.Vector3) {
    if (!this.held) return;
    const n = this.uniforms.uGrabNormal.value, most = FEEL.most[this.kind];
    this.goal.copy(way).addScaledVector(n, way.length() * FEEL.lift[this.kind]);
    const far = this.goal.length();
    // Gives easily at first, then tightens
    if (far > 0) this.goal.multiplyScalar((most * Math.tanh(far / most)) / far);
  }

  release() {
    this.held = false;
  }

  clear() {
    this.held = false;
    this.spot = null;
    for (const v of [this.goal, this.speed, this.rest, this.uniforms.uGrabWay.value, this.uniforms.uGrabLate.value]) v.set(0, 0, 0);
    this.uniforms.uGrabFlush.value = 0;
    this.uniforms.uGrab.value.x = 0;
    for (const m of this.mine.values()) m.uniform.value = 0;
  }

  update(dt: number) {
    const u = this.uniforms, s = this.spot, k = this.kind;
    if (!s) return;
    const turn = s.bone.getWorldQuaternion(new THREE.Quaternion()).multiply(s.turn);
    u.uGrabAt.value.copy(this.vertex(s)).add(s.offset.clone().applyQuaternion(turn));
    u.uGrabNormal.value.copy(s.normal).applyQuaternion(turn);

    const now = u.uGrabWay.value;
    if (this.held) this.rest.lerp(this.goal.clone().multiplyScalar(FEEL.stay[k]), 1 - Math.exp(-dt / 0.4));
    else this.rest.multiplyScalar(Math.exp(-dt / 0.45));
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
    const hard = Math.min(1, now.length() / FEEL.most[k]);
    const flush = u.uGrabFlush;
    flush.value += ((this.held ? hard : 0) - flush.value) * (1 - Math.exp(-dt / (this.held ? 0.25 : 0.9)));
    if (!this.held && flush.value < 0.02 && now.length() < 0.0002 && u.uGrabLate.value.length() < 0.0002 && this.speed.length() < 0.002) this.clear();
  }
}

type Hit = { depth: number; at: THREE.Vector3; mesh: THREE.Mesh; material: THREE.Material; index: number; normal: THREE.Vector3 };

const SAMPLES = 32;
const SPEED = 1.4; // metres per second the movement travels
const REACH = 1.7; // metres covered by the samples
const STEP = REACH / SPEED / (SAMPLES - 1); // seconds between samples
const WIDTH = 0.326; // metres: half the movement is left 25 cm from the pointer. Wide on purpose, so a whole region sways together
const MOST = 0.05; // metres, however far the pointer is dragged
const SWING = 2 * Math.PI * 1.5; // the way back: one and a half swings a second

const PARS = /* glsl */ `
uniform float uPullOn;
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
if ( uPullOn > 0.0 ) {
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
  /** Mouse mode "Model" */
  active = false;
  /** Where the drag wants the figure, or null when let go */
  private goal: THREE.Vector3 | null = null;
  private readonly now = new THREE.Vector3();
  private readonly speed = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly past: { time: number; at: THREE.Vector3 }[] = [];
  private time = 0;
  private readonly uniforms = {
    uPullOn: { value: 0 },
    uPullAt: { value: new THREE.Vector3() },
    uPullPath: { value: Array.from({ length: SAMPLES }, () => new THREE.Vector3()) },
  };
  private readonly extended = new WeakSet<THREE.Material>();
  /** Shift + drag */
  readonly grab = new Grab();

  /** Call when every other change to the materials is in place */
  attach(root: THREE.Object3D, wire: THREE.Material) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.__isWireOverlay) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.extend(m, kindOf(mesh, m));
    });
    this.extend(wire, 0);
  }

  private extend(material: THREE.Material, kind: Kind) {
    if (this.extended.has(material)) return;
    this.extended.add(material);
    const base = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    const lit = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
    const grab = this.grab.register(material, kind);
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, grab);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + PARS + "uniform vec3 uGrabAt;\n" + GRAB_PARS)
        .replace("#include <project_vertex>", VERTEX(lit) + GRAB_VERTEX(lit));
      if (lit && kind !== 3) {
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float uGrabMost, uGrabFlush;\n" + GRAB_PARS)
          .replace("#include <color_fragment>", GRAB_COLOUR(kind))
          .replace("#include <clearcoat_normal_fragment_begin>", GRAB_NORMAL(kind));
      }
    };
    material.customProgramCacheKey = () => baseKey + "-pull" + (lit ? "-lit" + (kind === 0 ? 0 : kind === 3 ? 3 : 1) : "");
    material.needsUpdate = true;
  }

  /** The pointer is pressed at this point */
  press(at: THREE.Vector3) {
    this.from.copy(at);
    // At rest the centre can move at once. While she still swings it glides over, or she would jump.
    if (!this.uniforms.uPullOn.value) this.uniforms.uPullAt.value.copy(at);
    this.goal = new THREE.Vector3();
    this.uniforms.uPullOn.value = 1;
  }

  /** `way` is how far the pointer has been dragged, in metres */
  drag(way: THREE.Vector3) {
    if (!this.goal) return;
    const far = way.length();
    this.goal.copy(way).multiplyScalar(far > 0 ? (MOST * Math.tanh((0.3 * far) / MOST)) / far : 0);
  }

  release() {
    this.goal = null;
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

  /** Call after the animation of the frame, so a grabbed spot stays under the fingers */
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

/** Presses and drags on the avatar go to the pull. Beside it, the camera works as usual. */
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
  private held: { id: number; x: number; y: number; right: THREE.Vector3; up: THREE.Vector3; grab: boolean } | null = null;
  private readonly off = new AbortController();

  constructor(
    private readonly pull: GravityPull,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: OrbitControls | null,
    private readonly avatar: () => THREE.Object3D | null
  ) {
    const el = renderer.domElement;
    const signal = this.off.signal;
    // Before OrbitControls sees it
    el.addEventListener("pointerdown", (e) => {
      if (!pull.active || e.button !== 0 || this.held) return;
      const box = el.getBoundingClientRect();
      const hit = this.pick((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
      if (!hit) return;
      // One pixel of the pointer, in metres at that distance
      const size = (2 * hit.depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / camera.zoom / box.height;
      const m = camera.matrixWorld;
      this.held = {
        id: e.pointerId, x: e.clientX, y: e.clientY,
        right: new THREE.Vector3().setFromMatrixColumn(m, 0).multiplyScalar(size),
        up: new THREE.Vector3().setFromMatrixColumn(m, 1).multiplyScalar(-size),
        grab: e.shiftKey && pull.grab.press(hit),
      };
      if (!this.held.grab) pull.press(hit.at);
      if (this.controls) this.controls.enabled = false;
      el.style.cursor = "grabbing";
    }, { signal, capture: true });
    window.addEventListener("pointermove", (e) => {
      const h = this.held;
      if (!h || e.pointerId !== h.id) return;
      const way = h.right.clone().multiplyScalar(e.clientX - h.x).addScaledVector(h.up, e.clientY - h.y);
      if (h.grab) pull.grab.drag(way);
      else pull.drag(way);
    }, { signal });
    const release = (e: PointerEvent) => {
      if (e.pointerId === this.held?.id) this.letGo();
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
    this.target.dispose();
    this.picker.dispose();
  }
}
