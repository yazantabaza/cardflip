import * as React from "react";
import {
  TiltCard,
  useMirrorCamera,
  usePhoneTilt,
  type CameraStatus,
  type MetalFinish,
  type MetalTexture,
  type WearAmounts,
} from "./components/tilt-card";
import { PayTerminal, terminalSound, type PayPhase } from "./pay-terminal";

type Orientation = "portrait" | "landscape";
type Side = "front" | "back";
type Stains = Required<WearAmounts>;

const FINISHES: { id: MetalFinish; label: string }[] = [
  { id: "silver", label: "Silver" },
  { id: "platinum", label: "Platinum" },
  { id: "space-grey", label: "Space grey" },
  { id: "black", label: "Black" },
  { id: "gold", label: "Gold" },
  { id: "rose-gold", label: "Rose gold" },
  { id: "holographic", label: "Holographic" },
  { id: "cd", label: "CD" },
];

const TEXTURES: { id: MetalTexture; label: string }[] = [
  { id: "polished", label: "Polished" },
  { id: "satin", label: "Satin" },
  { id: "brushed", label: "Brushed" },
];

const STAIN_PRESETS: { id: string; label: string; value: Stains }[] = [
  { id: "new", label: "New", value: { fingerprints: 0, smudges: 0, waterSpots: 0, scratches: 0 } },
  { id: "daily", label: "Daily", value: { fingerprints: 0.3, smudges: 0.25, waterSpots: 0.1, scratches: 0.3 } },
  { id: "stained", label: "Stained", value: { fingerprints: 0.7, smudges: 0.65, waterSpots: 0.45, scratches: 0.6 } },
  { id: "neglected", label: "Neglected", value: { fingerprints: 1, smudges: 1, waterSpots: 1, scratches: 1 } },
];

const STAIN_CONTROLS: { key: keyof Stains; label: string }[] = [
  { key: "fingerprints", label: "Fingerprints" },
  { key: "smudges", label: "Smudges" },
  { key: "waterSpots", label: "Water spots" },
  { key: "scratches", label: "Scratches" },
];

// A sample IBAN for the fictional bank "MIRR". The check digits are valid; the account isn't real.
const SAMPLE_IBAN = "GB05 MIRR 6016 1331 9268 19";
const CARD_NUMBER = "4000 1234 5678 9010";

// An illegible pen scribble: a big opening loop, uneven humps, one tall stroke, a rising
// tail, then an underline swash. Nobody's actual name.
const SCRIBBLE = [
  "M12 44 C 6 26, 18 4, 30 8 C 40 12, 32 34, 22 44 C 30 36, 38 28, 44 30",
  "C 50 32, 44 44, 50 44 C 58 44, 60 22, 66 22 C 72 22, 64 44, 72 42",
  "C 80 40, 82 30, 88 30 C 94 30, 90 42, 96 42 C 104 42, 108 14, 116 16",
  "C 122 18, 112 42, 120 42 C 128 42, 132 32, 138 32 C 144 32, 140 44, 148 42",
  "C 158 40, 166 24, 176 22 C 186 20, 192 26, 200 18",
].join(" ");
const SCRIBBLE_SWASH = "M26 52 C 76 60, 140 58, 198 44";
const PANEL_KEY = "mirror-card:settings-open";
/** Below this width the settings are a bottom sheet over the counter rather than a side panel. */
const NARROW = "(max-width: 959px)";
const AMOUNT = "$35.48";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

interface Pose {
  x: number;
  y: number;
  r: number;
  s: number;
}

const poseCss = ({ x, y, r, s }: Pose, tilt = 0) =>
  `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) perspective(1400px) rotateX(${tilt.toFixed(2)}deg) rotate(${r.toFixed(2)}deg) scale(${s.toFixed(4)})`;

/** Minimum-jerk profile: the smooth speed curve of a hand reaching for something. */
const reach = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

/** Dense keyframes for a hand-carried move: a curved path, a lift off the surface, an early turn. */
function reachFrames(
  from: Pose,
  to: Pose,
  { arc, lift, tilt, roll }: { arc: number; lift: number; tilt: number; roll: number },
  samples = 48,
): Keyframe[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  // Bend the path: a control point beside the midpoint, perpendicular to the straight line.
  const cx = (from.x + to.x) / 2 - dy * arc;
  const cy = (from.y + to.y) / 2 + dx * arc;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const u = reach(Math.pow(t, 0.9)); // top speed a little early, then a long, gentle arrival
    const a = (1 - u) * (1 - u);
    const b = 2 * (1 - u) * u;
    const c = u * u;
    const up = Math.sin(Math.PI * t); // off the surface and back down
    const turned = reach(Math.min(1, t / 0.7)); // the wrist turns the card early in the move
    frames.push({
      transform: poseCss(
        {
          x: a * from.x + b * cx + c * to.x,
          y: a * from.y + b * cy + c * to.y,
          r: from.r + (to.r - from.r) * turned + roll * up,
          s: (from.s + (to.s - from.s) * u) * (1 + lift * up),
        },
        tilt * up,
      ),
    });
  }
  return frames;
}

const CAMERA_COPY: Record<CameraStatus, { text: string; action?: string }> = {
  idle: { text: "Camera off. The card reflects a photo studio instead.", action: "Turn on camera" },
  requesting: { text: "Waiting for camera permission…" },
  live: { text: "Camera on. Tilt the card and watch your reflection slide across the steel.", action: "Turn off" },
  denied: {
    text: "Camera blocked. Allow it for this site from the address bar, then try again.",
    action: "Try again",
  },
  unavailable: { text: "No camera found, or another app is using it.", action: "Try again" },
  unsupported: { text: "This browser can't open the camera here. Open the page on localhost or https." },
};

/* helpers ------------------------------------------------------------------ */

const compactIban = (raw: string) => raw.replace(/[^a-z0-9]/gi, "").toUpperCase();
const groupIban = (raw: string) => compactIban(raw).replace(/(.{4})(?=.)/g, "$1 ");

type IbanCheck = "ok" | "short" | "bad";

function checkIban(raw: string): IbanCheck {
  const s = compactIban(raw);
  if (s.length < 15) return "short";
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s) || s.length > 34) return "bad";
  let rem = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) {
    const digits = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1 ? "ok" : "bad";
}

const IBAN_HINT: Record<IbanCheck, string> = {
  ok: "Check digits match",
  short: "An IBAN has 15 to 34 characters",
  bad: "The check digits don't match this IBAN",
};

function chunk<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function surfaceLabel(texture: MetalTexture, roughness: number) {
  if (texture === "polished") return roughness < 0.5 ? "No. 8 mirror" : "No. 7 reflective";
  const top = texture === "satin" ? 320 : 240;
  const grit = Math.round((top - (top - 60) * roughness) / 10) * 10;
  return texture === "satin" ? `${grit} grit bead blast` : `${grit} grit belt`;
}

const sameStains = (a: Stains, b: Stains) => STAIN_CONTROLS.every(({ key }) => a[key] === b[key]);

function readPanelOpen() {
  try {
    const stored = localStorage.getItem(PANEL_KEY);
    if (stored !== null) return stored !== "false";
  } catch {
    /* storage unavailable: fall back to the first-visit default */
  }
  // First visit: open beside the card on wide screens; on phones the card comes first.
  return !window.matchMedia(NARROW).matches;
}

function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(target.type);
}

/* card faces ---------------------------------------------------------------- */

function CardFront({
  name,
  iban,
  orientation,
  visa,
}: {
  name: string;
  iban: string;
  orientation: Orientation;
  visa: boolean;
}) {
  const groups = groupIban(iban).split(" ").filter(Boolean);
  const lines = orientation === "portrait" ? chunk(groups, 3).map((g) => g.join(" ")) : [groups.join(" ")];
  return (
    <div className="face face--front" data-orientation={orientation} data-network={visa ? "visa" : "none"}>
      {visa && (
        <span className="network mtc-engrave" role="img" aria-label="Visa">
          VISA
        </span>
      )}
      <span className="brand mtc-engrave">mirror</span>
      <span className="kind mtc-engrave">debit</span>
      <div className="chip" aria-hidden="true" />
      <div className="identity">
        <span className="holder mtc-engrave">{name || "Your name"}</span>
        <span className="iban mtc-engrave" aria-label={`IBAN ${groups.join(" ")}`}>
          {lines.map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </span>
      </div>
    </div>
  );
}

function CardBack({ name, orientation }: { name: string; orientation: Orientation }) {
  return (
    <div className="face face--back" data-orientation={orientation}>
      <div className="sign-panel" role="img" aria-label="Signature">
        <span className="sign-label" aria-hidden="true">
          Authorised signature · Not valid unless signed
        </span>
        <svg className="signature" viewBox="0 0 210 62" aria-hidden="true">
          <path d={SCRIBBLE} />
          <path d={SCRIBBLE_SWASH} />
        </svg>
      </div>
      <div className="back-body">
        <div className="field">
          <span className="field-label mtc-engrave">Card number</span>
          <span className="card-number mtc-engrave">{CARD_NUMBER}</span>
        </div>
        <div className="field-row">
          <div className="field">
            <span className="field-label mtc-engrave">Valid thru</span>
            <span className="field-value mtc-engrave">11/30</span>
          </div>
          <div className="field">
            <span className="field-label mtc-engrave">CVC</span>
            <span className="field-value mtc-engrave">123</span>
          </div>
          <div className="field">
            <span className="field-label mtc-engrave">BIC</span>
            <span className="field-value mtc-engrave">MIRRGB2L</span>
          </div>
        </div>
        <div className="back-foot">
          <p className="legal mtc-engrave">
            Issued by mirror to {name || "the holder"}. Stainless steel, 18 g. If found, please return it.
          </p>
          <span className="brand-small mtc-engrave">mirror</span>
        </div>
      </div>
    </div>
  );
}

function PhoneTiltIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5" y="2" width="6" height="12" rx="1.6" transform="rotate(-14 8 8)" stroke="currentColor" strokeWidth="1.4" />
      <path d="M1.9 6a6.4 6.4 0 0 0 .5 4.7M14.1 10a6.4 6.4 0 0 0-.5-4.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 4h7M13 4h1M2 12h1M7 12h7M2 8h3M9 8h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="11" cy="4" r="1.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5" cy="12" r="1.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="7" cy="8" r="1.6" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/* demo ---------------------------------------------------------------------- */

export function Demo() {
  const [finish, setFinish] = React.useState<MetalFinish>("silver");
  const [texture, setTexture] = React.useState<MetalTexture>("satin");
  const [roughness, setRoughness] = React.useState(0.5);
  const [orientation, setOrientation] = React.useState<Orientation>("portrait");
  const [side, setSide] = React.useState<Side>("front");
  const [thickness, setThickness] = React.useState(6);
  const [stains, setStains] = React.useState<Stains>(STAIN_PRESETS[2].value);
  const [name, setName] = React.useState("Yazan Tabaza");
  const [iban, setIban] = React.useState(SAMPLE_IBAN);
  const [effect, setEffect] = React.useState<"evade" | "gravitate">("evade");
  const [tilt, setTilt] = React.useState(15);
  const [spotlight, setSpotlight] = React.useState(true);
  const [motionBlur, setMotionBlur] = React.useState(true);
  const [sound, setSound] = React.useState(true);
  const [visa, setVisa] = React.useState(true);
  const [tiltWithPhone, setTiltWithPhone] = React.useState(true);
  const [panelOpen, setPanelOpen] = React.useState(readPanelOpen);
  const [payPhase, setPayPhase] = React.useState<PayPhase>("idle");
  const panelRef = React.useRef<HTMLElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const flightRef = React.useRef<HTMLDivElement>(null);
  const terminalRef = React.useRef<HTMLDivElement>(null);
  const readerRef = React.useRef<HTMLDivElement>(null);
  const payingRef = React.useRef(false);
  const latest = React.useRef({ orientation, sound, finish, panelOpen });
  latest.current = { orientation, sound, finish, panelOpen };
  const camera = useMirrorCamera();
  const phoneTilt = usePhoneTilt();
  const tiltOn = tiltWithPhone && phoneTilt.status === "on";
  const askForTilt = tiltWithPhone && phoneTilt.status === "prompt";
  const copy = CAMERA_COPY[camera.status];
  const ibanCheck = checkIban(iban);
  const finishLabel = FINISHES.find((f) => f.id === finish)?.label ?? "";

  // Remember the panel, keep its controls out of the tab order while hidden,
  // and hand focus back to the toggle if it was inside when the panel closed.
  React.useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, String(panelOpen));
    } catch {
      /* storage unavailable: the panel just won't be remembered */
    }
    const panel = panelRef.current;
    if (!panel) return;
    panel.inert = !panelOpen;
    if (!panelOpen && panel.contains(document.activeElement)) toggleRef.current?.focus();
  }, [panelOpen]);

  // Pay: the terminal slides in from the top while the view pulls back to fit it, the card is
  // carried to the reader and taps, the payment is approved, then everything returns.
  const pay = React.useCallback(async () => {
    const flight = flightRef.current;
    const terminal = terminalRef.current;
    const reader = readerRef.current;
    const stage = flight?.closest(".stage");
    if (payingRef.current || !flight || !terminal || !reader || !stage) return;
    payingRef.current = true;
    // On a phone the settings sheet covers the counter: put it away, and measure once the stage has grown back.
    if (latest.current.panelOpen && window.matchMedia(NARROW).matches) {
      setPanelOpen(false);
      await sleep(500);
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (ms: number) => (reduce ? 1 : ms);
    const settle = "cubic-bezier(0.2, 0.8, 0.2, 1)";

    setPayPhase("arriving");

    // Measure against where the terminal will come to rest; it starts above the page.
    const settleY = new DOMMatrixReadOnly(getComputedStyle(terminal).transform).m42;
    const terminalBottom = terminal.getBoundingClientRect().top - settleY + terminal.offsetHeight;
    const r = reader.getBoundingClientRect();
    const f = flight.getBoundingClientRect();
    const k = f.width / flight.offsetWidth || 1; // any scale on the card's ancestors
    const restX = f.left + f.width / 2;
    const restY = f.top + f.height / 2;

    // True scale: a card's short side is about 64% of the terminal's width.
    const sTrue = (terminal.offsetWidth * 0.64) / Math.min(f.width, f.height);
    // The view pulls back to that scale, the card resting below the terminal where there's room.
    const framedH = f.height * sTrue;
    const floor = stage.getBoundingClientRect().bottom - 20 - framedH / 2;
    const framedY = Math.min(Math.max(restY, terminalBottom + 14 + framedH / 2), floor);
    const rest: Pose = { x: 0, y: 0, r: 0, s: 1 };
    const framed: Pose = { x: 0, y: (framedY - restY) / k, r: 0, s: sTrue };
    const onReader: Pose = {
      x: (r.left + r.width / 2 - restX) / k,
      y: (r.top + r.height / 2 - settleY - restY) / k,
      r: latest.current.orientation === "landscape" ? -90 : 0,
      s: sTrue * 1.03, // just above the glass
    };

    // 1. The terminal slides in while the view pulls back to fit both.
    await flight.animate([{ transform: poseCss(rest) }, { transform: poseCss(framed) }], {
      duration: move(820),
      easing: settle,
      fill: "forwards",
    }).finished;

    // 2. Picked up and carried to the reader along a gentle curve.
    setPayPhase("approach");
    await flight.animate(reachFrames(framed, onReader, { arc: 0.14, lift: 0.06, tilt: 9, roll: 2.5 }), {
      duration: move(1000),
      easing: "linear",
      fill: "forwards",
    }).finished;

    // 3. Contact: a small press against the glass, and the reader beeps.
    setPayPhase("reading");
    flight.animate(
      [
        { transform: poseCss(onReader) },
        { transform: poseCss({ ...onReader, s: onReader.s * 0.97 }), offset: 0.3 },
        { transform: poseCss(onReader) },
      ],
      { duration: move(300), easing: "ease-out" },
    );
    if (latest.current.sound) terminalSound("read");
    if (window.matchMedia("(hover: none)").matches) navigator.vibrate?.(12);
    await sleep(1150);

    setPayPhase("approved");
    if (latest.current.sound) terminalSound("approved");
    await sleep(750);

    // 4. Lifted off and carried back, then the view returns as the terminal leaves.
    setPayPhase("returning");
    await flight.animate(reachFrames(onReader, framed, { arc: -0.12, lift: 0.05, tilt: 7, roll: -2 }), {
      duration: move(900),
      easing: "linear",
      fill: "forwards",
    }).finished;
    setPayPhase("leaving");
    await flight.animate([{ transform: poseCss(framed) }, { transform: poseCss(rest) }], {
      duration: move(820),
      easing: settle,
      fill: "forwards",
    }).finished;
    flight.getAnimations().forEach((anim) => anim.cancel());

    setPayPhase("idle");
    payingRef.current = false;
  }, []);

  // S shows and hides the settings, F flips the card, P pays.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || payingRef.current) return;
      const key = e.key.toLowerCase();
      if (key === "s") setPanelOpen((v) => !v);
      else if (key === "f") setSide((v) => (v === "front" ? "back" : "front"));
      else if (key === "p") void pay();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pay]);

  const onCameraAction = () => {
    if (camera.status === "live") camera.stop();
    else void camera.start();
  };

  return (
    <div className="app" data-panel={panelOpen ? "open" : "closed"} data-paying={payPhase !== "idle" ? "true" : undefined}>
      <main className="stage" aria-label="Card preview">
        <header className="stage-title">
          <p className="eyebrow">Experiment · Tilt card</p>
          <h1>Mirror card</h1>
        </header>

        <button
          ref={toggleRef}
          type="button"
          className="settings-toggle"
          aria-expanded={panelOpen}
          aria-controls="settings-panel"
          onClick={() => setPanelOpen((v) => !v)}
        >
          <SlidersIcon />
          <span>{panelOpen ? "Hide settings" : "Settings"}</span>
          <kbd aria-hidden="true">S</kbd>
        </button>

        <div className="card-holder" data-tilt-prompt={askForTilt ? "true" : undefined}>
          <div ref={flightRef} className="flight" data-phase={payPhase}>
          <TiltCard
            className={`metal-card metal-card--${orientation}`}
            finish={finish}
            texture={texture}
            roughness={roughness}
            wear={stains}
            thickness={thickness}
            effect={effect}
            spotlight={spotlight}
            motionBlur={motionBlur}
            phoneTilt={tiltOn}
            sound={false}
            tiltLimit={tilt}
            scale={1.05}
            perspective={1200}
            flipped={side === "back"}
            onFlip={(next) => setSide(next ? "back" : "front")}
            back={<CardBack name={name} orientation={orientation} />}
          >
            <CardFront name={name} iban={iban} orientation={orientation} visa={visa} />
          </TiltCard>
          </div>
          <p className="spec">
            {orientation === "portrait" ? "53.98 × 85.60 mm" : "85.60 × 53.98 mm"} · 0.8 mm · 18 g steel
          </p>
          <p className="hint-line">
            <span className="on-pointer">
              Grab it and drag sideways, or press <kbd>F</kbd>, to flip.
            </span>
            <span className="on-touch">
              {tiltOn ? "Tilt your phone to catch the light. Drag sideways to flip." : "Drag sideways to flip."}
            </span>
          </p>
          {askForTilt && (
            <button type="button" className="tilt-prompt" onClick={() => void phoneTilt.request()}>
              <PhoneTiltIcon />
              Tilt with your phone
            </button>
          )}
        </div>

        <PayTerminal
          ref={terminalRef}
          readerRef={readerRef}
          phase={payPhase}
          amount={AMOUNT}
          firstName={name.trim().split(/\s+/)[0] ?? ""}
        />

        <button id="pay" type="button" className="pay-button" onClick={() => void pay()} disabled={payPhase !== "idle"}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M5 5.5c1.4 2 1.4 5 0 7M8.5 3.5c2.3 3.2 2.3 7.8 0 11M12 1.5c3.2 4.5 3.2 10.5 0 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span>Pay</span>
          <span className="pay-amount">{AMOUNT}</span>
          <kbd className="on-pointer" aria-hidden="true">P</kbd>
        </button>
      </main>

      <aside id="settings-panel" ref={panelRef} className="panel" aria-label="Card settings">
        <div className="panel-inner">
          <div className="panel-head">
            <h2>Settings</h2>
            <span className="panel-shortcut">
              <kbd>S</kbd> to hide
            </span>
            <button type="button" className="panel-done" onClick={() => setPanelOpen(false)}>
              Done
            </button>
          </div>

          <p className="lede">
            A steel card you can see yourself in.{" "}
            <span className="on-pointer">
              Your camera is the reflection, and the cursor is a desk lamp that picks out every fingerprint.
            </span>
            <span className="on-touch">
              Your front camera is the reflection. Tilt the phone or touch the card, and the light picks out
              every fingerprint.
            </span>{" "}
            Press Pay to tap it on a terminal.
          </p>

          <div className="camera" data-status={camera.status} role="status">
            <span className="dot" aria-hidden="true" />
            <span className="camera-text">{copy.text}</span>
            {copy.action && (
              <button id="camera-action" type="button" className="button" onClick={onCameraAction}>
                {copy.action}
              </button>
            )}
          </div>

          <div className="controls">
            {/* card -------------------------------------------------------- */}
            <h3 className="section-title">Card</h3>

            <div className="control control--wide">
              <span className="control-label" id="finish-label">
                Finish <output>{finishLabel}</output>
              </span>
              <div className="swatches" role="group" aria-labelledby="finish-label">
                {FINISHES.map((f) => (
                  <button
                    key={f.id}
                    id={`finish-${f.id}`}
                    type="button"
                    className="swatch"
                    aria-pressed={finish === f.id}
                    aria-label={f.label}
                    title={f.label}
                    onClick={() => setFinish(f.id)}
                  >
                    <span className={`swatch-dot swatch-dot--${f.id}`} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>

            <div className="control control--wide">
              <span className="control-label" id="texture-label">Surface</span>
              <div className="segmented" role="group" aria-labelledby="texture-label">
                {TEXTURES.map((t) => (
                  <button
                    key={t.id}
                    id={`texture-${t.id}`}
                    type="button"
                    aria-pressed={texture === t.id}
                    onClick={() => setTexture(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="control control--wide">
              <label className="control-label" htmlFor="roughness">
                Roughness <output htmlFor="roughness">{surfaceLabel(texture, roughness)}</output>
              </label>
              <input
                id="roughness"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={roughness}
                onChange={(e) => setRoughness(Number(e.target.value))}
              />
            </div>

            <div className="control">
              <span className="control-label" id="side-label">Side</span>
              <div className="segmented" role="group" aria-labelledby="side-label">
                <button id="side-front" type="button" aria-pressed={side === "front"} onClick={() => setSide("front")}>
                  Front
                </button>
                <button id="side-back" type="button" aria-pressed={side === "back"} onClick={() => setSide("back")}>
                  Back
                </button>
              </div>
            </div>

            <div className="control">
              <span className="control-label" id="orientation-label">Orientation</span>
              <div className="segmented" role="group" aria-labelledby="orientation-label">
                <button
                  id="orientation-portrait"
                  type="button"
                  aria-pressed={orientation === "portrait"}
                  onClick={() => setOrientation("portrait")}
                >
                  Portrait
                </button>
                <button
                  id="orientation-landscape"
                  type="button"
                  aria-pressed={orientation === "landscape"}
                  onClick={() => setOrientation("landscape")}
                >
                  Landscape
                </button>
              </div>
            </div>

            <div className="control">
              <label className="control-label" htmlFor="thickness">
                Thickness <output htmlFor="thickness">{thickness} px edge</output>
              </label>
              <input
                id="thickness"
                type="range"
                min={2}
                max={12}
                step={1}
                value={thickness}
                onChange={(e) => setThickness(Number(e.target.value))}
              />
            </div>

            <div className="control">
              <span className="control-label" id="visa-label">Visa mark</span>
              <button
                id="visa"
                type="button"
                role="switch"
                className="switch"
                aria-checked={visa}
                aria-labelledby="visa-label"
                onClick={() => setVisa((v) => !v)}
              >
                <span className="switch-thumb" />
                <span className="switch-text">{visa ? "On" : "Off"}</span>
              </button>
            </div>

            {/* stains ------------------------------------------------------ */}
            <h3 className="section-title">Stains</h3>

            <div className="control control--wide">
              <span className="control-label" id="preset-label">Preset</span>
              <div className="segmented" role="group" aria-labelledby="preset-label">
                {STAIN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    id={`preset-${p.id}`}
                    type="button"
                    aria-pressed={sameStains(stains, p.value)}
                    onClick={() => setStains(p.value)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {STAIN_CONTROLS.map(({ key, label }) => (
              <div className="control" key={key}>
                <label className="control-label" htmlFor={`stain-${key}`}>
                  {label} <output htmlFor={`stain-${key}`}>{Math.round(stains[key] * 100)}%</output>
                </label>
                <input
                  id={`stain-${key}`}
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={stains[key]}
                  onChange={(e) => setStains((s) => ({ ...s, [key]: Number(e.target.value) }))}
                />
              </div>
            ))}

            {/* engraving --------------------------------------------------- */}
            <h3 className="section-title">Engraving</h3>

            <div className="control control--wide">
              <label className="control-label" htmlFor="holder-name">
                Name <output htmlFor="holder-name">{name.length}/26</output>
              </label>
              <input
                id="holder-name"
                className="text-input"
                type="text"
                maxLength={26}
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="control control--wide">
              <label className="control-label" htmlFor="iban">IBAN</label>
              <input
                id="iban"
                className="text-input text-input--mono"
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={42}
                value={iban}
                onChange={(e) => setIban(groupIban(e.target.value))}
                aria-describedby="iban-hint"
              />
              <span className="hint" id="iban-hint" data-state={ibanCheck}>
                {IBAN_HINT[ibanCheck]}
              </span>
            </div>

            {/* feel -------------------------------------------------------- */}
            <h3 className="section-title">Feel</h3>

            {phoneTilt.status !== "unsupported" && (
              <div className="control">
                <span className="control-label" id="phone-tilt-label">Phone tilt</span>
                <button
                  id="phone-tilt"
                  type="button"
                  role="switch"
                  className="switch"
                  aria-checked={tiltOn}
                  aria-labelledby="phone-tilt-label"
                  disabled={phoneTilt.status === "denied"}
                  onClick={() => {
                    if (phoneTilt.status === "prompt") {
                      setTiltWithPhone(true);
                      void phoneTilt.request();
                    } else {
                      setTiltWithPhone((v) => !v);
                    }
                  }}
                >
                  <span className="switch-thumb" />
                  <span className="switch-text">
                    {phoneTilt.status === "denied" ? "Not allowed" : tiltOn ? "On" : "Off"}
                  </span>
                </button>
                {phoneTilt.status === "denied" && (
                  // The browser remembers a "Don't Allow" and won't ask again until it restarts.
                  <span className="hint" data-state="bad">
                    Motion was blocked. Close the browser fully, open this page again, and tap Tilt with your phone.
                  </span>
                )}
              </div>
            )}

            <div className="control">
              <span className="control-label" id="effect-label">Tilt direction</span>
              <div className="segmented" role="group" aria-labelledby="effect-label">
                <button id="effect-evade" type="button" aria-pressed={effect === "evade"} onClick={() => setEffect("evade")}>
                  Evade
                </button>
                <button
                  id="effect-gravitate"
                  type="button"
                  aria-pressed={effect === "gravitate"}
                  onClick={() => setEffect("gravitate")}
                >
                  Gravitate
                </button>
              </div>
            </div>

            <div className="control">
              <label className="control-label" htmlFor="tilt-limit">
                Tilt limit <output htmlFor="tilt-limit">{tilt}°</output>
              </label>
              <input
                id="tilt-limit"
                type="range"
                min={4}
                max={30}
                step={1}
                value={tilt}
                onChange={(e) => setTilt(Number(e.target.value))}
              />
            </div>

            <div className="control">
              <span className="control-label" id="spot-label">
                <span className="on-pointer">Cursor light</span>
                <span className="on-touch">Spotlight</span>
              </span>
              <button
                id="spotlight"
                type="button"
                role="switch"
                className="switch"
                aria-checked={spotlight}
                aria-labelledby="spot-label"
                onClick={() => setSpotlight((v) => !v)}
              >
                <span className="switch-thumb" />
                <span className="switch-text">{spotlight ? "On" : "Off"}</span>
              </button>
            </div>

            <div className="control">
              <span className="control-label" id="blur-label">Motion blur</span>
              <button
                id="motion-blur"
                type="button"
                role="switch"
                className="switch"
                aria-checked={motionBlur}
                aria-labelledby="blur-label"
                onClick={() => setMotionBlur((v) => !v)}
              >
                <span className="switch-thumb" />
                <span className="switch-text">{motionBlur ? "On" : "Off"}</span>
              </button>
            </div>

            <div className="control">
              <span className="control-label" id="sound-label">Payment sound</span>
              <button
                id="sound"
                type="button"
                role="switch"
                className="switch"
                aria-checked={sound}
                aria-labelledby="sound-label"
                onClick={() => setSound((v) => !v)}
              >
                <span className="switch-thumb" />
                <span className="switch-text">{sound ? "On" : "Off"}</span>
              </button>
            </div>
          </div>

          <p className="privacy">
            The video stays in this browser tab. Nothing is recorded, saved or sent anywhere.
          </p>
        </div>
      </aside>
    </div>
  );
}
