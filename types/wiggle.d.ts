declare module "wiggle/rig" {
  import * as THREE from "three";
  
  export class WiggleRig {
    constructor(skeleton: THREE.Skeleton);
    enabled: boolean;
    update(deltaTime?: number): void;
    reset(): void;
    dispose(): void;
  }
}
