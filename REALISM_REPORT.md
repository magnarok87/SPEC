# Realisme i SPEC: hva virker, og hva koster det

27. desember 2026. Merking: **[M]** målt eller sett i test, **[K]** kilde, **[R]** resonnert, ikke testet.

> **Oppdatert 27. desember:** Versjonen er nå standard på datamaskin, med Porer på og Portrettlinse av etter ditt valg. Telefoner har den tidligere versjonen. `?lab` viser panelet, `?lab=old` viser den tidligere versjonen. Tallene og bildene under er fra testversjonen før dette.
>
> **Modell v2, ute siden 27.12.2026:** Rundere kropp, også med Chest, Butt, Fitness og Fat. Undertøyet følger huden: med alle fire på fullt ligger 1–2 % under huden mot 36 % før. Wiggle følger kroppsbevegelsene. 238 bilder/s i standardvisning mot 319 i den tidligere versjonen. Filen er 54,5 MB.

## Konklusjon

Den beste veien er å beholde dagens teknologi (three.js r182 med WebGL) og bruke mer av kildemodellen. Kilden har rynkekart, tynnhetskart, tåreflate, ekte kjeveåpning og 149 ansiktsformer. Dagens modell har 34 former og ingen av kartene.

Testversjonen ligger klar bak `?lab` og oppfyller alle fire kriteriene **[M]**:

| Kriterium | Resultat |
|---|---|
| Synlig i standardvisning eller nærbilde | Ja, for alt som er på. Porer, filmtoner og fokus/korn falt ut |
| Minst 60 bilder/s i standardvisning | 60 med skjermens grense, 247 uten (i dag 319) |
| Alt som finnes i dag virker | 29 av 29 funksjonstester, med og uten `?lab`. Uten `?lab` er bildet identisk, piksel for piksel, i 11 av 11 bilder |
| Modellfil under 64 MB | 51,8 MB (i dag 64,4) |

To funn betyr mest:

1. **Ansiktet hørte lyden bare 12 ganger i sekundet.** En brems laget for tallene på skjermen styrte også ansiktet. Når den er borte for ansiktet, er munnen halvveis åpen etter 50 ms i stedet for 99 **[M]**.
2. **Uttrykkene er halve.** Flere av dagens former flytter bare én side, og `MOUTH_open` trekker ned leppa uten å åpne kjeven **[M]**.

Bilder: [ansikt](docs/realism/1-face.jpg) · [skuldre](docs/realism/2-shoulders.jpg) · [profil](docs/realism/3-profile.jpg) · [standardvisning](docs/realism/4-default-view.jpg) · [nærbilder](docs/realism/5-close-up.jpg) · [kombinasjoner på full styrke](docs/realism/6-combinations.jpg) · [hvert uttrykk på full styrke](docs/realism/9-full-strength.jpg) · [kroppsbevegelser](docs/realism/7-body-moves.jpg) · [én effekt om gangen](docs/realism/8-one-at-a-time.jpg)

Alle bildene er tatt med kjolen på. Den er bare med i testkopien; antrekket i modellfilen er Tapes, Underwear og, fra v3, Stockings.

## Slik ser du det selv

1. Åpne Terminal og skriv `cd /Users/wiig/Documents/SPEC`, trykk Enter.
2. Skriv `npm run dev`, trykk Enter. Det kommer opp en adresse som begynner med `http://localhost:`.
3. Åpne adressen i nettleseren med `/play?lab` bak.
4. Slå av **Wireframe**. Wireframe er på som standard og skjuler huden.
5. Trykk på **Realism lab** øverst for å åpne panelet. Det har én bryter per effekt. Hold inne **Hold: compare** for å se alt av.
6. Trykk på **Connect** under et signal, for eksempel Kick. Kroppsbevegelsene ligger øverst, under **Body**.

## Uttrykk og kropp

**Uttrykkene er sterkere [M].** På full styrke går de forbi enden av den modellerte formen. Kjeven åpner seg helt, smilet viser tennene, og begge sider er med. Halvsterk musikk gir også tydeligere utslag enn før. Innsiden av kinnene stakk først ut gjennom huden i de sterkeste kombinasjonene; det er rettet.

**Kroppen følger musikken [M].** Tolv bevegelser ligger i Connect-menyene ved siden av ansiktet: Bounce, Hips, Step, Twist, Lean, Chest pop, Wave, Shoulders, Arms up, Arms pump, Nod og Head tilt.

- INV, HIG, ART, Loop og Random virker på samme måte som for ansiktet. Random velger nå blant både ansikt og kropp.
- De legges oppå REST eller en animasjon. Føttene blir der animasjonen satte dem, og knærne bøyer seg.
- Hips, Step, Twist, Lean, Arms pump og Head tilt bytter side for hvert nye slag.
- Et kort slag gir 90 % av utslaget etter 85–130 ms.
- Med alle tolv i gang samtidig: 243 bilder/s mot 247 uten.
- Flere kan kobles samtidig. Alle tolv på full styrke gir en uvanlig positur, men ingenting revner.

## Kilde mot dagens modell

**Mistet på veien [M]**

| | Kilden | Dagens GLB |
|---|---|---|
| Ansiktsformer på kroppen | 149, delt i venstre og høyre | 34 |
| ARKits 52 navn | Alle 52 kan kobles, se [arkit-map.json](docs/realism/arkit-map.json) | Få |
| Rynker | Tre sett kart, 2048 px | Ingen |
| Skygge, tynnhet, glans, finstruktur | Ja, opptil 4096 px | Ingen |
| Øyne | Hornhinne, skygge fra lokk, tåreflate | Ett ugjennomsiktig materiale |
| Hår | 25 160 trekanter, kort med tekstur | Ingen |
| Kjeve | Bein som åpner 31°, med korrigerende form | Bare leppeform |

**Ikke mistet [M].** Kilden har ikke finere mesh, multires eller skulptur. Kroppen har samme 14 164 punkter, og hovedteksturene har samme oppløsning.

**Svar på det du lurte på [M]**

- **`MOUTH_open`:** Fortennene oppe mangler ikke i SPEC. Feilen er at formen er kildens `Mouth_Drop_Lower`: leppa faller, men de nedre tennene flytter seg bare 4 mm. I kilden åpnes kjeven med beinet, og ansiktsformen retter opp huden. Den nye modellen har dette bakt inn som én form.
- **`Nose_Sneer_L` og `Cheek_Raise_L`:** Høyresidene finnes i kilden og er med i den nye modellen. `EYE_Squint` var også bare venstre øye, og `MOUTH_Bite` bare høyre side.
- **`Male` = 1:** Et uhell i eksporten uten virkning. SPEC setter den til 0. Den er 0 som standard i den nye filen.
- **Bryn:** De fulgte ikke huden. Ved `BROW_Drop` lå 51 % av hårene under huden, ved dobbel styrke 77 %. I den nye modellen er brynene tilpasset hver form.
- **`HEAD_Ticks`:** Er vendinger på 41–59° lagret som rette linjer, så hodet krympet 6–13 % midtveis. Nå følger det en bue. To samtidig klemte hodet flatt; nå tas én om gangen.
- **Rigg:** 172 av 727 ledd påvirker huden. Den nye filen har 174 ledd og 309 noder (før 1956). Hender, føtter og hode treffer innenfor 1 cm av dagens i de fire animasjonene jeg sammenlignet.
- **Skjelettet ligger 5,8 mm for høyt** i dagens modell, men ikke i kilden. Det gir ingen synlig feil, og jeg har latt det stå.

**Krasjen på spec.voidklub.com/play [M].** Årsaken er manglende WebGL. Uten WebGL kaster three.js «Error creating WebGL context», og hele siden faller. Med programvarebasert WebGL virker den. Arbeidskopien viser nå en forklarende melding i stedet. Rettelsen ble lagt ut 27. desember.

## Rangert tabell

Sortert etter synlig gevinst mot tid. «Endret» er andelen av figurens piksler som endrer seg tydelig (mer enn 8 av 255). Tiden er tillegget per bilde på denne Macen (M2 Max, 3200×2000), målt med ett tillegg om gangen **[M]**. Et bilde ved 60 bilder/s har 16,7 ms til rådighet.

| # | Endring | Endret, ansikt | Endret, standard | Tid | Arbeid | Ny eksport | Valg |
|---|---|---|---|---|---|---|---|
| 1 | Hele ansiktet deltar og går lenger (kjeve, begge sider, kinn) | 25 % | ikke målt på nytt | 0,0 ms | Middels | Ja | På |
| 2 | Raskere respons, ulik per del av ansiktet | Bevegelse | Bevegelse | ikke målbar | Lite | Nei | På |
| 3 | Portrettlinse i nærbilde | 27 % | 0 % | −0,8 ms | Lite | Nei | På |
| 4 | Kontaktskygger og lys nedenfra | 10 % | 25 % | 0,0 ms | Lite | Nei | På |
| 5 | Rynker som følger uttrykket | 2,6 % | 0,3 % | 0,1 ms | Middels | Ja | På |
| 6 | Øyne: dybde i iris, våt kant, lokkskygge | 0,7 % | 0,1 % | 0,0 ms | Middels | Ja | På |
| 7 | Mørkere munnhule | 2,3 % | 0,3 % | 0,0 ms | Lite | Nei | På |
| 8 | Liv: små blikk og hoderørsler, ikke i REST | Bevegelse | Bevegelse | 0,2 ms | Lite | Ja | På |
| 9 | Lys som sprer seg i huden, ører som slipper lys gjennom | 10 % | 1,4 % | 0,65 ms | Stort | Ja | På |
| 10 | Kroppsbevegelser koblet til musikk | Bevegelse | Bevegelse | 0,1 ms | Middels | Nei | På |
| 11 | Porer | 0,1 % | 0 % | 0,0 ms | Lite | Ja | Av |
| 12 | Fokus og korn | 4 % | 3 % | 1,1–2,3 ms | Lite | Nei | Av |
| 13 | Filmtoner (AgX) | 99 % | 89 % | 0,0 ms | Lite | Nei | Av |

Portrettlinsen er raskere fordi den beskjærer deler av kroppen som da ikke tegnes. Øynene endrer få piksler, men det er der man ser først. Den nye modellen alene koster rundt 0,1–0,2 ms og gir jevn hodeform i stedet for synlige kanter.

**Hele kombinasjonen [M]**

| | I dag | Testversjon |
|---|---|---|
| Standardvisning uten grense | 319 bilder/s (3,1 ms) | 247 bilder/s (4,0 ms) |
| Nærbilde uten grense | 319 bilder/s | 319 bilder/s |
| Tegnekall, standard / nærbilde | 45 / 42 | 50 / 29 |
| Trekanter, standard | 131 500 | 213 700 |
| Teksturminne, med kjole i begge | 1081 MB | 1209 MB |
| Lasting lokalt | 2,7 s | 2,6 s |

**Fra lyd til uttrykk [M].** Kunstig basslyd hvert sekund, signalet «Low», tid fra lyden når siden:

| | I dag | Testversjon |
|---|---|---|
| Munn 50 % / 90 % åpen | 99 / 200 ms | 50 / 100 ms |
| Smil 50 % / 90 % | 100 / 217 ms | 66 / 133 ms |

Dagens utjevning er dessuten knyttet til bildefrekvensen, så ansiktet reagerer tregere på en treg maskin. Den nye følger klokka.

## Hva som falt ut, og hvorfor

- **Porer [M]:** Synes bare når ett øye fyller skjermen. Kriteriet var ansikt eller standardvisning.
- **AgX-toner [M]:** Bleker huden og gjør det svarte grått.
- **Fokus og korn [M]:** Dyrest av alt og nesten usynlig.
- **KTX2-teksturer [M]:** Den gode varianten ga nesten like bilder (53 dB på farge, 45 dB på relieff), men filene ble rundt 45 % større på hodets farge- og relieffkart. Den lille varianten er synlig dårligere på relieff (35 dB). Grafikkminnet ville falt til omtrent en firedel **[R]**. Mest aktuelt hvis mobiler krasjer.
- **Meshopt og Draco [R]:** Ikke testet. Bare rundt 13 MB av filen er geometri og animasjon, og den er alt pakket tettere.
- **WebGPU/TSL [R]:** Ikke testet. Ingen av effektene trengte det, og hudkoden måtte skrives om.
- **Hudspredning i skjermbildet [R]:** Ikke testet. Varianten i hudteksturen koster likt uansett kamera og lekker ikke over kanter.
- **Bildebasert lys på huden [R]:** Ikke testet. SPEC lyses av lyd mot svart bakgrunn, og et fast omgivelseslys ville svekket det. Øynene og tåreflaten har det.
- **`spec-realism.js` og `pore.png`:** Finnes ikke på Macen. Jeg bygget ideene på nytt ut fra beskrivelsen din; din egen fil er ikke prøvd.

## Det vi ikke vet

- Ytelse på telefon, svakere maskiner, Safari og Firefox. Alt er målt i Chromium på denne Macen.
- Forsinkelse i mikrofon og lydkort. Målingen starter når lyden når siden. Analysevinduet på 4096 punkter gir trolig noen titalls ms til **[R]**.
- Hvordan bevegelsen kjennes med din egen musikk over tid. Jeg har sett korte serier med testlyd.
- Lastetid over nett. Den nye filen er 20 % mindre.

## Bestemt av deg

- Lisensen har du kontroll på, og den er tatt ut av rapporten.
- Uttrykkene skal være mer ekstreme. Gjort.
- Små blikk og hoderørsler når musikken er stille, men ikke i REST. Gjort.
- Hun blunker bare når musikken styrer det. Gjort.
- Hår er droppet og filene slettet.
- Wireframe er fortsatt på som standard.
- Kroppen skal kunne kobles til musikken. Gjort, se «Kroppen følger musikken».

Det som gjenstår, er å laste opp modellfilen, og å bestemme om testversjonen skal bli standard for alle.

## Filer

- Ny modell, ved siden av originalen: `/Users/wiig/Documents/Female-realism-v1.glb`. En kopi ligger i `public/models/` for lokal test.
- Eksport som kan kjøres på nytt: [scripts/avatar-export/](scripts/avatar-export/README.md)
- Testversjonen: [lib/render/lab/](lib/render/lab/), forklart i [docs/REALISM_LAB.md](docs/REALISM_LAB.md)

Kildemappen `girl-rigged/` er ikke endret og bør ikke legges i Git. Koden er lagt ut 27. desember 2026, men vises bare med `?lab` i adressen. Den levende modellen er ikke byttet.
