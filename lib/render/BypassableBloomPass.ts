import * as THREE from "three";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/**
 * UnrealBloomPass that skips the bloom work while its strength is 0.
 *
 * The stock pass runs its bright-pass, ten blur passes and composite at full cost even when
 * the result is multiplied by 0. Here, strength 0 only copies the scene to the screen, the
 * same way the stock pass does as its first step, so the picture is identical.
 *
 * Do not replace this with `pass.enabled = false`: the scene would then be rendered directly
 * to the screen, which changes how tone mapping treats the background.
 */
export class BypassableBloomPass extends UnrealBloomPass {
  private readonly copyMaterial = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false });
  private readonly copyQuad = new FullScreenQuad(this.copyMaterial);

  render(...args: Parameters<UnrealBloomPass["render"]>): void {
    const [renderer, , readBuffer] = args;
    if (this.strength > 0 || !this.renderToScreen) {
      super.render(...args);
      return;
    }

    // The quad covers every pixel, so no clear is needed.
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    this.copyMaterial.map = readBuffer.texture;
    renderer.setRenderTarget(null);
    this.copyQuad.render(renderer);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    super.dispose();
    this.copyMaterial.dispose();
    this.copyQuad.dispose();
  }
}
