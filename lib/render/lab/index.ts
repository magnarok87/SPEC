import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { BodyMotion } from "./body";
import { extendEye, extendMouth, eyeUniforms, lidShadowMaterial, tearMaterial } from "./eyes";
import { FilmPass, portraitLens } from "./lens";
import { FaceMotion, follow, type Slots } from "./motion";
import type { LabState } from "./settings";
import { extendSkin, foldsOf, skinUniforms, WrinkleWeights } from "./skin";
import { SkinScatter } from "./skinBlur";

export type LabHost = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls | null;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  key: THREE.DirectionalLight;
  lights: Map<string, THREE.Light>;
  reflections: THREE.Texture;
};

type SpecTextures = { wrinkle: number; wrinkleArea: [number, number, number, number]; skin: number; micro: number; sclera: number };

/** One skin texture covers this many repeats of the 12 mm pore tile */
const PORE_TILES: Record<string, number> = { HEAD: 38, BODY: 60, ARM: 60, LEG: 60 };

export class RealismLab {
  state: LabState;
  /** The machine cannot keep up: leaves out the light spreading in the skin, the dearest effect */
  slow = false;
  private readonly host: LabHost;
  private readonly skin = skinUniforms();
  private readonly eye = eyeUniforms();
  private readonly weights = new WrinkleWeights();
  private readonly bounce = new THREE.HemisphereLight(0x000000, 0xffc9a8, 0);
  private readonly film: FilmPass;
  private motion: FaceMotion | null = null;
  private body: BodyMotion | null = null;
  private scatter: SkinScatter | null = null;
  private extras: THREE.Mesh[] = [];
  private tear: THREE.MeshStandardMaterial | null = null;
  private ready = false;
  private gone = false;
  private readonly keyFrom: THREE.Vector3;
  private readonly keyAt: THREE.Vector3;
  private readonly keyShadow: { reach: number; radius: number; normalBias: number; bias: number };
  private fitted = 0;

  constructor(host: LabHost, state: LabState) {
    this.host = host;
    this.state = { ...state };
    const { key } = host;
    this.keyFrom = key.position.clone();
    this.keyAt = key.target.position.clone();
    this.keyShadow = { reach: key.shadow.camera.right, radius: key.shadow.radius, normalBias: key.shadow.normalBias, bias: key.shadow.bias };
    this.skin.uLabWeights.value = this.weights.values;
    host.scene.add(this.bounce);
    this.film = new FilmPass(host.camera);
    this.film.enabled = false;
    host.composer.insertPass(this.film, 1);
  }

  /** Time-based smoothing per part of the face, or null to use today's */
  smooth(key: string, from: number, to: number, dt: number): number | null {
    return this.state.timing ? follow(key, from, to, dt) : null;
  }

  /** Call after applyRealism, once the avatar is in the scene. Does nothing with a model that lacks the maps. */
  async attach(gltf: GLTF, root: THREE.Object3D, slots: Slots) {
    this.motion = new FaceMotion(slots);
    this.body = new BodyMotion(root, slots);
    const maps = (gltf.scene.userData as { specTextures?: SpecTextures }).specTextures;
    if (!maps) {
      console.warn("[lab] This model has no skin maps; only motion, lens and light are active");
      return;
    }
    let head: THREE.SkinnedMesh | null = null;
    const seen = new Set<THREE.Material>();
    root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh || mesh.userData.__isWireOverlay) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat.name === "HEAD") head = mesh;
      if (mat.name === "EyeOcclusion" || mat.name === "TearLine") {
        mesh.material = mat.name === "TearLine" ? (this.tear = tearMaterial(this.host.reflections)) : lidShadowMaterial();
        mesh.material.name = mat.name;
        mesh.renderOrder = mat.name === "TearLine" ? 2 : 1;
        mesh.castShadow = mesh.receiveShadow = false;
        mat.dispose();
        this.extras.push(mesh);
        return;
      }
      if (seen.has(mat)) return;
      seen.add(mat);
      if (mat.name in PORE_TILES) extendSkin(mat, this.skin, mat.name === "HEAD", PORE_TILES[mat.name]);
      else if (mat.name === "EYE_R") extendEye(mat, this.eye);
      else if (/Teeth|Tongue/.test(mat.name)) extendMouth(mat, this.skin.uLabMouth);
    });

    const get = async (index: number, colour = false) => {
      const t = ((await gltf.parser.getDependency("texture", index)) as THREE.Texture).clone();
      t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    };
    const [folds, skin, micro, sclera] = await Promise.all([get(maps.wrinkle), get(maps.skin), get(maps.micro), get(maps.sclera, true)]);
    if (this.gone) return;
    this.skin.uLabWrinkles.value = folds;
    this.skin.uLabFoldArea.value.fromArray(maps.wrinkleArea);
    this.skin.uLabSkinMap.value = skin;
    this.skin.uLabMicro.value = micro;
    this.eye.uLabSclera.value = sclera;
    if (head) {
      this.scatter = new SkinScatter(head, [...this.host.lights.values(), this.bounce]);
      this.skin.uLabIrradiance.value = this.scatter.texture;
    }
    this.ready = true;
  }

  /** Before the audio pipeline writes its shapes */
  before() {
    this.motion?.restore();
  }

  /** After the audio pipeline, before drawing */
  after(dt: number, loudness: number) {
    this.motion?.apply(this.state, dt, loudness);
    this.body?.apply(this.state.body, dt);
  }

  /** Movement of chest and hips from the body moves, for Wiggle. null when there are none. */
  get carried() {
    return this.state.body ? this.body?.carried ?? null : null;
  }

  /** REST: no animation chosen. She keeps still apart from what the sound asks for. */
  setResting(resting: boolean) {
    if (this.motion) this.motion.resting = resting;
  }

  setStill(still: boolean) {
    if (this.motion) this.motion.still = still;
    if (this.body) this.body.still = still;
  }

  draw(render: () => void) {
    const { state, host, ready } = this;
    const { renderer, camera, key } = host;
    const amount = (on: boolean) => (on && ready ? 1 : 0);
    this.skin.uLabWrinkle.value = amount(state.wrinkles);
    this.skin.uLabPores.value = amount(state.pores);
    this.eye.uLabEyes.value = amount(state.eyes);
    this.skin.uLabMouth.value = amount(state.mouth);
    for (const m of this.extras) m.visible = ready && state.eyes;
    const lit = key.intensity / 1.5;
    if (this.tear) this.tear.envMapIntensity = 0.4 * lit;
    this.bounce.intensity = state.light ? 0.22 * key.intensity : 0;
    renderer.toneMapping = state.tone ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = state.tone ? 1.35 : 1;
    if (ready && state.wrinkles && this.motion) this.weights.update(foldsOf(this.motion.weight));

    const target = host.controls?.target ?? new THREE.Vector3(0, 1.4, 0);
    const focusDistance = camera.position.distanceTo(target);
    this.fitShadow(target, focusDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.max(1, camera.aspect));
    const undo = state.lens ? portraitLens(camera, target) : null;

    this.film.enabled = state.film;
    if (state.film) {
      for (const t of [host.composer.renderTarget1, host.composer.renderTarget2]) {
        if (t.depthTexture) continue;
        t.depthTexture = new THREE.DepthTexture(t.width, t.height);
        t.dispose(); // built again with the depth in it
      }
      this.film.focus = Math.max(0.1, camera.position.distanceTo(target) - 0.075); // the face is in front of the axis she turns about
    }

    const scatter = ready && state.scatter && !this.slow && key.shadow.map !== null && lit + (host.lights.get("Fill")?.intensity ?? 0) + (host.lights.get("Rim")?.intensity ?? 0) + (host.lights.get("Top")?.intensity ?? 0) > 0.002;
    this.skin.uLabScatter.value = scatter ? 1 : 0;
    if (scatter) this.scatter!.render(renderer, host.scene, camera);
    render();
    undo?.();
    this.body?.undo();
  }

  /** Close up, the whole shadow map is spent on what is seen: a tenth of a millimetre instead of over one */
  private fitShadow(target: THREE.Vector3, seen: number) {
    const { key } = this.host;
    const full = this.keyShadow.reach;
    const reach = this.state.light ? THREE.MathUtils.clamp(seen * 1.5, 0.22, full) : full;
    const cam = key.shadow.camera;
    const near = 1 - THREE.MathUtils.smoothstep(reach, 0.3, full * 0.8);
    const at = this.keyAt.clone().lerp(target, near);
    key.target.position.copy(at);
    key.position.copy(this.keyFrom).add(at).sub(this.keyAt);
    key.target.updateMatrixWorld();
    if (Math.abs(this.fitted - reach) < full * 0.002) return;
    this.fitted = reach;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.updateProjectionMatrix();
    const softer = full / reach;
    key.shadow.radius = Math.min(this.keyShadow.radius * softer, 26);
    key.shadow.normalBias = Math.max(this.keyShadow.normalBias / softer, 0.0006);
    key.shadow.bias = Math.max(this.keyShadow.bias, -0.0004);
  }

  dispose() {
    this.gone = true;
    this.scatter?.dispose();
    for (const u of Object.values(this.skin)) if (u.value instanceof THREE.Texture) u.value.dispose();
    this.eye.uLabSclera.value?.dispose();
    this.film.dispose();
    this.host.scene.remove(this.bounce);
  }
}
