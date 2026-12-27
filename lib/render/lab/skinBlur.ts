import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/**
 * Light spreading inside skin, done in the texture of the head: the light that hits the head is
 * drawn unfolded, blurred as skin blurs it (red furthest), and read back by the skin shader.
 * It follows every expression and costs the same whatever the camera does.
 */

const SIZE = 1024;
const TAPS = 13;
const MM_PER_TEXEL = 470 / SIZE; // the head texture covers about 470 mm
const LAYER = 5;
// Measured spread of light in skin (d'Eon and Luebke, GPU Gems 3): variance in mm2 and share per colour
const PROFILE: [number, number, number, number][] = [
  [0.0064, 0.233, 0.455, 0.649], [0.0484, 0.1, 0.336, 0.344], [0.187, 0.118, 0.198, 0],
  [0.567, 0.113, 0.007, 0.007], [1.99, 0.358, 0.004, 0], [7.41, 0.078, 0, 0],
];

export class SkinScatter {
  private readonly targets = [0, 1].map(
    () => new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false })
  );
  private readonly light: THREE.WebGLRenderTarget;
  private readonly unfolded: THREE.SkinnedMesh;
  private readonly blur: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor(head: THREE.SkinnedMesh, private readonly lights: THREE.Light[]) {
    this.light = this.targets[0];
    const skin = head.material as THREE.MeshStandardMaterial;
    const mat = skin.clone();
    mat.side = THREE.DoubleSide;
    mat.envMap = null;
    mat.depthTest = mat.depthWrite = false;
    mat.onBeforeCompile = (shader, renderer) => {
      skin.onBeforeCompile.call(mat, shader, renderer);
      // This drawing makes the blurred light, so it must not read it
      shader.uniforms.uLabScatter = { value: 0 };
      shader.uniforms.uLabIrradiance = { value: null };
      shader.uniforms.uPullOn = { value: 0 }; // unfolded: moving points would tear it
      shader.vertexShader = shader.vertexShader.replace(
        "#include <project_vertex>",
        "#include <project_vertex>\ngl_Position = vec4( vMapUv * 2.0 - 1.0, 0.0, 1.0 );"
      );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"))
        .replace("#include <lights_fragment_end>", "")
        .replace("mix( vSkinThin, labSkin.r, uLabScatter )", "labSkin.r")
        .replace("#include <opaque_fragment>", "gl_FragColor = vec4( reflectedLight.directDiffuse * PI / max( material.diffuseContribution, vec3( 0.001 ) ), 1.0 );")
        // Plain light on skin: the blur does the spreading, not the shortcut of the base shader
        .replace("vec3 diffuse = saturate( ( facing + uSkinScatter ) / ( 1.0 + uSkinScatter ) );", "vec3 diffuse = vec3( saturate( min( dot( geometryNormal, lightDir ), surface + 0.1 ) ) );");
    };
    mat.customProgramCacheKey = () => skin.customProgramCacheKey() + "-unfolded";
    this.unfolded = new THREE.SkinnedMesh(head.geometry, mat);
    this.unfolded.bind(head.skeleton, head.bindMatrix);
    this.unfolded.morphTargetInfluences = head.morphTargetInfluences;
    this.unfolded.morphTargetDictionary = head.morphTargetDictionary;
    this.unfolded.frustumCulled = false;
    this.unfolded.receiveShadow = true;
    this.unfolded.userData.__isWireOverlay = true; // not a part of the avatar
    this.unfolded.layers.set(LAYER);
    head.add(this.unfolded);
    for (const l of lights) l.layers.enable(LAYER);

    const taps: THREE.Vector4[] = [];
    const reach = 3 * Math.sqrt(1.99);
    let sum = [0, 0, 0];
    for (let i = 0; i < TAPS; i++) {
      const t = (i / (TAPS - 1)) * 2 - 1;
      const mm = Math.sign(t) * t * t * reach; // denser near the middle
      const next = (x: number) => Math.sign(x) * x * x * reach;
      const width = (next(Math.min(1, t + 1 / (TAPS - 1))) - next(Math.max(-1, t - 1 / (TAPS - 1)))) || 0.1;
      const w = [0, 1, 2].map((c) => PROFILE.reduce((s, p) => {
        const v = Math.max(p[0], (MM_PER_TEXEL * 0.5) ** 2);
        return s + (p[c + 1] * Math.exp((-mm * mm) / (2 * v)) * width) / Math.sqrt(2 * Math.PI * v);
      }, 0));
      sum = sum.map((s, c) => s + w[c]);
      taps.push(new THREE.Vector4(w[0], w[1], w[2], mm / 470));
    }
    for (const t of taps) t.set(t.x / sum[0], t.y / sum[1], t.z / sum[2], t.w);
    this.blur = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tLight: { value: null }, uStep: { value: new THREE.Vector2() }, uTaps: { value: taps } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tLight; uniform vec2 uStep; uniform vec4 uTaps[ ${TAPS} ];
        void main() {
          vec3 sum = vec3( 0.0 ), share = vec3( 1e-7 ); float seen = 0.0;
          for ( int i = 0; i < ${TAPS}; i ++ ) {
            vec4 c = texture2D( tLight, vUv + uStep * uTaps[ i ].w );
            // c is mixed with the empty space beside it at the edge, so its colour already counts for less
            vec3 w = uTaps[ i ].rgb + 0.0005; // the crumb keeps the edge from turning red
            sum += c.rgb * w; share += w * c.a; seen = max( seen, c.a );
          }
          gl_FragColor = vec4( sum / share, seen > 0.0 ? 1.0 : 0.0 );
        }`,
    });
    this.quad = new FullScreenQuad(this.blur);
  }

  get texture() {
    return this.light.texture;
  }

  /** Call before the picture is drawn. Uses the shadows of the frame before: 16 ms late, not visible. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const { background } = scene;
    const layers = camera.layers.mask;
    const target = renderer.getRenderTarget();
    const colour = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const wantShadows = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    scene.background = null;
    camera.layers.set(LAYER);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.targets[0]);
    renderer.clear();
    renderer.render(scene, camera);
    for (const [from, to, x, y] of [[0, 1, 1, 0], [1, 0, 0, 1]] as const) {
      this.blur.uniforms.tLight.value = this.targets[from].texture;
      this.blur.uniforms.uStep.value.set(x, y);
      renderer.setRenderTarget(this.targets[to]);
      this.quad.render(renderer);
    }
    renderer.setRenderTarget(target);
    renderer.setClearColor(colour, alpha);
    camera.layers.mask = layers;
    scene.background = background;
    renderer.shadowMap.needsUpdate = wantShadows;
  }

  dispose() {
    this.unfolded.removeFromParent();
    (this.unfolded.material as THREE.Material).dispose();
    for (const l of this.lights) l.layers.disable(LAYER);
    for (const t of this.targets) t.dispose();
    this.blur.dispose();
    this.quad.dispose();
  }
}
