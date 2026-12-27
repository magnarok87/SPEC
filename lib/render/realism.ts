import * as THREE from "three";

/**
 * Everything that makes the avatar read as a person rather than plastic, without touching the
 * model file: soft shadows, light that scatters through skin, and reflections in eyes and skin.
 *
 * The light sliders still decide everything. With all lights at 0 nothing here adds any light.
 */

const TUNING = {
  /** How far light bleeds past the shadow edge, per colour. Red travels furthest in skin. */
  scatter: new THREE.Vector3(0.11, 0.055, 0.035),
  /** Colour and strength of light shining through the ears */
  translucency: new THREE.Vector3(0.34, 0.08, 0.045),
  /** Extra tight highlight on top of the soft one: the natural oil of skin */
  oil: 0.22,
  skinReflections: 0.35,
  eyeReflections: 1.1,
  /** The white of the eye is never paper white: lids and lashes keep light away from it */
  eyeTint: 0.72,
  eyeRoughness: 0.06,
};

/** Phones and tablets get a cheaper version of the same picture */
export function getRenderQuality(): { samples: number; shadowMapSize: number } {
  const touch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  return touch ? { samples: 2, shadowMapSize: 1024 } : { samples: 4, shadowMapSize: 2048 };
}

/**
 * Calls `onSlow` once if the picture stays below about 40 frames per second for several seconds.
 * Call the returned function every frame.
 */
export function watchFrameRate(onSlow: () => void): () => void {
  const FRAMES = 90;
  let last = 0;
  let frames = 0;
  let total = 0;
  let slowRounds = 0;
  let done = false;
  return () => {
    if (done) return;
    const now = performance.now();
    const ms = now - last;
    last = now;
    if (ms > 250) return; // first frame, hidden tab or a single hitch
    total += ms;
    if (++frames < FRAMES) return;
    slowRounds = total / FRAMES > 25 ? slowRounds + 1 : 0;
    frames = total = 0;
    if (slowRounds < 2) return;
    done = true;
    onSlow();
  };
}

/** Lets a directional light cast shadows over the avatar. Keeps the direction of the light. Softness in millimetres. */
export function enableAvatarShadow(light: THREE.DirectionalLight, avatarHeight: number, mapSize: number, softness: number) {
  const centre = avatarHeight / 2;
  const reach = avatarHeight * 0.78;
  light.position.y += centre;
  light.target.position.set(0, centre, 0);
  light.target.updateMatrixWorld();
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  const cam = light.shadow.camera;
  cam.left = cam.bottom = -reach;
  cam.right = cam.top = reach;
  const distance = light.position.distanceTo(light.target.position);
  cam.near = distance - reach * 1.4;
  cam.far = distance + reach * 1.4;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.004;
  light.shadow.radius = (softness / 1000) * (mapSize / (reach * 2));
}

/** A dark studio with two softboxes, only ever seen as reflections */
export function createStudioReflections(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0.015, 0.015, 0.018);
  const softbox = (w: number, h: number, power: number, x: number, y: number, z: number) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power), side: THREE.DoubleSide })
    );
    panel.position.set(x, y, z);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  };
  softbox(1.7, 2.2, 9, 2.4, 2.4, 3.2); // key side
  softbox(0.9, 2.6, 2.2, -3.2, 0.8, 2.6); // fill side
  softbox(3, 0.8, 2.5, 0, 3.6, -2.4); // from behind, catches the edges

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(studio, 0.01);
  pmrem.dispose();
  studio.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
  return target;
}

const THIN_ATTRIBUTE = "skinThin";

/**
 * Marks where light shines through: the ears. Finds vertices far out to the side of the head
 * with skin facing the other way close behind them. Runs once, about 4000 vertices.
 */
function markThinSkin(geometry: THREE.BufferGeometry, avatarScale: number) {
  if (geometry.getAttribute(THIN_ATTRIBUTE)) return;
  const pos = geometry.getAttribute("position");
  const nor = geometry.getAttribute("normal");
  const THIN = 0.004 / avatarScale;
  const THICK = 0.011 / avatarScale;
  const cell = (v: number) => Math.floor(v / THICK);
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) {
    const k = key(cell(pos.getX(i)), cell(pos.getY(i)), cell(pos.getZ(i)));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const thin = new Float32Array(pos.count);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const middle = (min.x + max.x) / 2;
  const halfWidth = (max.x - min.x) / 2;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const [nx, ny, nz] = [nor.getX(i), nor.getY(i), nor.getZ(i)];
    const outward = THREE.MathUtils.smoothstep(Math.abs(x - middle) / halfWidth, 0.8, 0.92);
    if (outward === 0) continue;
    let nearest = THICK;
    for (let cx = -1; cx <= 1; cx++)
      for (let cy = -1; cy <= 1; cy++)
        for (let cz = -1; cz <= 1; cz++)
          for (const j of grid.get(key(cell(x) + cx, cell(y) + cy, cell(z) + cz)) ?? []) {
            if (nx * nor.getX(j) + ny * nor.getY(j) + nz * nor.getZ(j) > -0.5) continue;
            const [dx, dy, dz] = [pos.getX(j) - x, pos.getY(j) - y, pos.getZ(j) - z];
            // Only skin behind this point. Skin in front of it is a gap, such as between the lips.
            if (dx * nx + dy * ny + dz * nz >= 0) continue;
            nearest = Math.min(nearest, Math.hypot(dx, dy, dz));
          }
    thin[i] = outward * (1 - THREE.MathUtils.smoothstep(nearest, THIN, THICK));
  }
  geometry.setAttribute(THIN_ATTRIBUTE, new THREE.BufferAttribute(thin, 1));
}

const STOCK_SHADOW =
  "directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;";
const STOCK_IBL_DIFFUSE = "iblIrradiance += getIBLIrradiance( geometryNormal );";

const SKIN_SHADOW_GLSL = /* glsl */ `
varying float vSkinThin;
uniform vec3 uSkinScatter;
uniform vec3 uSkinTranslucency;
uniform float uSkinOil;
vec3 skinSmoothNormal;

#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
vec3 getSkinShadow( sampler2DShadow map, vec2 size, float bias, float radius, vec4 coord, float facing ) {
  coord.xyz /= coord.w;
  coord.z += bias;
  if ( coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0 || coord.z > 1.0 ) return vec3( 1.0 );
  float phi = interleavedGradientNoise( gl_FragCoord.xy ) * 6.28318530718;
  float lit = 0.0;
  for ( int s = 0; s < 12; s ++ ) lit += texture( map, vec3( coord.xy + vogelDiskSample( s, 12, phi ) * radius / size.x, coord.z ) );
  lit /= 12.0;
  // Skin turning away from the light already darkens by itself. Leaving the shadow out there
  // hides the hard polygon edges a shadow map gives, and lets the scattered light through.
  lit = mix( 1.0, lit, smoothstep( - 0.02, 0.1, facing ) );
  // The soft edge of a shadow on skin is reddish
  return pow( vec3( lit ), vec3( 0.9, 1.02, 1.05 ) );
}
#endif
`;

const SKIN_LIGHT_GLSL = /* glsl */ `
void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 lightDir = directLight.direction;
  // How the skin itself faces the light, without its fine relief. Pores and folds that happen to
  // tilt towards the light must not catch it where the surface turns away, as under the chin.
  float surface = dot( skinSmoothNormal, lightDir );
  vec3 irradiance = saturate( dot( geometryNormal, lightDir ) ) * smoothstep( 0.0, 0.16, surface ) * directLight.color;

  // Shine: the soft highlight of the material plus a tighter one from skin oil
  PhysicalMaterial oil = material;
  oil.roughness = max( material.roughness * 0.6, 0.18 );
  reflectedLight.directSpecular += irradiance * ( BRDF_GGX_Multiscatter( lightDir, geometryViewDir, geometryNormal, material ) + uSkinOil * BRDF_GGX( lightDir, geometryViewDir, geometryNormal, oil ) );

  // Scattering blurs fine relief, most in red, and carries light past the edge of the shadow
  vec3 facing = vec3(
    dot( normalize( mix( geometryNormal, skinSmoothNormal, 0.6 ) ), lightDir ),
    dot( normalize( mix( geometryNormal, skinSmoothNormal, 0.25 ) ), lightDir ),
    dot( geometryNormal, lightDir )
  );
  facing = min( facing, vec3( surface + 0.1 ) );
  vec3 diffuse = saturate( ( facing + uSkinScatter ) / ( 1.0 + uSkinScatter ) );
  diffuse += vSkinThin * saturate( - surface ) * uSkinTranslucency;
  reflectedLight.directDiffuse += diffuse * directLight.color * BRDF_Lambert( material.diffuseContribution );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Skin
`;

function makeSkin(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    const lights = THREE.ShaderChunk.lights_fragment_begin;
    if (!lights.includes(STOCK_SHADOW)) console.warn("[realism] three.js changed its shadow code; skin uses the standard shadow");
    shader.uniforms.uSkinScatter = { value: TUNING.scatter };
    shader.uniforms.uSkinTranslucency = { value: TUNING.translucency };
    shader.uniforms.uSkinOil = { value: TUNING.oil };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float ${THIN_ATTRIBUTE};\nvarying float vSkinThin;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvSkinThin = ${THIN_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + SKIN_SHADOW_GLSL + SKIN_LIGHT_GLSL)
      .replace(
        "#include <lights_fragment_begin>",
        "skinSmoothNormal = nonPerturbedNormal;\n" +
          lights.replace(
            STOCK_SHADOW,
            `#ifdef SHADOWMAP_TYPE_PCF
		if ( receiveShadow ) directLight.color *= getSkinShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ], dot( skinSmoothNormal, directLight.direction ) );
		#endif`
          )
      )
      // Reflections only: the Ambient slider alone decides the base light
      .replace(
        "#include <lights_fragment_maps>",
        THREE.ShaderChunk.lights_fragment_maps.replace(STOCK_IBL_DIFFUSE, "") +
          // and only where light reaches, or the neck would shine in the shadow of the chin
          "\nradiance *= saturate( 4.0 * luminance( reflectedLight.directDiffuse ) / max( luminance( material.diffuseContribution ), 0.02 ) );"
      );
  };
  material.customProgramCacheKey = () => "skin";
  material.needsUpdate = true;
}

function makeEye(material: THREE.MeshStandardMaterial) {
  material.roughness = TUNING.eyeRoughness;
  material.metalness = 0;
  material.color.setScalar(TUNING.eyeTint);
  // Reflections only, as for skin
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_maps>",
      THREE.ShaderChunk.lights_fragment_maps.replace(STOCK_IBL_DIFFUSE, "")
    );
  };
  material.customProgramCacheKey = () => "eye";
}

export type RealismMaterials = { skin: string[]; eyes: string[] };

/** Prepares a loaded avatar. Returns a function that ties the reflections to the light level (0..1). */
export function applyRealism(
  root: THREE.Object3D,
  names: RealismMaterials,
  reflections: THREE.Texture,
  maxAnisotropy: number
): (lightLevel: number) => void {
  root.updateWorldMatrix(true, true);
  const reflecting: { mat: THREE.MeshStandardMaterial; amount: number }[] = [];
  const done = new Set<THREE.Material>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.__isWireOverlay) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // See-through parts (lashes, brows) would cast the shadow of the whole card they are painted on
    mesh.castShadow = materials.every((m) => !m.transparent);
    mesh.receiveShadow = true;

    for (const m of materials) {
      const mat = m as THREE.MeshStandardMaterial;
      if (!mat.isMeshStandardMaterial) continue;
      const isSkin = names.skin.includes(mat.name);
      if (isSkin && mat.name === names.skin[0]) markThinSkin(mesh.geometry, mesh.getWorldScale(new THREE.Vector3()).y);
      if (done.has(mat)) continue;
      done.add(mat);

      for (const map of [mat.map, mat.normalMap, mat.roughnessMap]) {
        if (!map || map.anisotropy >= maxAnisotropy) continue;
        map.anisotropy = maxAnisotropy;
        map.needsUpdate = true;
      }
      if (isSkin) {
        makeSkin(mat);
        reflecting.push({ mat, amount: TUNING.skinReflections });
      } else if (names.eyes.includes(mat.name)) {
        makeEye(mat);
        reflecting.push({ mat, amount: TUNING.eyeReflections });
      }
    }
  });

  for (const { mat } of reflecting) {
    mat.envMap = reflections;
    mat.envMapIntensity = 0;
    mat.needsUpdate = true;
  }
  return (lightLevel) => {
    for (const { mat, amount } of reflecting) mat.envMapIntensity = amount * lightLevel;
  };
}
