# Mirror tilt card

A stainless steel tilt card that uses your webcam as its reflection. It has a front and a back, stains you can dial in, a holographic finish, real edge thickness, motion blur when it flips fast, tilt from a phone's gyroscope, and a metallic tap sound.

```bash
npm install
npm run dev     # http://localhost:5179
npm run build   # a static site in dist/ that works from any folder or web host
```

The camera only works on `localhost` or `https`. The browser asks for permission once. Sound starts after your first click or tap on the page, as browsers require.

### On your phone

```bash
npm run phone   # https://<your Mac's Wi-Fi address>:5181
```

Open the Network address it prints on a phone that's on the same Wi-Fi. Phones only allow the camera and the motion sensors on https pages, so the first run makes a self-signed certificate with the Mac's own `openssl` and keeps it in `.cert/` for a year. Delete that folder to make a new one. The phone warns about the certificate once, because no certificate authority vouches for it: in Chrome tap Advanced, then Proceed; in Safari tap Show Details, then visit this website. Office and guest Wi-Fi networks sometimes stop devices reaching each other, in which case the page won't load.

## Usage

Copy `src/components/tilt-card.tsx` into your project. It needs only React 18+, and it injects its own CSS.

```tsx
import { TiltCard } from "@/components/tilt-card";

<TiltCard
  finish="holographic"
  texture="satin"
  wear={{ fingerprints: 0.7, smudges: 0.6, waterSpots: 0.4, scratches: 0.5 }}
  thickness={6}
  back={<div className="p-6">Card number, expiry, CVC</div>}
  className="w-[300px] aspect-[53.98/85.6] rounded-[18px]"
>
  <span className="mtc-engrave">YAZAN TABAZA</span>
</TiltCard>
```

`className` and `style` size the card, so set the width, aspect ratio and border radius there. Real cards have a 3.18 mm corner radius, which is about 18px on a 300px-wide portrait card.

Add `mtc-engrave` to any text that should look laser-etched: frosted, non-reflective, and the colour of bare steel. On coated finishes the laser burns through to the steel underneath, so the etch shows silver.

## Props

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `finish` | `"silver" \| "platinum" \| "space-grey" \| "black" \| "gold" \| "rose-gold" \| "holographic" \| "cd"` | `"silver"` | Colour of the steel, a holographic foil, or a 90s compact disc |
| `texture` | `"polished" \| "satin" \| "brushed"` | `"polished"` | Mirror polish, bead-blasted satin, or brushed grain |
| `roughness` | `number` | `0.5` | How coarse satin or brushed is, from 0 (fine) to 1 (coarse) |
| `wear` | `number \| { fingerprints, smudges, waterSpots, scratches }` | `0.35` | Stains, each from 0 to 1. A number sets them all |
| `thickness` | `number` | `6` | Edge thickness in pixels, seen as the card tilts and flips |
| `back` | `React.ReactNode` | | Content for the back. Drag the card sideways or double-click it to flip |
| `flipped` | `boolean` | | Show the back. Leave it out and double-click flips the card by itself |
| `defaultFlipped` | `boolean` | `false` | Start on the back when `flipped` is left out |
| `onFlip` | `(flipped: boolean) => void` | | Called when a drag or double-click turns the card over |
| `sound` | `boolean` | `false` | Play a metallic tap on click or tap (off by default; the demo leaves it off) |
| `tapTone` | `number` | `0.2` | Tap timbre, from 0 (a dull thock) to 1 (a bright ring) |
| `motionBlur` | `boolean` | `false` | Smear the card while it flips fast, as a camera's shutter would (the demo turns it on) |
| `phoneTilt` | `boolean` | `false` | On phones, tilt the card with the gyroscope. Turn the phone and the card keeps its place in the room; `"gravitate"` leans it with the phone instead. iOS asks permission first (see `usePhoneTilt()`) |
| `tiltLimit` | `number` | `15` | Maximum tilt angle in degrees |
| `scale` | `number` | `1.05` | Scale factor on hover |
| `perspective` | `number` | `1200` | Perspective distance in pixels |
| `effect` | `"gravitate" \| "evade"` | `"evade"` | Lean toward the cursor or tilt away from it |
| `spotlight` | `boolean` | `true` | The cursor acts as a light over the card |
| `reflection` | `"camera" \| "environment"` | `"camera"` | Reflect the viewer through the webcam, or a painted photo studio |
| `children` | `React.ReactNode` | | Front content |
| `className` | `string` | | Classes for the card |
| `style` | `React.CSSProperties` | | Inline styles for the card |

`useMirrorCamera()` returns `{ status, stream, start, stop }` for a camera status chip or an on/off toggle. Every card on the page shares one camera stream. `playCardTap(finish, tapTone)` plays the tap on its own, for example to preview a tone setting from a click.

`usePhoneTilt()` returns `{ status, request }`. `status` is `"unsupported"` on anything without a touch screen and motion sensors, `"on"` once readings can arrive, `"prompt"` while iOS is waiting for permission, and `"denied"` after a "Don't Allow". iOS only shows its prompt in response to a tap, so on `"prompt"` show a button that calls `request`. iOS remembers a "Don't Allow" until the browser is fully closed and opened again.

## The demo card

- **Front:** a numberless front. The wordmark runs up the left edge, the chip sits where ISO 7816 puts the contacts on a portrait card, and the holder's name and IBAN are etched bottom-right.
- **Back:** the card number, expiry, CVC and BIC run across the top. A white signature strip runs along the bottom, signed in black ink with an illegible scribble over the printed "Authorised signature" line. There's no magnetic stripe.
- **Layout:** the card sits centred on its own stage. The settings scroll in a panel beside it. Press S or use the Settings button to hide them, and the card moves to the centre of the screen. Press F to flip.
- **Phones:**
  - **First visit:** the card fills the screen and the settings start closed.
  - **Settings:** they open as a bottom sheet, and Done closes it. While the sheet is open, the title, Settings button and Pay step aside so the card gets the space above it. Pay puts the sheet away before it runs.
  - **Landscape:** a phone on its side shows the settings beside the card instead.
  - **Touch:** on the card, a finger tilts it in any direction and a sideways drag flips it. Text fields are 16px so iOS doesn't zoom in on them, and the controls are bigger for fingers.
- **Phone tilt:** on by default on phones (the Phone tilt switch under Feel turns it off). On iPhone, tap Tilt with your phone under the card and allow motion access.
- **Motion blur:** on in the demo. The Motion blur switch under Feel turns it off, so you can compare a fast flip with and without it.
- **Visa mark:** bottom-right, about 11 mm wide, roughly half the usual size. It's set in heavy italic type and etched like the rest of the front, so it approximates the wordmark rather than using Visa's official artwork. Use Visa's brand files for anything beyond a mockup. The Visa mark switch turns it off.
- **Engraving:** the name field allows 26 characters, the most a card's magnetic track holds. The IBAN field checks the mod-97 check digits as you type.
- **Sample data:** the default IBAN `GB05 MIRR 6016 1331 9268 19` belongs to a fictional bank code (MIRR). Its check digits are valid, but no such account exists. The card number is a well-known sample number.

## Pay experiment

Press **Pay** (or P) and the card pays on a terminal:

1. A white payment terminal slides down from the top of the page, seen from above as it lies on the counter. It has a receipt slot, a side key, a black glass screen and a chip slot. At the same time the view pulls back, so the card settles below the terminal at true scale.
2. The card is picked up and carried to the reader. It follows a gentle curve with a minimum-jerk speed profile, the smooth start and long, soft arrival of a hand reaching for something. It lifts slightly off the counter, tips a few degrees in 3D, and keeps its size. A landscape card turns to vertical early in the move, as a wrist would.
3. On contact the card presses against the glass and its shadow tightens. The reader beeps and shows "Processing".
4. The screen turns green with "Approved" and "Thank you, <first name>", and a two-note chime plays.
5. The card is carried back below the terminal along a slightly different curve. Then the view returns to normal as the terminal slides away.

The card aims high on the screen, so the amount and status stay visible below it. The beep and chime follow the Payment sound switch; the card itself makes no sound. The terminal lives in `src/pay-terminal.tsx`.

## How it's rendered

Each face is a WebGL fragment shader. If WebGL isn't available, a simpler CSS version takes over.

- **Reflection.** The webcam frame is flipped like a mirror and looked up along the reflected view ray, so your face slides across the steel as the card tilts. Past the camera's field of view, a painted studio fills in.
- **Studio lights.** Three softboxes sit just outside the card. The bevel catches them at rest, and a tilt sweeps them across the face.
- **Surfaces.** Polished has a faint waviness ("orange peel"). Satin averages a jittered disc of samples and scatters each pixel's normal, for the gritty look of bead blasting. Brushed adds grooves about every 2px that smear reflections across the grain.
- **CD.** The disc's tracks are a diffraction grating running in circles, so light splits into radial rainbow spokes through the centre. The spokes swing round as the card tilts, as on a 90s compact disc. Three lights feed it: a room light, the left softbox and the cursor. There's no hub; the tracks run right to the centre, with faint recording zones across them.
- **Holographic.** A thin-film rainbow tints the reflection and sweeps as the card tilts. On top sits a mosaic of 1 mm diffraction gratings that flash spectral colours, with a rainbow halo around the cursor light.
- **Stains.** Up to five fingerprints appear one by one. Grease smudges spread with cloth-wipe streaks through them. Water spots have wobbly mineral rims, and hairline scratches grow denser with the amount. All of them stay faint until the light catches them, and the back carries the opposite hand's prints.
- **Grab to flip.** Drag sideways and the card turns under the pointer. Let go and it carries its momentum to whichever side the throw reaches, so a flick can turn it right over. Vertical drags still scroll the page. The demo doesn't scroll, so there a finger can tilt the card in any direction.
- **Phone tilt.** The gyroscope reports how fast the phone is turning. Adding that up gives how far it has turned lately, and the total eases back to zero over a few seconds. So the card rests level however the phone is held, and only a turn tilts it. The readings are matched to the screen's orientation. The light sits where a cursor would be to cause the same tilt, and it comes up as the card leans. A finger on the card takes over from the gyroscope.
- **Motion blur.** A camera's shutter stays open for a moment, so a card that turns while it's open lands on the film at every angle in between. While the card turns over fast, six copies of it stand in for those angles: spread across a 1/45 s shutter and centred on the real card. The copies are added together like light on film (`mix-blend-mode: plus-lighter` inside an isolated group), so the card stays solid where every copy overlaps and fades into a smear where only some pass. The smear is widest when the card is side-on. The copies reuse the real faces' WebGL frames at half resolution rather than rendering the metal again. They shift slightly every frame and are softened just enough to merge into one smear instead of showing as steps. Slow turns don't trigger it. At rest the copies are hidden, so the resting card renders exactly as before. It stays off with reduced motion and in the CSS fallback.
- **Weight.** Faces sit at ±half the thickness, with stacked slices between them for the milled edge. The springs are heavier than a typical UI spring, so a tap pushes the card away under your finger and it rocks back. The flip overshoots slightly and settles.
- **Tap sound.** Synthesised with Web Audio, with no audio files. A few inharmonic modes of a steel plate damped by the fingers holding it, a band-limited fingertip click and a low knock for weight, all through a low-pass filter. `tapTone` moves it from a dull thock (low pitch, short ring, highs filtered out) to a bright ring. Taps near the edge come out higher and shorter than taps in the middle, and the holographic foil damps the ring slightly.
