import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/** Portraits are taken from about this far away. Closer than that, noses grow and ears disappear. */
const PORTRAIT_DISTANCE = 1.5;

/** Moves the camera back and narrows the lens so the framing stays the same. Returns a function that undoes it. */
export function portraitLens(camera: THREE.PerspectiveCamera, target: THREE.Vector3): () => void {
  const position = camera.position.clone();
  const fov = camera.fov;
  const distance = position.distanceTo(target);
  if (distance >= PORTRAIT_DISTANCE || distance < 0.05) return () => {};
  camera.position.copy(target).lerp(position, PORTRAIT_DISTANCE / distance);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(THREE.MathUtils.degToRad(fov) / 2) * distance) / PORTRAIT_DISTANCE));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return () => {
    camera.position.copy(position);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };
}

/** Focus as with a full-frame camera at f/4, and fine grain. Close up only the ears and shoulders go soft. */
export class FilmPass extends Pass {
  focus = 1.5;
  private readonly material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 200 }, uFocus: { value: 1.5 },
      uBlur: { value: 0 }, uTexel: { value: new THREE.Vector2() }, uTime: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tDiffuse; uniform highp sampler2D tDepth; uniform float uNear, uFar, uFocus, uBlur, uTime; uniform vec2 uTexel;
      float dist( vec2 p ) { float z = texture2D( tDepth, p ).x; return uNear * uFar / ( uFar - z * ( uFar - uNear ) ); }
      float blurOf( float d ) { return min( uBlur * abs( d - uFocus ) / d, 14.0 ); }
      float rand( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
      void main() {
        vec3 c = texture2D( tDiffuse, vUv ).rgb; float n = 1.0, here = dist( vUv ), size = blurOf( here );
        float turn = rand( gl_FragCoord.xy ) * 6.2832;
        for ( int i = 0; i < 20; i ++ ) {
          float r = sqrt( ( float( i ) + 0.5 ) / 20.0 ), a = float( i ) * 2.39996 + turn;
          vec2 p = vUv + vec2( cos( a ), sin( a ) ) * r * max( size, 1.0 ) * uTexel;
          float d = dist( p );
          float w = d < here ? smoothstep( r * size - 1.0, r * size + 1.0, blurOf( d ) + 1.0 ) : 1.0; // sharp things in front stay sharp
          w *= step( 0.6, size );
          c += texture2D( tDiffuse, p ).rgb * w; n += w;
        }
        c /= n;
        float g = rand( gl_FragCoord.xy + fract( uTime ) * 311.0 ) + rand( gl_FragCoord.yx + fract( uTime * 1.7 ) * 173.0 ) - 1.0;
        c *= 1.0 + 0.07 * g;
        gl_FragColor = vec4( c, 1.0 );
      }`,
  });
  private readonly quad = new FullScreenQuad(this.material);

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms;
    const lens = 0.012 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2); // focal length in metres, 24 mm high film
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    u.uFocus.value = this.focus;
    u.uBlur.value = ((lens / 4) * (lens / Math.max(0.05, this.focus - lens)) * readBuffer.height * 0.5) / 0.024;
    u.uTexel.value.set(1 / readBuffer.width, 1 / readBuffer.height);
    u.uTime.value = performance.now() / 1000;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}
