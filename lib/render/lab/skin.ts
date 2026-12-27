import * as THREE from "three";

/**
 * Additions to the skin shader in realism.ts. That shader stays the base: these wrap its
 * onBeforeCompile, so switching everything off gives today's picture.
 */

const WEIGHT_ROWS = 32;

/** One value per height in the face, first her right side, then her left: xyz = strength of the three sets of folds */
export class WrinkleWeights {
  readonly values = Array.from({ length: 2 * WEIGHT_ROWS }, () => new THREE.Vector3());

  // Heights (v in the head texture) where each kind of fold is painted, per set
  private static readonly ZONES: [set: 0 | 1 | 2, from: number, to: number, key: FoldKey][] = [
    [0, 0.17, 0.345, "forehead"], [0, 0.355, 0.42, "lid"], [0, 0.45, 0.545, "purse"], [0, 0.545, 0.605, "chin"], [0, 0.605, 0.82, "underChin"],
    [1, 0.25, 0.355, "frown"], [1, 0.355, 0.405, "noseBridge"], [1, 0.405, 0.53, "smileLine"], [1, 0.53, 0.615, "mouthCorner"], [1, 0.615, 0.92, "neck"],
    [2, 0.19, 0.335, "innerBrow"], [2, 0.335, 0.435, "crowsFeet"], [2, 0.44, 0.54, "cheek"],
  ];

  update(folds: Folds) {
    for (const v of this.values) v.set(0, 0, 0);
    for (const [set, from, to, key] of WrinkleWeights.ZONES) {
      const [right, left] = folds[key];
      if (right <= 0 && left <= 0) continue;
      for (let row = Math.floor(from * WEIGHT_ROWS); row <= Math.ceil(to * WEIGHT_ROWS); row++) {
        const v = (row + 0.5) / WEIGHT_ROWS;
        const edge = THREE.MathUtils.smoothstep(v, from - 0.02, from + 0.02) * (1 - THREE.MathUtils.smoothstep(v, to - 0.02, to + 0.02));
        const a = this.values[row];
        const b = this.values[row + WEIGHT_ROWS];
        a.setComponent(set, Math.max(a.getComponent(set), right * edge));
        b.setComponent(set, Math.max(b.getComponent(set), left * edge));
      }
    }
  }
}

export type FoldKey =
  | "forehead" | "lid" | "purse" | "chin" | "underChin" | "frown" | "noseBridge" | "smileLine"
  | "mouthCorner" | "neck" | "innerBrow" | "crowsFeet" | "cheek";
/** Strength 0..1 on her right and left side */
export type Folds = Record<FoldKey, [number, number]>;

/** Reads an expression as folds. `w` gives the strength of a shape by today's name or the source name. */
export function foldsOf(w: (name: string) => number): Folds {
  const c = (x: number) => Math.min(1.1, Math.max(0, x));
  const side = (f: (s: "L" | "R") => number): [number, number] => [c(f("R")), c(f("L"))];
  const up = (s: string) => w(`BROW_Raise_${s}`);
  const inner = (s: string) => w(`CC_Brow_Raise_Inner_${s}`);
  const drop = (s: string) => (s === "L" ? w("BROW_Drop") : w("Brow_Drop_R"));
  const press = (s: string) => w(`CC_Brow_Compress_${s}`);
  const sneer = (s: string) => (s === "L" ? w("Nose_Sneer_L") : w("CC_Nose_Sneer_R"));
  const smile = (s: string) => Math.max(s === "L" ? w("MOUTH_Smile") : w("HEAD_Mouth_Smile_R"), w(`CC_Mouth_Smile_${s}`));
  const squint = (s: string) => (s === "L" ? w("EYE_Squint") : w("CC_Eye_Squint_R"));
  const cheek = (s: string) => (s === "L" ? w("Cheek_Raise_L") : w("CC_Cheek_Raise_R"));
  const pucker = (s: string) => Math.max(w(`CC_Mouth_Pucker_Up_${s}`), 0.7 * w("MOUTH_DuckFace"));
  const jaw = w("FX_Jaw_Open");
  return {
    forehead: side((s) => 0.95 * up(s) + 0.4 * inner(s) - 0.5 * drop(s)),
    innerBrow: side((s) => inner(s) + 0.25 * up(s)),
    frown: side((s) => 0.85 * drop(s) + 0.7 * press(s) + 0.3 * sneer(s) - 0.5 * up(s)),
    noseBridge: side((s) => 0.9 * sneer(s) + 0.3 * drop(s)),
    lid: side((s) => w(`EYE_Blink_${s}`)),
    crowsFeet: side((s) => 0.8 * squint(s) + 0.6 * cheek(s) + 0.45 * smile(s)),
    cheek: side((s) => 0.7 * smile(s) + 0.5 * cheek(s)),
    smileLine: side((s) => 0.8 * smile(s) + 0.5 * sneer(s) + 0.5 * w(`CC_Mouth_Up_Upper_${s}`) + 0.3 * w("Mouth_Shrug_Upper")),
    mouthCorner: side((s) => 0.7 * smile(s) + 0.7 * w(`CC_Mouth_Dimple_${s}`) + 0.6 * w(`CC_Mouth_Stretch_${s}`)),
    purse: side((s) => pucker(s) + 0.5 * w(`CC_Mouth_Funnel_Up_${s}`)),
    chin: side((s) => 0.8 * w("CC_Mouth_Shrug_Lower") + 0.8 * w("CC_Mouth_Chin_Up") + 0.4 * pucker(s) + 0.4 * w("MOUTH_Bite")),
    underChin: side(() => 0.55 * jaw),
    neck: side((s) => 0.9 * w(`CC_Neck_Tighten_${s}`)),
  };
}

export const skinUniforms = () => ({
  uLabWrinkle: { value: 0 },
  uLabScatter: { value: 0 },
  uLabPores: { value: 0 },
  uLabMouth: { value: 0 },
  uLabWeights: { value: [] as THREE.Vector3[] },
  uLabWrinkles: { value: null as THREE.Texture | null },
  uLabFoldArea: { value: new THREE.Vector4() },
  uLabSkinMap: { value: null as THREE.Texture | null },
  uLabMicro: { value: null as THREE.Texture | null },
  uLabIrradiance: { value: null as THREE.Texture | null },
});
export type SkinUniforms = ReturnType<typeof skinUniforms>;

const HEAD_PARS = /* glsl */ `
uniform float uLabWrinkle;
uniform float uLabScatter;
uniform float uLabMouth;
uniform vec3 uLabWeights[ ${2 * WEIGHT_ROWS} ];
uniform sampler2D uLabWrinkles; // three sets side by side: relief difference in rg, colour change in b
uniform vec4 uLabFoldArea;
uniform sampler2D uLabSkinMap;
uniform sampler2D uLabIrradiance;
vec2 labFold = vec2( 0.0 );
vec3 labSkin = vec3( 0.0, 1.0, 1.0 );
`;
const HEAD_COLOUR = /* glsl */ `
#include <map_fragment>
labSkin = texture2D( uLabSkinMap, vMapUv ).rgb;
vec2 at = ( vMapUv - uLabFoldArea.xy ) / ( uLabFoldArea.zw - uLabFoldArea.xy );
vec2 atX = dFdx( at ), atY = dFdy( at );
if ( uLabWrinkle > 0.0 && at.x > 0.0 && at.x < 1.0 && at.y > 0.0 && at.y < 1.0 ) {
  float row = clamp( vMapUv.y * ${WEIGHT_ROWS}.0 - 0.5, 0.0, ${WEIGHT_ROWS}.0 - 1.001 );
  int r = int( row );
  // The two sides meet in a narrow band down the middle of the face
  vec3 w = uLabWrinkle * mix( mix( uLabWeights[ r ], uLabWeights[ r + 1 ], fract( row ) ), mix( uLabWeights[ r + ${WEIGHT_ROWS} ], uLabWeights[ r + ${WEIGHT_ROWS + 1} ], fract( row ) ), smoothstep( 0.47, 0.53, vMapUv.x ) );
  vec2 third = vec2( 1.0 / 3.0, 1.0 );
  vec3 a = textureGrad( uLabWrinkles, at * third, atX * third, atY * third ).rgb;
  vec3 b = textureGrad( uLabWrinkles, ( at + vec2( 1.0, 0.0 ) ) * third, atX * third, atY * third ).rgb;
  vec3 c = textureGrad( uLabWrinkles, ( at + vec2( 2.0, 0.0 ) ) * third, atX * third, atY * third ).rgb;
  labFold = 4.0 * ( w.x * ( a.xy - 0.50196 ) + w.y * ( b.xy - 0.50196 ) + w.z * ( c.xy - 0.50196 ) );
  float shade = 1.0 + dot( w, vec3( a.z, b.z, c.z ) * 1.25 - 1.0 );
  diffuseColor.rgb *= pow( vec3( max( shade, 0.2 ) ), vec3( 0.85, 1.1, 1.15 ) );
}
`;
const PORES_PARS = /* glsl */ `
uniform float uLabPores;
uniform sampler2D uLabMicro;
`;

/** Wraps a skin material. `maps` only for the head: the other parts just get pores. */
export function extendSkin(material: THREE.MeshStandardMaterial, uniforms: SkinUniforms, isHead: boolean, poreTiles: number) {
  const base = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const tiles = poreTiles.toFixed(1);
    let f = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PORES_PARS + (isHead ? HEAD_PARS : ""))
      .replace(
        "#include <normal_fragment_maps>",
        THREE.ShaderChunk.normal_fragment_maps.replace(
          "mapN.xy *= normalScale;",
          `mapN.xy *= normalScale;
          if ( uLabPores > 0.0 ) mapN.xy += uLabPores * 0.55 * ( texture2D( uLabMicro, vNormalMapUv * ${tiles} ).xy * 2.0 - 1.0 );
          ${isHead ? "mapN.xy += labFold;" : ""}`
        )
      );
    if (isHead) {
      f = f
        .replace("#include <map_fragment>", HEAD_COLOUR)
        .replace(
          "#include <lights_physical_fragment>",
          `#include <lights_physical_fragment>
          material.roughness = clamp( material.roughness - uLabPores * 0.12 * ( labSkin.b - 0.75 ), 0.12, 1.0 );`
        )
        // The model knows how thin the skin is: ears and the wings of the nose
        .replace("vSkinThin * saturate( - surface )", "mix( vSkinThin, labSkin.r, uLabScatter ) * saturate( - surface )")
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
          reflectedLight.directSpecular *= mix( 1.0, 0.35 + 0.65 * labSkin.b, uLabPores );
          if ( uLabScatter > 0.0 ) {
            // Fades out down the neck, where the next piece of skin takes over
            float whole = uLabScatter * ( 1.0 - smoothstep( 0.74, 0.86, vMapUv.y ) );
            vec3 light = texture2D( uLabIrradiance, vMapUv ).rgb;
            reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, light * RECIPROCAL_PI * material.diffuseContribution, whole );
            reflectedLight.indirectDiffuse *= mix( 1.0, labSkin.g, whole );
            reflectedLight.indirectSpecular *= mix( 1.0, labSkin.g * labSkin.g, whole );
          }`
        );
      // The inside of the cheeks is part of the head: two pieces low in its texture.
      // The pieces further out are the corners of the eyes. In strong expressions the pocket reaches out
      // through the cheek; there it is seen from behind, and is left out.
      f = f.replace(
        "#include <opaque_fragment>",
        `float side = abs( vMapUv.x - 0.5 );
        if ( vMapUv.y > 0.845 && side > 0.25 && side < 0.375 ) {
          if ( uLabMouth > 0.0 && ! gl_FrontFacing ) discard;
          outgoingLight *= 1.0 - 0.9 * uLabMouth;
        }
        #include <opaque_fragment>`
      );
    }
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => baseKey + (isHead ? "-lab-head" : "-lab") + poreTiles;
  material.needsUpdate = true;
}
