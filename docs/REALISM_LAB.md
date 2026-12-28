# Realism lab

How the avatar is drawn and moved. Phones use `Female-realism-v3-phone.glb`: the same avatar with smaller pictures.

| Address | Shows |
|---|---|
| `/play` | The defaults, without the panel |
| `/play?lab` | The defaults with the panel of switches, on phones too |
| `/play?lab=none` | The new model with every effect off |
| `/play?lab=eyes,wrinkles` | Only the named effects |
| `/play?lab=old` | The earlier version |
| `/play?lab&labModel=today` | The defaults on the earlier model |

Effect names: `wrinkles scatter pores eyes mouth light tone lens film expressions timing alive body`. Turn Wireframe off to see the skin.

With `npm run dev` the model is read from `public/models/Female-realism-v3.glb`. The website reads it from Vercel Blob, folder `models`, same file name. `NEXT_PUBLIC_LAB_MODEL_URL` overrides both. If the file is missing, today's model is used.

## Where things are

- `lib/render/lab/settings.ts`: the list of effects and what is on by default
- `index.ts`: joins the parts; called from `components/RendererCanvas.tsx`
- `skin.ts`: wrinkles, pores, thin skin and the inside of the cheeks, on top of `lib/render/realism.ts`
- `skinBlur.ts`: light spreading in the skin, blurred in the texture of the head
- `eyes.ts`: iris depth, lid shadow, wet edge, teeth and tongue
- `lens.ts`: portrait lens, focus and grain
- `motion.ts`: whole-face expressions, timing per part of the face, gaze and head sway
- `body.ts`: body moves that sound can be connected to

`timing` also lets the face read the sound in every frame (`faceFeatures` in `app/play/page.tsx`). Otherwise it gets the value made for the panels, 12 times a second.

## Body moves

The names are in `BODY_MOVES` in `settings.ts`. Each one is offered in the Connect menus as `BODY_<name>`. The audio pipeline treats them as ordinary shapes from 0 to 1, so INV, HIG, ART, Loop and Random work without extra code.

`body.ts` moves the finished place of each skin bone right before the frame is drawn, on top of REST or a clip, and stores nothing. The feet stay where the clip put them and the knees bend. Hips, Step, Twist, Lean, Arms pump and Head tilt change side on each new hit.

The moves also drive Wiggle, through `carried` in `body.ts`. This works in REST too, where the movement dies out faster.

To add a move: add its name to `BODY_MOVES` and use its value in `pose()`.

## Things to know

- She never blinks on her own. A blink needs a signal connected to it. Gaze and head sway stop in REST.

- The material that draws the light into the texture must not read that texture. `skinBlur.ts` gives it its own uniforms.
- A shader can use 16 textures, so the three wrinkle sets share one picture.
- Only one `HEAD_Ticks` shape is shown at a time. They are whole-head turns and cannot be added together.

## Mouse

Press on the avatar and drag: the region around the pointer sways and swings back (`lib/render/gravityPull.ts`). Drag beside the avatar to move the camera. On a touch screen one finger always turns the camera, and the avatar sways along when the finger starts on it. Two fingers move and zoom. Points are moved by their place in the room alone, so skin and garments stay together.

The older avatar files have stockings without the `Fitness` shape. `lib/render/borrowSkinShapes.ts` takes it from the skin when the model loads.
