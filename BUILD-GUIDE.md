# Mirror card: build guide

A stainless steel payment card for the browser. It tilts under the cursor or a finger, uses the webcam as its reflection, flips when you drag it, shows fingerprints where the light catches them, and taps on a payment terminal. This guide explains how to build it: what it does, and how each part works with the values that make it feel right. The finished source is in this repository.

There are two ways to use it:

- **Run the finished demo.** In this repository, run `npm install` and then `npm run dev`, and open http://localhost:5179.
- **Build it yourself, or in another codebase.** Follow Part 2 in order. Each step says what to build, the values that matter, and which file in this repository has the finished version (listed in Part 3).

To have an AI coding assistant such as Claude build it in your codebase, give it this guide and ask it to follow Part 2, using this repository's files as the reference.

## Contents

- Part 1: What you're building
- Part 2: Build it step by step
  1. Set up the project
  2. Share one camera stream
  3. Build the card's layers
  4. Make it move
  5. Flip it by dragging
  6. Write the metal shader
  7. Add stains
  8. Add the holographic and CD finishes
  9. Add edge thickness and the CSS fallback
  10. Add motion blur
  11. Add the tap sound
  12. Tilt it with the phone
  13. Design the card faces
  14. Build the demo page
  15. Add the Pay experiment
  16. Adapt it for phones
  17. Serve it to phones over https
  18. Check it
- Part 3: The source in this repository

## Part 1: What you're building

**The card** is one React component, `TiltCard`, in a single file with no dependencies beyond React 18. It injects its own CSS.

- **Size:** real card proportions, 53.98 × 85.60 mm (ID-1), portrait or landscape. In the demo it's 300px wide in portrait, with an 18px corner radius (a real card's 3.18 mm).
- **Reflection:** the front camera, mirrored like a real mirror, slides across the steel as the card tilts. Without a camera it reflects a painted photo studio.
- **Finishes:** silver (the default), platinum, space grey, black, gold, rose gold, holographic foil, and a 90s compact disc.
- **Surfaces:** polished, satin (bead-blasted) or brushed, each with a roughness from fine to coarse.
- **Stains:** fingerprints, smudges, water spots and scratches, each from 0 to 1. They stay faint until the light catches them.
- **Weight:** a visible edge thickness, heavy springs, and a tap that pushes the card away under the finger.
- **Flip:** drag sideways and it turns under the pointer, then carries its momentum. Double-click also flips it.
- **Extras:** motion blur on fast flips, an optional synthesised tap sound, phone tilt from the gyroscope, and laser-etched text with the `mtc-engrave` class.
- **Fallbacks:** a CSS version when WebGL isn't available, and no movement with reduced motion.

**The demo page** is a dark, full-height app around the card.

- The card sits centred on a stage, with a settings panel on the right. S hides the panel, F flips the card and P pays.
- The settings have four sections: Card, Stains, Engraving and Feel.
- **Pay:** a payment terminal slides in, a hand carries the card to it, the card taps, the payment is approved, and everything returns.
- **Phones:** the settings become a bottom sheet, the controls get bigger, and tilting the phone tilts the card.

## Part 2: Build it step by step

### 1. Set up the project

1. Create a Vite project with React and TypeScript, and pin these exact versions: `vite` 5.4.21, `react` and `react-dom` 18.3.1, `typescript` 5.6.3, `@vitejs/plugin-react` 4.3.4, `@types/react` 18.3.12 and `@types/react-dom` 18.3.1.
2. Use strict TypeScript, with `noUnusedLocals` and `noUnusedParameters` on.
3. Add these scripts:
   - `dev`: `vite --port 5179 --strictPort`
   - `build`: `tsc --noEmit && vite build`
   - `typecheck`: `tsc --noEmit`
   - `phone`: see step 17
4. In `index.html`, set the viewport to `width=device-width, initial-scale=1, viewport-fit=cover`, so phones report their safe areas. Load Geist (400, 500, 600, 800) and Geist Mono (400, 500) from Google Fonts.
5. In `vite.config.ts`, set `base: "./"` for builds, so `dist/` works from any folder or web host.
6. In `src/main.tsx`, render `<Demo />` inside `StrictMode`. Everything below has to survive StrictMode's double mount: the camera, animation frames and WebGL contexts.

The files:

| File | What it holds |
| --- | --- |
| `src/components/tilt-card.tsx` | The card: camera, phone tilt, sound, shader, faces and the component |
| `src/demo.tsx` | The demo page: card faces, settings panel and the Pay sequence |
| `src/demo.css` | Demo styles, including the phone layouts |
| `src/pay-terminal.tsx` | The payment terminal and its sounds |

### 2. Share one camera stream

1. Keep the camera in a module-level store that every card shares, so ten cards still mean one prompt and one stream. Read it with `useSyncExternalStore`, and expose it as `useMirrorCamera()`, which returns `{ status, stream, start, stop }`.
2. Ask for `{ audio: false, video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } } }`.
3. Track these statuses:

   | Status | When |
   | --- | --- |
   | `idle` | Not started, or turned off |
   | `requesting` | The permission prompt is open |
   | `live` | Streaming |
   | `denied` | `NotAllowedError` or `SecurityError` |
   | `unavailable` | Any other error, or the camera stopped |
   | `unsupported` | No `navigator.mediaDevices`, for example on plain http |

4. Each card holds the camera while it's mounted. When the last card unmounts, stop the tracks after a 400 ms grace period, so StrictMode and fast refresh don't blink the camera light. If every card unmounted while the prompt was open, stop the stream as soon as it arrives.
5. A card starts the camera when it mounts with `reflection="camera"` (the default).
6. Feed the stream to a hidden, muted, `playsInline` `<video>` on each face. The shader reads it as a texture.

### 3. Build the card's layers

Build the DOM from the outside in:

1. **`.mtc-root`** is the hit area, and it never moves. The pointer handlers live here, and the pointer is measured against it, so the tilt can't feed back into itself. It sets `--mtc-perspective`, 1200px by default.
2. **`.mtc-stack`** holds the card and its motion-blur copies (step 10).
3. **`.mtc-surface`** is the card itself, sized by the `className` and `style` you pass. Use `transform-style: preserve-3d`. Its transform comes from CSS custom properties that the animation loop writes every frame:
   - `--mtc-rx`, `--mtc-ry` and `--mtc-flip` for the rotations
   - `--mtc-scale`
   - `--mtc-hover` for the light, from 0 to 1
   - `--mtc-px` and `--mtc-py` for the pointer, in %
4. **Edge slices** sit between the faces (step 9).
5. **Two faces** sit half the thickness in front of and behind the middle: the front at `translateZ(thickness / 2)`, and the back at `rotateY(180deg) translateZ(thickness / 2)`. Each face has:
   - a clip layer holding the CSS fallback layers (a reflection with the studio and the video inside, then tint, glaze, grain, sheen, and a soft and a hot spotlight), with the WebGL `<canvas>` on top of them
   - a rim
   - the content: `children` on the front and `back` on the back

Write the per-frame values to CSS custom properties, not React state. React only re-renders when props change. Inject the component's CSS once, as `<style id="mirror-tilt-card-styles">` in `<head>`, so the component stays a single file.

### 4. Make it move

1. Animate five channels with springs in one `requestAnimationFrame` loop, and stop the loop when everything settles:
   - `rx` and `ry`: tilt
   - `s`: scale
   - `hover`: how strongly the light shows
   - `flip`
2. Each frame, for each channel: `accel = stiffness × (target − current) − damping × velocity`, then velocity += accel × dt, then current += velocity × dt. Cap dt at 1/30 s. A channel has settled when its velocity and its distance from the target are both under 0.002.
3. Use these springs. They're heavier than a typical interface spring, so the card feels like 18 g of steel rather than plastic.

   | Channel | Stiffness | Damping |
   | --- | --- | --- |
   | `rx`, `ry` | 150 | 17 |
   | `s` | 300 | 24 |
   | `hover` | 170 | 26 |
   | `flip` | 95 | 13 |

4. **Pointer:** take the pointer's position across the card as x and y, from 0 to 1. With `effect="evade"` (the default), the card tilts away from the cursor: target `ry = (2x − 1) × limit` and `rx = −(2y − 1) × limit`. `"gravitate"` flips both signs. The tilt limit is 15° and the hover scale 1.05.
5. **Press:** scale to 0.97 × the hover scale, and kick the tilt velocity by up to 70°/s, more the further from the centre you press, so a tap pushes the card away under the finger and it rocks back on its own weight. On touch, vibrate for 8 ms.
6. **Leave:** the targets go back to no tilt, scale 1 and hover 0.
7. **Reduced motion:** a tilt limit of 0, scale 1, and no push.

### 5. Flip it by dragging

1. A press turns into a grab once the pointer moves more than 6px sideways, and further sideways than up or down. Capture the pointer then, and start measuring from that point so the card doesn't jump.
2. Dragging 80% of the card's width turns it 180°. While you drag, the flip follows the pointer directly, without the spring. The card leans slightly from the grip (`rx = −(2y − 1) × limit × 0.35`) and doesn't tilt sideways.
3. Keep the last 100 ms of angle samples. On release, the velocity is the change in angle over that time, clamped to ±1800°/s. The card lands on whichever face is nearest to `current angle + velocity × 0.12`, at most two half-turns from where the drag started. Hand that velocity to the flip spring, so a flick carries through and overshoots slightly before it settles.
4. A double-click flips the card, but ignore double-clicks within 500 ms of a drag, because two quick drags also make a double-click.
5. Support controlled use (`flipped` and `onFlip`) and uncontrolled use (`defaultFlipped`). When asked for a side, keep turning forward from where it is, keeping any whole turns from earlier drags.
6. Give the root `touch-action: pan-y`, so sideways drags turn the card and vertical drags still scroll the page. The demo doesn't scroll, so it sets `touch-action: none` and a finger can tilt the card in any direction.

### 6. Write the metal shader

Each face is one WebGL 1 fragment shader drawn over a full-face quad. A small renderer class per face (`MetalRenderer`) owns the context and redraws only when needed: when the card moves, while a camera frame is attached, or while the camera fades in. It pauses when the face is off screen (`IntersectionObserver`), resizes with the face (`ResizeObserver`), and on `webglcontextlost` hands the face over to the CSS fallback.

The uniforms carry the face's tilt (the back's is turned half a revolution), the pointer, the hover, the video texture, the finish and surface parameters, the stain amounts, the side, and a seed made from the card's id.

For each pixel, in this order:

1. **Bevel.** A narrow polished bevel rolls away from the viewer around the rounded edge.
2. **Surface normal.** Start with a small slope away from straight up. Polished adds "orange peel", a low-frequency waviness from fractal noise. Satin tips every pixel a little differently, like the facets of bead blasting. Brushed adds grooves about every 2px.
3. **Camera reflection.** Reflect the view ray off the tilted surface and look up the mirrored camera frame along it, with the reflected scene 0.75 card heights away (`DEPTH`). The card's height spans part of the camera frame, more on tall cards so a face fits. Rough surfaces average a jittered disc of samples, which reads as fine grit. Past the edge of the camera's view, the painted studio takes over.
4. **Studio.** A painted room (bright ceiling, dark floor, a horizon line and a window) and three softboxes just outside the card. The bevel catches the softboxes at rest, and a tilt sweeps them across the face. Brushed grooves smear them across the grain.
5. **Cursor light.** A highlight under the pointer. Brushed grooves stretch it across the grain, and rougher surfaces spread it wider and dimmer.
6. **Holographic or CD** (step 8).
7. **Metal.** Tint the reflection with the metal's colour (F0), whiter at grazing angles. Take some colour out of the camera image for each finish, tone-map with ACES, convert to sRGB and add a little per-pixel grain.
8. **Stains** (step 7).

The finishes (F0 is linear RGB):

| Finish | F0 | Camera desaturation | Exposure | Softbox gain |
| --- | --- | --- | --- | --- |
| Silver | 0.86, 0.88, 0.90 | 0.15 | 1.25 | 1 |
| Platinum | 0.84, 0.82, 0.78 | 0.35 | 1.25 | 1 |
| Space grey | 0.20, 0.21, 0.225 | 0.5 | 1.3 | 1.2 |
| Black | 0.12, 0.125, 0.135 | 0.55 | 1.5 | 1.35 |
| Gold | 1.0, 0.74, 0.33 | 0.7 | 1.1 | 1 |
| Rose gold | 0.96, 0.62, 0.52 | 0.7 | 1.1 | 1 |
| Holographic | 0.84, 0.85, 0.88 | 0.35 | 1.2 | 1.05 |
| CD (aluminium under clear plastic) | 0.88, 0.89, 0.92 | 0.25 | 1.2 | 1 |

The surfaces, at roughness 0.5:

| Surface | Highlight width | Reflection blur | Other |
| --- | --- | --- | --- |
| Polished | 0.045 | None | Orange peel 0.0035 |
| Satin | 0.16 | 0.04 | Facet sparkle 0.05, softer softbox edges |
| Brushed | 0.05 across the grain, 0.42 along it | 0.004 across, 0.07 along | Grooves |

Roughness r, from 0 to 1, scales the blur by f = 0.3 + 1.4r and the highlight width by √f. A polished mirror stays sharp at any roughness.

**Engraving.** Text with the `mtc-engrave` class looks laser-etched: frosted, non-reflective, and the colour of bare steel. On coated finishes the laser burns through to the steel underneath, so the etch shows silver.

### 7. Add stains

1. `wear` takes one number, which sets every stain (water spots at 60% of it), or an object: `{ fingerprints, smudges, waterSpots, scratches }`, each from 0 to 1.
2. **Fingerprints:** up to five, appearing one by one as the amount rises. Skin oil leaves broken ridges, not clean rings. The back carries the other hand's prints, where fingers hold the card opposite the thumb.
3. **Smudges:** grease patches that spread as the amount rises, with cloth-wipe streaks through them.
4. **Water spots:** dried drops at two sizes, each with a mineral rim and a faint film inside. Real drops are never round, so wobble each outline with two octaves of noise.
5. **Scratches:** one short random stroke in some cells of a grid, denser as the amount rises.
6. Every stain mostly shows where light catches it, so the card looks clean at rest and the cursor reveals the marks. Each finish and surface sets how readily stains and scratches show.
7. Place the stains from the card's seed, so two cards never match.

### 8. Add the holographic and CD finishes

**Holographic.** A thin-film rainbow tints the reflection and sweeps across it as the card tilts. On top sits a mosaic of 1 mm diffraction gratings that flash spectral colours as the light angle changes, with a rainbow halo around the cursor light.

**CD.** The disc's tracks are a diffraction grating running in circles, so light splits into radial rainbow spokes through the centre, and the spokes swing round as the card tilts.

- Three lights feed it: a room light above, the tall softbox on the left, and the cursor while it's over the card.
- Light only reaches the eye where it's diffracted along the radius, which makes a sharp spoke and a wider fan.
- The first order runs violet to red outward, and a fainter second order repeats it.
- The tracked surface is a little darker than plain silver, so the colours stand out.
- There's no hub: the tracks run right to the centre, with faint recording zones across them.

### 9. Add edge thickness and the CSS fallback

1. **Edge:** stack 2 to 12 slices (`.mtc-edge`), one per pixel of thickness, at evenly spaced `translateZ` between the faces, so a milled edge shows as the card tilts and flips. The default thickness is 6px.
2. **CSS fallback:** when WebGL isn't available, an oversized reflection layer (the video, or a painted studio) slides 0.9% of its size per degree of tilt, up to 13%, under tint, glaze, grain, sheen and spotlight layers. Brushed smears it with an SVG blur filter (`stdDeviation="0.5 6"`).

### 10. Add motion blur

1. A camera's shutter stays open for a moment, so a card that turns while it's open lands on the film at every angle in between. While the card turns over fast, draw it seven times per frame, the card itself plus six copies, spread across a 1/45 s shutter and centred on the real card.
2. Add the copies together like light on film: `mix-blend-mode: plus-lighter` inside an isolated group. The card stays solid where every copy overlaps and fades into a smear where only some pass. The smear is widest when the card is side-on.
3. It starts when the card turns more than 1.5° while the shutter is open, reaches full strength at 6°, and stops growing at 40°. Slow turns don't trigger it.
4. The copies reuse the real faces' WebGL frames at half resolution instead of rendering the metal again. Shift their timing slightly every frame and soften them just enough that they merge into one smear instead of showing as steps. Give them fewer edge slices (at most 6).
5. Hide the copies at rest, so the resting card renders exactly as before. Leave it off with reduced motion and in the CSS fallback. It's off by default; the demo turns it on.

### 11. Add the tap sound

1. Synthesise it with Web Audio, with no audio files: a few inharmonic modes of a steel plate damped by the fingers holding it, a band-limited fingertip click and a low knock for weight, all through a low-pass filter.
2. `tapTone`, from 0 to 1, moves it from a dull thock (low pitch, short ring, highs filtered out) to a bright ring. Taps near the edge come out higher and shorter than taps in the middle. The holographic foil damps the ring slightly.
3. Browsers only start audio after a gesture, so resume the audio context when the pointer lifts. The sound is off by default, and the demo leaves it off.

### 12. Tilt it with the phone

1. Expose `usePhoneTilt()`, which returns `{ status, request }`:
   - `unsupported` on anything without a touch screen (`pointer: coarse`) and `DeviceMotionEvent`
   - `prompt` while iOS is waiting for permission
   - `on` once readings can arrive
   - `denied` after a "Don't Allow"
2. iOS only shows its prompt from a tap, so on `prompt` show a "Tilt with your phone" button that calls `request` (`DeviceMotionEvent.requestPermission()`). iOS remembers a "Don't Allow" until the browser is fully closed and opened again, so say that when it happens.
3. Read `rotationRate` from `devicemotion`, in degrees per second. The gyroscope reports in the phone's own axes, so turn them to match the screen: at 90°, (−γ, β); at 180°, (−β, −γ); at 270°, (γ, −β); otherwise (β, γ).
4. Add up how far the phone has turned lately, and let it ease back to zero: `turned = (turned + rate × dt) × e^(−dt / 2.5)`, with dt capped at 0.1 s. So the card rests level however the phone is held, and only a turn tilts it.
5. Tilt by `rx = turned.x × 0.8 × dir` and `ry = −turned.y × 0.8 × dir`, clamped to the tilt limit. dir is 1 for evade and −1 for gravitate, so by default the card keeps its place in the room as the phone turns.
6. Put the light where a cursor would be to cause the same tilt, and bring it up as the card leans: hover = smoothstep(0.1, 0.7, distance from centre) × 0.85. Skip changes under 0.05° of tilt or 0.01 of hover.
7. A finger on the card takes over from the gyroscope. Leave it off with reduced motion.

### 13. Design the card faces

Everything printed on the steel is etched (`mtc-engrave`). Only the signature strip isn't.

**Front** (no card number):

- The "mirror" wordmark runs up the left edge, with a small "debit" label.
- The chip sits where ISO 7816 puts the contacts on a portrait card.
- The holder's name and IBAN are etched bottom-right. The IBAN is grouped in fours: three groups per line in portrait, one line in landscape.
- The Visa mark sits bottom-right, about 11 mm wide, roughly half the usual size. It's set in heavy italic type and etched like the rest, so it approximates the wordmark rather than using Visa's artwork. Use Visa's brand files for anything beyond a mockup. A switch turns it off.

**Back** (no magnetic stripe):

- Card number, Valid thru, CVC and BIC run across the top.
- A white signature strip runs along the bottom, reading "Authorised signature · Not valid unless signed", signed in black ink with an illegible scribble (an SVG path) and an underline swash.
- A legal line: "Issued by mirror to {name}. Stainless steel, 18 g. If found, please return it."

**Sample data:** card number 4000 1234 5678 9010, valid thru 11/30, CVC 123, BIC MIRRGB2L. The IBAN `GB05 MIRR 6016 1331 9268 19` belongs to a fictional bank code (MIRR). Its check digits are valid, but no such account exists.

**Size on the stage:** the stage is a size container, so the card fits it with container units. Portrait is `min(300px, 80cqw, (100cqh − room below) × 53.98 / 85.6)` wide, and landscape `min(460px, 86cqw, (100cqh − room below) × 85.6 / 53.98)`. The room below the card is 96px. Under the card, a spec line reads "53.98 × 85.60 mm · 0.8 mm · 18 g steel".

### 14. Build the demo page

**Layout**

- A full-height grid: `minmax(0, 1fr) 440px`. Closing the panel animates it to `minmax(0, 1fr) 0px` over 0.45 s with `cubic-bezier(0.2, 0.8, 0.2, 1)`, and the card moves to the centre of the screen.
- The stage holds the title ("Experiment · Tilt card" over "Mirror card"), a Settings button showing its S shortcut, the card, a hint line, and a Pay button with the amount ($35.48) and its P shortcut.
- Colours: background `#0b0c0f`, panel `#101115`, surfaces `#16181d` and `#24272e`, text `#eceef2`, muted `#8d939e`, lines `rgba(236, 238, 242, 0.09)`, live `#6fd39a`, warning `#f0b36a`. Geist at 15px with 1.55 line height, and Geist Mono for numbers.
- Write two versions of any copy that mentions input. `.on-pointer` shows by default and `.on-touch` under `(hover: none)`.

**Settings panel**

- An `aside` that scrolls on its own. While it's hidden, make it `inert`, and if focus was inside it, hand focus back to the Settings button. Remember open or closed in `localStorage`, inside try/catch.
- At the top: a short lede, then a camera status line with an action button. Its copy:
  - Off: "Camera off. The card reflects a photo studio instead." [Turn on camera]
  - Requesting: "Waiting for camera permission…"
  - Live: "Camera on. Tilt the card and watch your reflection slide across the steel." [Turn off]
  - Denied: "Camera blocked. Allow it for this site from the address bar, then try again." [Try again]
  - Unavailable: "No camera found, or another app is using it." [Try again]
  - Unsupported: "This browser can't open the camera here. Open the page on localhost or https."
- The controls:

  | Section | Control | Values | Default |
  | --- | --- | --- | --- |
  | Card | Finish | Eight swatches | Silver |
  | Card | Surface | Polished, Satin, Brushed | Satin |
  | Card | Roughness | 0 to 1, labelled in grit (below) | 0.5 |
  | Card | Side | Front, Back | Front |
  | Card | Orientation | Portrait, Landscape | Portrait |
  | Card | Thickness | 2 to 12 px | 6 |
  | Card | Visa mark | On, Off | On |
  | Stains | Preset | New, Daily, Stained, Neglected | Stained |
  | Stains | Fingerprints, Smudges, Water spots, Scratches | 0 to 100% | From the preset |
  | Engraving | Name | Up to 26 characters, the most a card's magnetic track holds | The holder's name |
  | Engraving | IBAN | Grouped in fours as you type, mod-97 checked | The sample IBAN |
  | Feel | Phone tilt (phones only) | On, Off | On |
  | Feel | Tilt direction | Evade, Gravitate | Evade |
  | Feel | Tilt limit | 4 to 30° | 15° |
  | Feel | Cursor light ("Spotlight" on touch) | On, Off | On |
  | Feel | Motion blur | On, Off | On |
  | Feel | Payment sound | On, Off | On |

- The stain presets, as fingerprints / smudges / water spots / scratches: New 0 / 0 / 0 / 0, Daily 0.3 / 0.25 / 0.1 / 0.3, Stained 0.7 / 0.65 / 0.45 / 0.6, Neglected all 1.
- Roughness labels: polished reads "No. 8 mirror" below 0.5 and "No. 7 reflective" from 0.5. Satin reads "N grit bead blast", where N = 320 − 260r rounded to tens. Brushed reads "N grit belt", where N = 240 − 180r.
- The IBAN hint says when an IBAN is too short ("An IBAN has 15 to 34 characters") or when "The check digits don't match this IBAN".
- At the bottom: "The video stays in this browser tab. Nothing is recorded, saved or sent anywhere."

**Keys:** S shows and hides the settings, F flips the card and P pays. Ignore them while typing in a field, with a modifier key held, or during Pay.

### 15. Add the Pay experiment

**The terminal** (`src/pay-terminal.tsx`) is seen from above as it lies on the counter: a white plastic body, a receipt slot on top, a side key, a black glass screen and a chip slot. It has no brand marks. Its screen has three states:

- **Tap:** a contactless symbol, the amount, and "Tap, insert or swipe".
- **Processing:** the amount and a spinner.
- **Approved:** green, with a check mark, "Approved" and "Thank you, {first name}".

**The sequence** runs with the Web Animations API on a wrapper around the card (`.flight`):

1. **Arrive (820 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`).** The terminal slides down from the top while the view pulls back, so the card shrinks to true scale (its short side about 64% of the terminal's width) and settles below the terminal.
2. **Approach (1000 ms).** The card is picked up and carried to the reader:
   - It follows a curve, a quadratic Bézier bent by a control point beside the midpoint (arc 0.14).
   - Its speed follows a minimum-jerk profile, `t³(10 − 15t + 6t²)` applied to t^0.9, for top speed a little early and then a long, gentle arrival.
   - It lifts 6% off the counter and back down along a sine curve, tips 9° in 3D, and rolls 2.5°.
   - A landscape card turns to vertical in the first 70% of the move, as a wrist would.
   - It lands at 1.03× scale, just above the glass, and high on the screen, so the amount and status stay visible below it.
3. **Read (1150 ms).** The card presses to 97% and back over 300 ms, and the shadow tightens. The reader beeps (a 2350 Hz square wave through a 3.4 kHz low-pass, 150 ms long), phones vibrate for 12 ms, and the screen shows "Processing".
4. **Approved (750 ms).** The screen turns green, and a rising two-note chime plays: 1318.5 Hz, then 1760 Hz, with a faint 3520 Hz shimmer on the second note.
5. **Return.** The card is carried back below the terminal along a slightly different curve (900 ms, arc −0.12, 5% lift, 7° tip, −2° roll). Then the view returns as the terminal slides away (820 ms).

While it runs, hide the title, the Settings button, the spec, the hint, the tilt button and the Pay button. With reduced motion, every move takes 1 ms. The beep and chime follow the Payment sound switch, and the card itself makes no sound. On a phone with the settings sheet open, close the sheet and wait 500 ms before measuring.

### 16. Adapt it for phones

1. **Below 960px wide** the settings become a bottom sheet. On a first visit they start closed, so the card fills the screen. While the sheet is open, the title, the Settings button and Pay step aside (fade out, then become hidden), so the card gets the space above the sheet. The sheet's header shows a Done button instead of the "S to hide" hint.
2. **Phones on their side** (at most 959px wide and 520px tall, in landscape) show a side panel `min(360px, 46vw)` wide instead.
3. **Room under the card:** grows from 96px to 156px while the "Tilt with your phone" button shows, so Pay never covers it.
4. **Under `(pointer: coarse)`:** 16px text inputs (smaller ones make iOS zoom in), 44px-tall switches, 40px-tall range inputs, and taller segmented buttons.
5. **Under `(hover: none)`:** reset the hover styles, so they don't stick after a tap.
6. **Everywhere:**
   - `overscroll-behavior: none` and no tap highlight
   - padding from `env(safe-area-inset-*)`
   - `minmax(0, 1fr)` grid columns, and finish swatches that can shrink, so nothing overflows at 360px wide
7. **Under 560px wide** the terminal is bigger: `min(340px, 72cqw, calc(34.8cqh + 29px))` wide.

### 17. Serve it to phones over https

Phones only allow the camera and the motion sensors on https pages.

1. Add a `phone` script: `PHONE=1 vite --port 5181 --strictPort`.
2. In phone mode, set `server.host: true` and `server.https` with a self-signed certificate. Give it its own `cacheDir` (`node_modules/.vite-phone`), so it can run beside `npm run dev` without the two racing.
3. On the first run, make the certificate with the machine's own `openssl`: `req -x509 -newkey rsa:2048 -nodes -sha256 -days 365`. List every IPv4 address of the machine in its subjectAltName, and save it to `.cert/key.pem` and `.cert/cert.pem`.
4. Keep `.cert/` private and out of version control. Vite's default `server.fs.deny` already refuses to serve `*.pem` files.
5. Use Vite 5.4.21 or later before exposing the dev server on a network. Older 5.4 releases let anyone on the network read files.
6. The phone warns about the certificate once. In Chrome tap Advanced, then Proceed. In Safari tap Show Details, then visit this website.

### 18. Check it

- **Desktop:** the card rests at 300 × 476px with the settings open. The camera prompt appears, the tilt follows the cursor, a drag flips the card with momentum, the S, F and P keys work, and Pay runs from start to finish.
- **Phone sizes** (390 × 844, 360 × 780, and 844 × 390 on its side): the sheet starts closed, Done closes it, nothing overflows, and text inputs are 16px.
- **Fallbacks:** with the camera off, the card reflects the studio. Without WebGL, the CSS version takes over. With reduced motion, the card doesn't tilt and Pay's moves are instant.
- **Build:** `npm run build` type-checks and builds.

## Part 3: The source in this repository

| File | What it holds |
| --- | --- |
| [`README.md`](README.md) | How to run it, the component's props, and how it's rendered |
| [`package.json`](package.json) | Scripts and exact dependency versions |
| [`vite.config.ts`](vite.config.ts) | Dev server, the https phone mode and relative build paths |
| [`tsconfig.json`](tsconfig.json) | TypeScript settings |
| [`index.html`](index.html) | Page shell and fonts |
| [`src/main.tsx`](src/main.tsx) | Mounts the demo |
| [`src/components/tilt-card.tsx`](src/components/tilt-card.tsx) | The card component |
| [`src/demo.tsx`](src/demo.tsx) | The demo page |
| [`src/demo.css`](src/demo.css) | Demo styles |
| [`src/pay-terminal.tsx`](src/pay-terminal.tsx) | The payment terminal and its sounds |

To run it, you need Node.js 18 or newer:

```bash
npm install
npm run dev
```

Then open http://localhost:5179 and allow the camera. `npm run phone` serves the demo to phones on the same Wi-Fi, and `npm run build` makes a static site in `dist/`.
