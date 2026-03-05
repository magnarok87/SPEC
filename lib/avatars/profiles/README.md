# Avatar profiles

Hver avatar som lastes opp bør ha en profilfil her, slik at du kan styre **max-verdi** (og evt. gain/curve) per morph.

## Ny profil

1. Lag en fil: `lib/avatars/profiles/<avatarId>.ts` (f.eks. `boy.ts` for avatar med id `"boy"`).
2. Definer en konstant av typen `AvatarProfile`:
   - **id** – må matche avatar-id (filnavn uten .glb, f.eks. `"girl"`, `"boy"`).
   - **label** – visningsnavn.
   - **morphKeys** – (valgfritt) liste over alle morph keys i modellen.
   - **morphAliases** – alias → faktiske keys (f.eks. `tits: ["tits"]`).
   - **uiMorphs** – hvilke sliders som skal vises i UI.
   - **morphConfig** – **viktig for max**: per key, sett `max`, evt. `gain` og `curve`.
     - `max: 1` = normal 0–1.
     - `max: 2` = morph kan gå til 2 (f.eks. Blender shape key med Basis + 2).
3. Registrer profilen i `lib/avatars/profileRegistry.ts`:
   - `import { BOY_AVATAR_PROFILE } from "./profiles/boy";`
   - `registerProfile(BOY_AVATAR_PROFILE.id, BOY_AVATAR_PROFILE);`

Lookup bruker avatar-id uten filending (`girl.glb` → `girl`), så `id` i profilen bør være uten `.glb`.

## morphConfig og max

I `morphConfig` kan du for hver morph key sette:

- **max** – øvre grense for morph-verdien (default 1). Hvis shape key i Blender går til 2, sett `max: 2`.
- **gain** – (valgfritt) ekstra gain før clamp.
- **curve** – (valgfritt) kurve for respons.

`RendererCanvas` bruker `morphConfig[name].max` i `setMorphByKey` slik at verdier fra UI/audio (0–1) skaleres til 0–max.
