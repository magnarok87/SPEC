import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

/**
 * Press on the avatar with the mouse or one finger and drag, and gravity leans that way.
 *
 * The region around the pointer sways after it like jelly and fades out into the rest of the figure. What is further
 * away follows a little later, so a slow wave runs outwards, and it all swings back when let go.
 *
 * A point is moved by its place in the room alone, and neighbours always move almost alike. Skin, garments, eyes and
 * wireframe are therefore one surface: nothing is dented, and nothing opens up.
 */

const SAMPLES = 32;
const SPEED = 1.4; // metres per second the movement travels
const REACH = 1.7; // metres covered by the samples
const STEP = REACH / SPEED / (SAMPLES - 1); // seconds between samples
const WIDTH = 0.326; // metres: half the movement is left 25 cm from the pointer. Wide on purpose, so a whole region sways together
const MOST = 0.05; // metres, however far the pointer is dragged
const SECOND_FINGER = 100; // milliseconds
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
  /** Where the drag wants the figure, or null when let go */
  private goal: THREE.Vector3 | null = null;
  /** Everything still moving fades at once, without swinging */
  private calm = false;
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

  /** Call when every other change to the materials is in place */
  attach(root: THREE.Object3D, wire: THREE.Material) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.__isWireOverlay) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) this.extend(m);
    });
    this.extend(wire);
  }

  private extend(material: THREE.Material) {
    if (this.extended.has(material)) return;
    this.extended.add(material);
    const base = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    const lit = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + PARS)
        .replace("#include <project_vertex>", VERTEX(lit));
    };
    material.customProgramCacheKey = () => baseKey + "-pull" + (lit ? "-lit" : "");
    material.needsUpdate = true;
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
  }

  clear() {
    this.goal = null;
    this.now.set(0, 0, 0);
    this.speed.set(0, 0, 0);
    this.past.length = 0;
    this.uniforms.uPullOn.value = 0;
  }

  update(dt: number) {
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
    if (this.calm) for (const v of [this.now, this.speed, ...this.past.map((p) => p.at)]) v.multiplyScalar(Math.exp(-dt / 0.06));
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
    if (!this.goal && most < 0.0002) this.clear();
  }
}

/**
 * Presses and drags on the avatar go to the pull. Beside it, the camera works as usual.
 * Two fingers only move and zoom the camera, wherever they are.
 */
export class PullPointer {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private readonly picker = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, blending: THREE.NoBlending });
  private held: { id: number; x: number; y: number; size: number; at: THREE.Vector3; from: number; pulls: boolean } | null = null;
  private readonly fingers = new Set<number>();
  private readonly off = new AbortController();

  constructor(
    private readonly pull: GravityPull,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: OrbitControls | null,
    private readonly avatar: () => THREE.Object3D | null
  ) {
    // Writes the distance to the camera, so the GPU finds the point with bones and shapes as drawn
    this.picker.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vFar;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvFar = - mvPosition.z;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vFar;").replace(
        "#include <dithering_fragment>",
        `float d = clamp( vFar / 40.0, 0.0, 0.9999 ) * 256.0;
        gl_FragColor = vec4( floor( d ) / 255.0, floor( fract( d ) * 256.0 ) / 255.0, 0.0, 1.0 );`
      );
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
      // One pixel of the pointer, in metres at that distance
      const size = (2 * hit.depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / camera.zoom / box.height;
      // Two fingers never land at once: with touch, wait and see if a second one comes before anything moves
      this.held = { id: e.pointerId, x: e.clientX, y: e.clientY, size, at: hit.at, from: e.timeStamp + (touch ? SECOND_FINGER : 0), pulls: false };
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
        pull.press(h.at);
      }
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      pull.drag(right.multiplyScalar((e.clientX - h.x) * h.size).addScaledVector(up, (h.y - e.clientY) * h.size));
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
    this.held = null;
    this.pull.release();
    if (this.controls) this.controls.enabled = true;
    this.renderer.domElement.style.cursor = "";
  }

  /** Draws the one pixel under the pointer. x and y run from 0 to 1. */
  private pick(x: number, y: number) {
    const root = this.avatar();
    if (!root) return null;
    const { renderer, scene, camera } = this;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const view = camera.view ? { ...camera.view } : null;
    const ray = new THREE.Ray(camera.position.clone(), new THREE.Vector3(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera).sub(camera.position).normalize());
    const hidden: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.userData.__isWireOverlay && o.visible) hidden.push(o);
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
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(before.target);
    if (view?.enabled) camera.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
    else camera.clearViewOffset();
    renderer.setClearColor(before.colour, before.alpha);
    renderer.shadowMap.needsUpdate = before.shadows;
    scene.overrideMaterial = before.material;
    scene.background = before.background;
    for (const o of hidden) o.visible = true;

    const pixel = new Uint8Array(4);
    renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, pixel);
    if (pixel[3] < 128) return null;
    const depth = ((pixel[0] + pixel[1] / 256) / 256) * 40;
    return { depth, at: ray.at(depth / ray.direction.dot(camera.getWorldDirection(new THREE.Vector3())), new THREE.Vector3()) };
  }

  dispose() {
    this.off.abort();
    this.letGo();
    this.target.dispose();
    this.picker.dispose();
  }
}
