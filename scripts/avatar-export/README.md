# Avatar export

Makes `Female-realism-v3.glb` from today's GLB and the full source model. The source files are only read. Work on copies.

You need Blender 4.3 or newer and Python 3.11 with `numpy scipy pillow`.

```sh
# 1. Read both Blender files.
blender -b --factory-startup --enable-autoexec source.blend --python dump_blend.py -- source.npz --jaw
blender -b --factory-startup --enable-autoexec work.blend   --python dump_blend.py -- work.npz

# 2. Build the GLB files. Takes about 20 seconds.
python build_glb.py --base Female-lossless.glb --source source.npz --work work.npz \
  --textures Character_TTC01_Textures --out Female-realism-v3.glb
```

- `source.blend`: a copy of `girl-rigged/Character_TTC01_V2.blend`
- `work.blend`: a copy of `spec_girl_animations.blend`, the file today's GLB was exported from
- `Character_TTC01_Textures`: the unpacked `girl-rigged/Character_TTC01_Textures.rar`
- `--phone` makes the version for phones, `Female-realism-v3-phone.glb`: 2048 px pictures for the head, 1024 px for the rest
- `--keep Dress` keeps the dress, for test pictures
- `--edge 6` splits curved head edges longer than 6 mm; `0` turns it off. The build stops if splitting leaves a crack.
- `--bulge 0.4` does the same for the body, where the curve rises more than 0.4 mm above an edge, at rest or with a slider at full. Head, body, arms and legs are split as one surface.

## What changes

Kept under the same names: every morph SPEC uses, the bones that move something, the materials in use and the six clips.

Added:

- `CC_*`: shapes from the source, mostly right-hand sides and correctives
- `FX_Jaw_Open`: jaw bone and corrective baked together
- `FX_*_Mid`: bends a straight-line morph into an arc; use `4w(1-w)`
- `FX_Head_Yaw/Pitch/Roll`: 1 = 10 degrees. `FX_Eye_X/Y`: gaze
- Meshes `EyeOcclusion` and `TearLine`
- Skin maps, listed in `scene.extras.specTextures`

Changed:

- Underwear and stockings follow the skin under them: same shapes, same bones. Tapes move as stiff pieces and keep their outline.
- The edges there were before splitting lie last in each index list as triangles without area (`extras.wireStart`). The wireframe draws only those.

Removed: outfits not worn, bones that move nothing, white vertex colours and the default weight on `Male`.
