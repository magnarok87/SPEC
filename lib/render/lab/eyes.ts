import * as THREE from "three";

/**
 * Eyes. Today the iris is painted on the outside of the eyeball. Here the ray is bent at the cornea and
 * meets the iris further in, so it has depth when she looks away, and the light gathers on the far side of it.
 */

export const eyeUniforms = () => ({ uLabEyes: { value: 0 }, uLabSclera: { value: null as THREE.Texture | null } });
export type EyeUniforms = ReturnType<typeof eyeUniforms>;

const PARS = /* glsl */ `
uniform float uLabEyes;
uniform sampler2D uLabSclera;
const float LAB_IRIS = 0.128; // radius of the iris in the texture
const float LAB_MM = 48.3;    // millimetres across the whole texture
vec3 labIrisNormal;
vec3 labCornea;
float labIris = 0.0;
`;

const COLOUR = /* glsl */ `
vec3 labToEye = normalize( vViewPosition );
vec3 labN = normalize( vNormal );
vec3 labDx = dFdx( - vViewPosition ), labDy = dFdy( - vViewPosition );
vec2 labUx = dFdx( vMapUv ), labUy = dFdy( vMapUv );
float labDet = labUx.x * labUy.y - labUx.y * labUy.x;
vec3 labT = normalize( ( labDx * labUy.y - labDy * labUx.y ) * sign( labDet ) );
labT = normalize( labT - labN * dot( labN, labT ) );
vec3 labB = normalize( ( labDy * labUx.x - labDx * labUy.x ) * sign( labDet ) );
labB = normalize( labB - labN * dot( labN, labB ) );
vec2 labFrom = vMapUv - 0.5;
float labR = length( labFrom );
vec2 labOut = labFrom / max( labR, 1e-4 );
if ( uLabEyes > 0.5 ) {
  // The cornea bulges out over the iris; the model is almost flat there
  float dome = 1.0 - smoothstep( LAB_IRIS * 0.55, LAB_IRIS * 1.25, labR );
  labCornea = normalize( labN + ( labT * labOut.x + labB * labOut.y ) * 0.55 * ( labR / LAB_IRIS ) * dome );
  vec3 bent = refract( - labToEye, labCornea, 1.0 / 1.336 );
  float rel = clamp( labR / LAB_IRIS, 0.0, 1.0 );
  float depth = mix( 3.0, 0.35, rel * rel ); // mm from the cornea to the iris
  vec2 shift = vec2( dot( bent, labT ), dot( bent, labB ) ) / max( - dot( bent, labN ), 0.35 ) * depth / LAB_MM;
  vec2 inside = vMapUv + shift;
  float r = length( inside - 0.5 );
  labIris = 1.0 - smoothstep( LAB_IRIS * 0.9, LAB_IRIS * 1.04, labR );
  vec3 white = texture2D( uLabSclera, vMapUv ).rgb;
  // Whiter near the iris and pinker in the corners, never paper white
  white = mix( white, vec3( dot( white, vec3( 0.3, 0.6, 0.1 ) ) ) * vec3( 1.02, 0.99, 0.96 ), 0.35 );
  white *= mix( vec3( 1.0 ), vec3( 0.74, 0.56, 0.52 ), smoothstep( 0.17, 0.33, labR ) );
  vec3 iris = texture2D( map, vec2( 0.5 ) + ( inside - 0.5 ) * min( 1.0, LAB_IRIS * 0.985 / max( r, 1e-4 ) ) ).rgb;
  iris = pow( iris, vec3( 0.88 ) ) * 1.35 * smoothstep( LAB_IRIS * 1.12, LAB_IRIS * 0.72, r );
  diffuseColor.rgb = mix( white * 0.86, iris, labIris );
  // Soft dark ring where the iris meets the white
  diffuseColor.rgb *= 1.0 - 0.45 * exp( - pow( ( labR - LAB_IRIS * 1.0 ) / ( LAB_IRIS * 0.13 ), 2.0 ) );
  // The iris is a shallow bowl: it lights up opposite the lamp
  labIrisNormal = normalize( mix( labN, normalize( labN - ( labT * labOut.x + labB * labOut.y ) * 0.75 * rel ), labIris ) );
} else {
  #include <map_fragment>
}
`;

const LIGHT = /* glsl */ `
void RE_Direct_Eye( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  if ( uLabEyes < 0.5 ) { RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); return; }
  vec3 l = directLight.direction;
  reflectedLight.directSpecular += saturate( dot( labCornea, l ) ) * directLight.color * BRDF_GGX( l, geometryViewDir, labCornea, material );
  // The white lets light through, so its shadow side is soft and slightly red
  vec3 wrap = mix( vec3( 0.28, 0.2, 0.17 ), vec3( 0.12 ), labIris );
  vec3 d = saturate( ( vec3( dot( labIrisNormal, l ) ) + wrap ) / ( 1.0 + wrap ) );
  reflectedLight.directDiffuse += d * directLight.color * BRDF_Lambert( material.diffuseContribution );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Eye
`;

export function extendEye(material: THREE.MeshStandardMaterial, uniforms: EyeUniforms) {
  const base = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PARS)
      .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + LIGHT)
      .replace("#include <map_fragment>", COLOUR.replace("#include <map_fragment>", THREE.ShaderChunk.map_fragment))
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nif ( uLabEyes > 0.5 ) normal = labCornea;");
  };
  material.customProgramCacheKey = () => baseKey + "-lab";
  material.needsUpdate = true;
}

/** The lids shade the eye: a thin film in front of it, dark along the edges */
export function lidShadowMaterial(): THREE.ShaderMaterial {
  return withSkin(new THREE.MeshBasicMaterial({ color: 0x140605, transparent: true, depthWrite: false }), /* glsl */ `
    float top = 1.0 - vLabUv.y; // 1 at the upper lid
    float a = 0.85 * smoothstep( 0.52, 1.0, top ) + 0.4 * smoothstep( 0.24, 0.0, top );
    a = max( a, 0.75 * smoothstep( 0.2, 0.0, min( vLabUv.x, 1.0 - vLabUv.x ) ) );
    diffuseColor.a = clamp( a, 0.0, 0.92 );`) as unknown as THREE.ShaderMaterial;
}

function withSkin(material: THREE.MeshBasicMaterial, body: string) {
  material.toneMapped = true;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLabUv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLabUv = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLabUv;")
      .replace("#include <map_fragment>", body);
  };
  material.customProgramCacheKey = () => "lab-lid-shadow";
  return material;
}

/** The wet edge along the lower lid: only its shine is seen */
export function tearMaterial(reflections: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x000000, roughness: 0.12, metalness: 0, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, envMap: reflections, envMapIntensity: 0,
  });
}

/** Little light finds its way to the back of the mouth. The tongue lies far back at rest but is seen when it comes
 *  forward, so only its root is darkened. */
export function extendMouth(material: THREE.MeshStandardMaterial, enabled: { value: number }) {
  const tongue = /Tongue/.test(material.name);
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLabMouth = enabled;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLabDepth;")
      .replace("#include <begin_vertex>", "vLabDepth = vec2( position.z, objectNormal.z );\n#include <begin_vertex>");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLabDepth;\nuniform float uLabMouth;")
      .replace(
        "#include <opaque_fragment>",
        `${
          tongue
            ? "float lit = mix( 0.3, 1.0, smoothstep( 0.012, 0.045, vLabDepth.x ) ); // root to tip, in metres"
            : `float inward = smoothstep( 0.04, 0.07, vLabDepth.x ); // molars to front teeth, in metres
        inward *= mix( 0.4, 1.0, smoothstep( -0.3, 0.4, vLabDepth.y ) ); // the palate and the backs of teeth see no light
        float lit = mix( 0.03, 0.92, inward * sqrt( inward ) );`
        }
        float open = mix( 1.0, lit, uLabMouth );
        outgoingLight *= vec3( pow( open, 0.92 ), open, open );
        #include <opaque_fragment>`
      );
  };
  material.customProgramCacheKey = () => baseKey + (tongue ? "-lab-tongue" : "-lab-mouth");
  material.needsUpdate = true;
}
