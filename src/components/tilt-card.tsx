"use client";

import * as React from "react";

/* -------------------------------------------------------------------------- */
/*  Shared camera                                                             */
/*  One getUserMedia stream feeds every mirror card on the page, so ten cards */
/*  still mean one camera prompt and one active stream.                       */
/* -------------------------------------------------------------------------- */

export type CameraStatus =
  | "idle"
  | "requesting"
  | "live"
  | "denied"
  | "unavailable"
  | "unsupported";

interface CameraSnapshot {
  status: CameraStatus;
  stream: MediaStream | null;
}

let snapshot: CameraSnapshot = { status: "idle", stream: null };
const listeners = new Set<() => void>();
let holders = 0;
let pending: Promise<void> | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

function emit(next: CameraSnapshot) {
  snapshot = next;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function startCamera(): Promise<void> {
  if (snapshot.status === "live") return Promise.resolve();
  if (pending) return pending;
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    emit({ status: "unsupported", stream: null });
    return Promise.resolve();
  }

  emit({ status: "requesting", stream: null });
  pending = navigator.mediaDevices
    .getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
    })
    .then((stream) => {
      // Every card unmounted while the prompt was open: don't leave the light on.
      if (holders === 0) {
        stream.getTracks().forEach((t) => t.stop());
        emit({ status: "idle", stream: null });
        return;
      }
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (snapshot.stream === stream) emit({ status: "unavailable", stream: null });
      });
      emit({ status: "live", stream });
    })
    .catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : "";
      emit({
        status: name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable",
        stream: null,
      });
    })
    .finally(() => {
      pending = null;
    });

  return pending;
}

function stopCamera() {
  snapshot.stream?.getTracks().forEach((t) => t.stop());
  emit({ status: "idle", stream: null });
}

function holdCamera() {
  holders += 1;
  clearTimeout(releaseTimer);
  return () => {
    holders -= 1;
    if (holders > 0) return;
    // Short grace period so StrictMode remounts and fast refresh don't blink the camera.
    releaseTimer = setTimeout(() => {
      if (holders === 0) stopCamera();
    }, 400);
  };
}

/**
 * Shared camera state for every mirror card on the page.
 * Use it to show a status chip, or to turn the reflection on and off.
 */
export function useMirrorCamera() {
  const state = React.useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  return { ...state, start: startCamera, stop: stopCamera };
}

/* -------------------------------------------------------------------------- */
/*  Phone tilt                                                                */
/*  On phones the gyroscope stands in for the cursor. iOS asks permission     */
/*  first, and only from a tap, so the page shows a button for it.            */
/* -------------------------------------------------------------------------- */

export type PhoneTiltStatus = "unsupported" | "prompt" | "on" | "denied";

type MotionPermission = { requestPermission?: () => Promise<string> };

let tiltDecision: "on" | "denied" | null = null;
const tiltListeners = new Set<() => void>();

const motionNeedsPermission = () =>
  typeof (DeviceMotionEvent as unknown as MotionPermission).requestPermission === "function";

function readTiltStatus(): PhoneTiltStatus {
  if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") return "unsupported";
  // Phones and tablets only: nobody tilts a laptop to look around.
  if (!window.matchMedia("(pointer: coarse)").matches) return "unsupported";
  return tiltDecision ?? (motionNeedsPermission() ? "prompt" : "on");
}

function decideTilt(next: "on" | "denied") {
  if (tiltDecision === next) return;
  tiltDecision = next;
  tiltListeners.forEach((fn) => fn());
}

async function requestPhoneTilt() {
  if (readTiltStatus() !== "prompt") return;
  try {
    const answer = await (DeviceMotionEvent as unknown as Required<MotionPermission>).requestPermission();
    decideTilt(answer === "granted" ? "on" : "denied");
  } catch {
    // Asked outside a tap, so nothing was decided. The next tap can ask again.
  }
}

function subscribeTilt(fn: () => void) {
  tiltListeners.add(fn);
  // Allowed on an earlier visit: the first reading proves it, so the button can go.
  const sniff = (e: DeviceMotionEvent) => {
    if (e.rotationRate?.beta == null) return;
    window.removeEventListener("devicemotion", sniff);
    decideTilt("on");
  };
  if (readTiltStatus() === "prompt") window.addEventListener("devicemotion", sniff);
  return () => {
    tiltListeners.delete(fn);
    window.removeEventListener("devicemotion", sniff);
  };
}

/**
 * Whether this phone can tilt the card with its motion sensors.
 * "prompt" means iOS wants a tap first: show a button that calls `request`.
 */
export function usePhoneTilt() {
  const status = React.useSyncExternalStore(subscribeTilt, readTiltStatus, (): PhoneTiltStatus => "unsupported");
  return { status, request: requestPhoneTilt };
}

/* -------------------------------------------------------------------------- */
/*  Tap sound                                                                 */
/*  Synthesised, no audio files: a struck steel plate, a fingernail click and */
/*  a low knock that gives the card its weight.                               */
/* -------------------------------------------------------------------------- */

let tapAudio: { ctx: AudioContext; out: AudioNode } | null = null;

function audioContext() {
  if (typeof window === "undefined") return null;
  if (tapAudio) return tapAudio;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  const ctx = new Ctor();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.ratio.value = 8;
  limiter.connect(ctx.destination);
  tapAudio = { ctx, out: limiter };
  return tapAudio;
}

function resumeAudio() {
  if (tapAudio?.ctx.state === "suspended") void tapAudio.ctx.resume();
}

function playTap(x: number, y: number, finish: MetalFinish, brightness: number) {
  const audio = audioContext();
  if (!audio) return;
  const { ctx, out } = audio;
  resumeAudio();
  const t = ctx.currentTime + 0.005;
  const b = clamp(brightness, 0, 1);
  const lerp = (dull: number, bright: number) => dull + (bright - dull) * b;

  // Taps near the edge come out a little higher and shorter than taps in the middle.
  const edge = Math.min(1, Math.hypot(x - 0.5, y - 0.5) * 2);
  const damped = finish === "holographic" ? 0.85 : 1; // the foil soaks up a little ring

  // The fingers holding the card soak up the highs. A brighter tone opens the filter.
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = lerp(2200, 9000) * (1 + 0.2 * edge);
  filter.Q.value = 0.6;
  filter.connect(out);

  // Plate modes: low and quickly damped when dull, higher and ringing when bright.
  const pitch = lerp(880, 2300) * (1 + 0.3 * edge) * (0.96 + Math.random() * 0.08);
  const ring = lerp(0.9, 2.4) * (1.15 - 0.4 * edge) * damped;
  const modes: readonly [number, number, number][] = [
    [1, 1, 0.06],
    [1.52, 0.5, 0.045],
    [2.31, 0.28, 0.032],
    [3.13, 0.14, 0.024],
    [4.2, 0.07, 0.018],
  ];
  for (const [ratio, amp, decay] of modes) {
    const osc = ctx.createOscillator();
    osc.frequency.value = pitch * ratio;
    const gain = ctx.createGain();
    const end = t + decay * ring;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.2 * amp, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain).connect(filter);
    osc.start(t);
    osc.stop(end + 0.02);
  }

  // The fingertip: a short noise burst, band-limited so it reads as a tap, not a tick.
  const n = Math.floor(ctx.sampleRate * 0.008);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  const click = ctx.createBufferSource();
  click.buffer = buffer;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = lerp(1500, 4200);
  band.Q.value = 0.9;
  const clickGain = ctx.createGain();
  clickGain.gain.value = lerp(0.35, 0.5);
  click.connect(band).connect(clickGain).connect(filter);
  click.start(t);

  // The body: a low thock that carries the weight of 18 g of steel.
  const knock = ctx.createOscillator();
  knock.frequency.setValueAtTime(lerp(170, 220), t);
  knock.frequency.exponentialRampToValueAtTime(70, t + 0.07);
  const knockGain = ctx.createGain();
  knockGain.gain.setValueAtTime(0.0001, t);
  knockGain.gain.exponentialRampToValueAtTime(lerp(0.6, 0.35), t + 0.003);
  knockGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
  knock.connect(knockGain).connect(out);
  knock.start(t);
  knock.stop(t + 0.13);
}

/** Play the card's tap sound on its own, e.g. to preview a tone setting. Call it from a click. */
export function playCardTap(finish: MetalFinish = "silver", tapTone = 0.2) {
  playTap(0.5, 0.45, finish, tapTone);
}

/* -------------------------------------------------------------------------- */
/*  Materials                                                                 */
/* -------------------------------------------------------------------------- */

export type MetalFinish =
  | "silver"
  | "platinum"
  | "space-grey"
  | "black"
  | "gold"
  | "rose-gold"
  | "holographic"
  | "cd";

export type MetalTexture = "polished" | "satin" | "brushed";

export interface WearAmounts {
  /** Greasy fingerprints. They appear one by one as the amount rises. */
  fingerprints?: number;
  /** Grease smudges with faint cloth-wipe streaks. */
  smudges?: number;
  /** Dried water drops with mineral rims. */
  waterSpots?: number;
  /** Hairline scratches. */
  scratches?: number;
}

type Wear = Required<WearAmounts>;

interface FinishParams {
  /** Reflectance at normal incidence (the metal's colour), linear RGB. */
  f0: [number, number, number];
  /** How much colour the camera reflection loses. */
  desat: number;
  /** Camera brightness before the metal absorbs it. */
  exposure: number;
  /** Softbox strength: dark metals need more light to read. */
  lights: number;
  /** How readily the colour shows stains and scratches. */
  shows: number;
  /** Holographic foil strength, 0 or 1. */
  holo: number;
  /** Compact-disc diffraction strength, 0 or 1. */
  cd: number;
}

interface TextureParams {
  /** Cursor highlight width across / along the grain. */
  aniso: [number, number];
  /** Reflection blur radius (x, y), in video-height units. */
  blur: [number, number];
  /** Strength of brushed grooves. */
  brush: number;
  /** Per-pixel facet scatter: the sandy glitter of bead blasting. */
  sparkle: number;
  /** Extra softness on the softbox edges. */
  soft: number;
  /** "Orange peel": low-frequency waviness of the surface. */
  peel: number;
  /** Per-pixel grain, in sRGB units. */
  grain: number;
  /** Softbox strength while the camera is on. */
  lights: number;
  /** How visible grease and water marks are on this surface. */
  stains: number;
  /** How visible scratches are on this surface. */
  scratch: number;
}

// Steel card colours: bare, plated or PVD-coated stainless, a holographic foil, and a CD.
const FINISHES: Record<MetalFinish, FinishParams> = {
  silver: { f0: [0.86, 0.88, 0.9], desat: 0.15, exposure: 1.25, lights: 1, shows: 0.9, holo: 0, cd: 0 },
  platinum: { f0: [0.84, 0.82, 0.78], desat: 0.35, exposure: 1.25, lights: 1, shows: 0.8, holo: 0, cd: 0 },
  "space-grey": { f0: [0.2, 0.21, 0.225], desat: 0.5, exposure: 1.3, lights: 1.2, shows: 1, holo: 0, cd: 0 },
  black: { f0: [0.12, 0.125, 0.135], desat: 0.55, exposure: 1.5, lights: 1.35, shows: 0.9, holo: 0, cd: 0 },
  gold: { f0: [1.0, 0.74, 0.33], desat: 0.7, exposure: 1.1, lights: 1, shows: 0.8, holo: 0, cd: 0 },
  "rose-gold": { f0: [0.96, 0.62, 0.52], desat: 0.7, exposure: 1.1, lights: 1, shows: 0.8, holo: 0, cd: 0 },
  holographic: { f0: [0.84, 0.85, 0.88], desat: 0.35, exposure: 1.2, lights: 1.05, shows: 0.9, holo: 1, cd: 0 },
  // Aluminium under clear polycarbonate: a bright, very slightly cool mirror.
  cd: { f0: [0.88, 0.89, 0.92], desat: 0.25, exposure: 1.2, lights: 1, shows: 0.9, holo: 0, cd: 1 },
};

// Reference surfaces at roughness 0.5.
const TEXTURES: Record<MetalTexture, TextureParams> = {
  polished: {
    aniso: [0.045, 0.045], blur: [0, 0], brush: 0, sparkle: 0, soft: 0,
    peel: 0.0035, grain: 0.02, lights: 0.55, stains: 0.9, scratch: 0.8,
  },
  satin: {
    aniso: [0.16, 0.16], blur: [0.04, 0.04], brush: 0, sparkle: 0.05, soft: 0.14,
    peel: 0.0015, grain: 0.035, lights: 0.85, stains: 1, scratch: 0.35,
  },
  brushed: {
    aniso: [0.05, 0.42], blur: [0.004, 0.07], brush: 1, sparkle: 0.01, soft: 0,
    peel: 0.002, grain: 0.03, lights: 0.8, stains: 0.5, scratch: 0.3,
  },
};

/** Scale a surface from fine (0) to coarse (1). A polished mirror stays sharp throughout. */
function surfaceFor(texture: MetalTexture, roughness: number): TextureParams {
  const base = TEXTURES[texture];
  const r = clamp(roughness, 0, 1);
  const f = 0.3 + 1.4 * r;
  const g = Math.sqrt(f);
  return {
    ...base,
    blur: [base.blur[0] * f, base.blur[1] * f],
    aniso: [base.aniso[0] * g, base.aniso[1] * g],
    sparkle: base.sparkle * f + 0.008 * r,
    soft: base.soft * f + 0.03 * r,
    brush: base.brush * (0.6 + 0.8 * r),
  };
}

function normalizeWear(wear: number | WearAmounts): Wear {
  if (typeof wear === "number") {
    const w = clamp(wear, 0, 1);
    return { fingerprints: w, smudges: w, waterSpots: w * 0.6, scratches: w };
  }
  return {
    fingerprints: clamp(wear.fingerprints ?? 0, 0, 1),
    smudges: clamp(wear.smudges ?? 0, 0, 1),
    waterSpots: clamp(wear.waterSpots ?? 0, 0, 1),
    scratches: clamp(wear.scratches ?? 0, 0, 1),
  };
}

/* -------------------------------------------------------------------------- */
/*  Metal shader                                                              */
/* -------------------------------------------------------------------------- */

const VERTEX_SHADER = /* glsl */ `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAGMENT_SHADER = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uDpr;
uniform float uRadius;
uniform vec2 uTilt;       // (rotateX, rotateY) of this face, in radians
uniform vec2 uPointer;    // 0..1, y down
uniform float uHover;
uniform sampler2D uVideo;
uniform float uVideoMix;
uniform float uVideoAspect;
uniform vec3 uF0;
uniform float uHolo;
uniform float uCd;
uniform vec2 uAniso;
uniform vec2 uBlur;
uniform float uSparkle;
uniform float uSoft;
uniform float uLightGain;
uniform float uBrush;
uniform float uPeel;
uniform float uGrain;
uniform float uDesat;
uniform float uExposure;
uniform float uLights;
uniform float uPrints;
uniform float uSmudge;
uniform float uSpots;
uniform float uScratch;
uniform float uStainGain;
uniform float uScratchGain;
uniform float uSide;      // 0 front, 1 back
uniform float uSeed;

// Distance to the reflected scene, in card heights. Sets how far the reflection travels.
const float DEPTH = 0.75;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + 17.17;
    a *= 0.5;
  }
  return s;
}

float sdRoundRect(vec2 q, vec2 b, float r) {
  vec2 d = abs(q) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float softBox(vec2 p, vec2 c, vec2 h, float soft) {
  vec2 d = abs(p - c) - h;
  float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  return 1.0 - smoothstep(-soft, soft, sd);
}

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 spectrum(float t) {
  return clamp(0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))), 0.0, 1.0);
}

// A painted photo studio: bright ceiling, dark floor, a horizon line, a window.
vec3 studioRoom(vec2 r) {
  vec3 col = mix(vec3(0.03, 0.033, 0.04), vec3(0.6, 0.64, 0.7), smoothstep(-0.6, 0.8, r.y));
  col *= 1.0 - 0.8 * exp(-pow((r.y + 0.06) / 0.045, 2.0));
  col += vec3(0.09, 0.1, 0.11) * exp(-pow((r.y + 0.24) / 0.12, 2.0));
  col += vec3(0.32, 0.34, 0.37) * softBox(r, vec2(-0.35, 0.3), vec2(0.18, 0.5), 0.35);
  return col;
}

// Softboxes just outside the card: the bevel catches them at rest and a tilt sweeps
// them across the face. Brushed grooves smear them across the grain.
vec3 studioLights(vec2 r, float aspect, float stretch, float extraSoft) {
  float halfW = 0.5 * aspect;
  float soft = 0.03 + 0.07 * (stretch - 1.0) + extraSoft;
  vec3 L = vec3(0.0);
  L += vec3(2.8) * softBox(r, vec2(-halfW - 0.1, 0.12), vec2(0.06, 0.6 * stretch), soft);
  L += vec3(2.1) * softBox(r, vec2(0.15 * aspect, 0.64), vec2(0.4 + 0.5 * aspect, 0.045 * stretch), soft);
  L += vec3(1.15, 1.18, 1.25) * softBox(r, vec2(halfW + 0.24, -0.05), vec2(0.05, 0.32 * stretch), soft * 1.6);
  return L / sqrt(stretch) / (1.0 + extraSoft * 4.0);
}

// Hairline scratches: one short random stroke in some cells of a grid.
float scratchLayer(vec2 p, float cells, float density, float seed) {
  vec2 g = p * cells + seed;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  if (hash(id + seed) > density) return 0.0;
  float a = hash(id + 7.13) * 3.14159;
  vec2 dir = vec2(cos(a), sin(a));
  vec2 off = (vec2(hash(id + 1.7), hash(id + 2.9)) - 0.5) * 0.3;
  float len = 0.1 + 0.2 * hash(id + 3.3);
  vec2 q = f - off;
  float along = dot(q, dir);
  float across = dot(q, vec2(-dir.y, dir.x));
  float w = 0.6 * cells / uRes.y;   // about half a pixel
  return smoothstep(w * 2.0, 0.0, abs(across))
       * smoothstep(len, len * 0.4, abs(along))
       * (0.4 + 0.6 * hash(id + 5.1));
}

float fingerprint(vec2 p, vec2 c, float size, float ang) {
  vec2 d = p - c;
  if (dot(d, d) > size * size) return 0.0;
  float cs = cos(ang);
  float sn = sin(ang);
  d = vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y);
  d.y *= 1.35;
  float rr = length(d);
  float mask = 1.0 - smoothstep(size * 0.45, size, rr);
  float ridges = 0.5 + 0.5 * sin(rr * 430.0 + vnoise(d * 30.0) * 4.0);
  // Skin oil leaves broken ridges, not clean rings.
  ridges *= smoothstep(0.25, 0.65, vnoise(d * 95.0 + c * 31.0));
  float pressure = smoothstep(0.3, 0.75, vnoise(d * 11.0 + c * 9.0) + 0.2);
  return mask * ridges * pressure * 0.7;
}

// Up to five prints, appearing one by one as the amount rises.
float fingerprints(vec2 p, float aspect, float amount) {
  if (amount <= 0.001) return 0.0;
  float s = fingerprint(p, vec2(0.3 * aspect, -0.27), 0.2, 0.7) * clamp(amount / 0.12, 0.0, 1.0);
  s += fingerprint(p, vec2(-0.34 * aspect, 0.33), 0.15, -0.5) * clamp((amount - 0.2) / 0.12, 0.0, 1.0);
  s += fingerprint(p, vec2(-0.2 * aspect, -0.37), 0.17, 2.2) * clamp((amount - 0.4) / 0.12, 0.0, 1.0);
  s += fingerprint(p, vec2(0.34 * aspect, 0.17), 0.14, -1.1) * clamp((amount - 0.6) / 0.12, 0.0, 1.0);
  s += fingerprint(p, vec2(0.03 * aspect, 0.04), 0.19, 1.4) * clamp((amount - 0.8) / 0.12, 0.0, 1.0);
  return s * (0.6 + 0.6 * amount);
}

// Grease patches that spread as the amount rises, with cloth-wipe streaks through them.
float smudges(vec2 p, float amount) {
  if (amount <= 0.001) return 0.0;
  float lo = 0.8 - 0.34 * amount;
  float area = smoothstep(lo, lo + 0.2, fbm(p * 2.1 - uSeed * 1.7));
  vec2 dir = vec2(0.85, 0.53);
  float wipe = vnoise(vec2(dot(p, dir) * 3.0, dot(p, vec2(-dir.y, dir.x)) * 70.0) + uSeed);
  return area * (0.55 + 0.45 * wipe) * (0.5 + 0.7 * amount);
}

// Dried drops: a mineral rim and a faint film inside, at two sizes.
float waterSpots(vec2 p, float amount) {
  if (amount <= 0.001) return 0.0;
  float s = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float cells = mix(6.0, 14.0, fk);
    vec2 g = p * cells + fk * 13.7 + uSeed * 0.37;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    if (hash(id * 1.31 + fk) < amount * mix(0.38, 0.22, fk)) {
      vec2 off = (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.36;
      float rad = 0.1 + 0.2 * hash(id + 5.3);
      vec2 q = f - off;
      q.y *= 1.0 + 0.35 * hash(id + 9.1);
      // Dried drops are never round: two octaves of wobble on the outline.
      float d = length(q) * (1.0 + 0.3 * (vnoise(q * 6.0 + id) - 0.5) + 0.14 * (vnoise(q * 17.0 + id * 1.7) - 0.5));
      float px = cells / uRes.y;
      float rim = smoothstep(rad, rad - 2.0 * px, d) * smoothstep(rad - 5.0 * px, rad - 1.5 * px, d) * 0.7;
      float fill = smoothstep(rad, rad - 4.0 * px, d) * (0.18 + 0.2 * vnoise(q * 12.0 + id));
      s += (rim + fill) * (0.5 + 0.5 * hash(id + 11.3));
    }
  }
  return s * (0.6 + 0.5 * amount);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);      // card-height units, y up

  // Edge: a narrow polished bevel that rolls away from the viewer.
  vec2 q = frag - 0.5 * uRes;
  vec2 hb = 0.5 * uRes;
  float sd = sdRoundRect(q, hb, uRadius);
  vec2 grad = vec2(
    sdRoundRect(q + vec2(1.0, 0.0), hb, uRadius) - sdRoundRect(q - vec2(1.0, 0.0), hb, uRadius),
    sdRoundRect(q + vec2(0.0, 1.0), hb, uRadius) - sdRoundRect(q - vec2(0.0, 1.0), hb, uRadius)
  );
  float glen = length(grad);
  grad = glen > 0.0001 ? grad / glen : vec2(0.0);
  float bevel = 1.0 - clamp(-sd / (2.6 * uDpr), 0.0, 1.0);
  float alpha = clamp(0.5 - sd, 0.0, 1.0);

  // Surface normal, as a small slope away from straight up.
  vec2 n = vec2(0.0);
  vec2 pp = p * 6.0 + uSeed;
  float h0 = fbm(pp);
  n += vec2(fbm(pp + vec2(0.05, 0.0)) - h0, fbm(pp + vec2(0.0, 0.05)) - h0) / 0.05 * uPeel;

  float grooves = uRes.y / (2.2 * uDpr);         // one groove every ~2 css px
  float gy = p.y * grooves;
  float groove = 0.6 * vnoise(vec2(p.x * 2.5 + uSeed, gy)) + 0.4 * vnoise(vec2(p.x * 0.7 - uSeed, gy * 0.37));
  n.y += (groove - 0.5) * 0.08 * uBrush;

  // Bead blasting: every pixel is a tiny facet tipped a little differently.
  n += (vec2(hash(frag + 11.7), hash(frag + 23.1)) - 0.5) * uSparkle;

  n += grad * bevel * bevel * 0.9;

  vec3 N = normalize(vec3(n, 1.0));
  vec3 V = normalize(vec3(-sin(uTilt.y), -sin(uTilt.x), 1.0));
  vec3 R = reflect(-V, N);
  vec2 r = p + R.xy / max(R.z, 0.2) * DEPTH;

  // Camera reflection, flipped like a mirror.
  vec3 cam = vec3(0.0);
  float camInside = 0.0;
  if (uVideoMix > 0.001) {
    // The card's height spans this much of the camera frame: more on tall cards so a face fits.
    float zoom = mix(0.8, 0.58, smoothstep(0.6, 1.6, aspect));
    vec2 vuv = 0.5 + r * vec2(zoom / uVideoAspect, zoom);
    vuv.x = 1.0 - vuv.x;
    if (uBlur.x + uBlur.y > 0.0005) {
      // Rough metal: average a jittered disc of samples, which reads as fine grit.
      float wsum = 0.0;
      float spin = hash(frag + uSeed) * 6.2832;
      vec2 radius = vec2(uBlur.x / uVideoAspect, uBlur.y);
      for (int i = 0; i < 16; i++) {
        float fi = float(i) + 0.5;
        float rad = sqrt(fi / 16.0);
        float ang = fi * 2.39996 + spin;
        float w = 1.0 - 0.6 * rad;
        cam += toLinear(texture2D(uVideo, vuv + vec2(cos(ang), sin(ang)) * rad * radius).rgb) * w;
        wsum += w;
      }
      cam /= wsum;
    } else {
      cam = toLinear(texture2D(uVideo, vuv).rgb);
    }
    cam = mix(cam, vec3(luma(cam)), uDesat) * uExposure;
    // Past the edge of the camera's view, the studio takes over.
    vec2 inside = smoothstep(vec2(0.0), vec2(0.06), vuv) * smoothstep(vec2(1.0), vec2(0.94), vuv);
    camInside = inside.x * inside.y;
  }

  vec3 lights = studioLights(r, aspect, 1.0 + 3.0 * uBrush, uSoft) * uLightGain;
  vec3 refl = mix(studioRoom(r), cam, uVideoMix * camInside) + lights * mix(1.0, uLights, uVideoMix);

  // Cursor light. Brushed grooves stretch the highlight across the grain.
  vec2 lp = (vec2(uPointer.x, 1.0 - uPointer.y) - 0.5) * vec2(aspect, 1.0);
  vec3 L = normalize(vec3(lp - p, 0.5));
  vec3 H = normalize(L + V);
  vec2 hs = H.xy / H.z - N.xy / N.z;
  float spec = exp(-(hs.x * hs.x / (uAniso.x * uAniso.x) + hs.y * hs.y / (uAniso.y * uAniso.y)));
  float glow = exp(-dot(hs, hs) / 0.12);
  // A rougher surface spreads the same light wider and dimmer.
  float spread = 0.045 / sqrt(uAniso.x * uAniso.y);

  // Holographic foil: a thin-film rainbow that sweeps with the tilt, plus a mosaic of
  // tiny diffraction gratings that flash spectral colours as the light angle changes.
  vec3 f0 = uF0;
  vec3 holo = vec3(0.0);
  if (uHolo > 0.001) {
    float sweep = dot(p, vec2(0.55, 0.85)) * 0.9 + uTilt.y * 1.8 - uTilt.x * 1.3 + fbm(p * 1.7 + uSeed) * 0.5;
    f0 = mix(f0, f0 * (0.3 + 0.9 * spectrum(sweep)), 0.8 * uHolo);
    vec2 cell = floor(p * 115.0);   // about 1 mm gratings, like a dot-matrix hologram
    float ga = hash(cell + 2.7) * 3.14159;
    vec2 gdir = vec2(cos(ga), sin(ga));
    float phase = dot(vec2(uTilt.y, -uTilt.x) * 2.4 + (lp - p) * uHover * 0.9 + n * 4.0, gdir) * 2.0 + hash(cell + 5.3);
    float flash = pow(0.5 + 0.5 * cos(6.2832 * phase), 12.0);
    holo += spectrum(phase * 0.5 + hash(cell + 9.1)) * flash * (0.025 + 1.3 * glow * uHover + luma(lights) * 0.1);
    holo += spectrum(length(hs) * 2.6 - 0.15) * exp(-dot(hs, hs) / 0.3) * 0.45 * uHover;
    holo *= uHolo;
  }

  // CD: the tracks are a diffraction grating running in circles, so light splits into
  // radial rainbow spokes through the disc's centre. They swing round as the card tilts.
  if (uCd > 0.001) {
    float unitMm = aspect < 1.0 ? 85.6 : 53.98;   // card height in millimetres
    float rad = length(p);                         // disc centred on the card
    float rmm = rad * unitMm;
    vec2 rhat = rad > 0.0001 ? p / rad : vec2(1.0, 0.0);
    vec2 that = vec2(-rhat.y, rhat.x);
    float tracks = smoothstep(0.0, 1.5, rmm);      // tracks run right into the centre: no hub
    float zones = 0.8 + 0.4 * vnoise(vec2(rmm * 2.2, uSeed)); // faint recording zones
    vec3 cd = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      // A room light above, the tall softbox at the left, and the cursor while it's over the card.
      vec3 lpos = i == 0 ? vec3(-0.3 * aspect, 0.75, 0.9) : i == 1 ? vec3(-0.5 * aspect - 0.15, 0.1, 0.55) : vec3(lp, 0.5);
      float power = i == 0 ? 1.15 : i == 1 ? 0.8 : 1.8 * uHover;
      vec3 Hd = normalize(normalize(lpos - vec3(p, 0.0)) + V);
      vec2 h = Hd.xy / Hd.z - N.xy / N.z;
      float along = abs(dot(h, rhat));
      float across = dot(h, that);
      // Light only reaches the eye where it's diffracted along the radius: a sharp spoke and a wider fan.
      float spoke = exp(-across * across / 0.0012) + 0.6 * exp(-across * across / 0.012);
      // First order runs violet to red outward; the second order repeats it, fainter.
      float x1 = (along - 0.05) / 0.32;
      float x2 = (along - 0.3) / 0.5;
      vec3 c1 = spectrum(0.67 * (1.0 - clamp(x1, 0.0, 1.0))) * smoothstep(-0.1, 0.05, x1) * (1.0 - smoothstep(0.95, 1.1, x1));
      vec3 c2 = spectrum(0.67 * (1.0 - clamp(x2, 0.0, 1.0))) * smoothstep(-0.1, 0.05, x2) * (1.0 - smoothstep(0.95, 1.1, x2)) * 0.4;
      cd += (c1 + c2) * spoke * power;
    }
    holo += cd * tracks * zones * uCd * 1.4;
    // The tracked surface is a little darker than plain silver, so the colours pop.
    f0 *= 1.0 - uCd * 0.18;
  }

  // Metal: the reflection tinted by the metal, whiter at grazing angles.
  float cosT = clamp(dot(N, V), 0.0, 1.0);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - cosT, 5.0);
  vec3 col = refl * F;
  col += F * (spec * 6.0 * spread + glow * 0.3) * uHover;
  col += holo;

  // Stains. Each mostly shows where light catches it.
  float catchLight = glow * 1.8 * uHover + luma(lights) * 0.12;
  vec3 specTint = mix(vec3(1.0), f0, 0.6);

  if (uScratch > 0.001) {
    float scr = scratchLayer(p, 9.0, 0.05 + 0.3 * uScratch, 1.3 + uSeed)
              + 0.6 * scratchLayer(p, 21.0, 0.03 + 0.24 * uScratch, 4.1 + uSeed);
    col += specTint * scr * uScratchGain * min(uScratch * 2.5, 1.0) * (0.015 + catchLight);
  }

  // Fingers hold the back opposite the thumb on the front.
  vec2 hp = vec2(mix(p.x, -p.x, uSide), p.y);
  float film = (smudges(p, uSmudge) + fingerprints(hp, aspect, uPrints)) * uStainGain;
  col = mix(col, vec3(luma(col)) * 0.92 + 0.01, clamp(film * 0.14, 0.0, 0.5));
  col += vec3(film) * (0.006 + glow * 0.3 * uHover + luma(lights) * 0.04);

  float spots = waterSpots(p, uSpots) * uStainGain;
  col = mix(col, vec3(0.7, 0.71, 0.72), clamp(spots * 0.16, 0.0, 0.6));
  col += vec3(spots) * catchLight * 0.25;

  col = toSrgb(aces(col * 1.1));
  col += (hash(frag * 1.37 + uSeed) - 0.5) * uGrain;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

interface FrameInput {
  rx: number;
  ry: number;
  hover: number;
  px: number;
  py: number;
  wear: Wear;
  /** Degrees past edge-on that are still worth drawing: motion-blur copies may still see this face. */
  reach: number;
}

/** Copies of a face's metal for the motion-blur samples, filled after each WebGL draw. */
interface Mirror {
  active: boolean;
  canvases: Set<HTMLCanvasElement>;
}

/** Motion-blur copies are drawn at this fraction of the face canvas resolution. */
const MIRROR_SCALE = 0.5;

const UNIFORMS = [
  "uRes", "uDpr", "uRadius", "uTilt", "uPointer", "uHover", "uVideo", "uVideoMix",
  "uVideoAspect", "uF0", "uHolo", "uCd", "uAniso", "uBlur", "uSparkle", "uSoft", "uLightGain",
  "uBrush", "uPeel", "uGrain", "uDesat", "uExposure", "uLights", "uPrints", "uSmudge",
  "uSpots", "uScratch", "uStainGain", "uScratchGain", "uSide", "uSeed",
] as const;

const DEG = Math.PI / 180;

class MetalRenderer {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private texture: WebGLTexture;
  private loc = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private raf = 0;
  private last = 0;
  private video: HTMLVideoElement | null = null;
  private videoReady = false;
  private videoMix = 0;
  private visible = true;
  private dpr = 1;
  private radius = 0;
  private finish: FinishParams = FINISHES.silver;
  private surface: TextureParams = TEXTURES.polished;
  /** Motion-blur copies of this face, refreshed after every draw while the card is smearing. */
  mirror: Mirror | null = null;

  static create(canvas: HTMLCanvasElement, read: () => FrameInput, seed: number, side: number) {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return null;
    try {
      return new MetalRenderer(canvas, gl, read, seed, side);
    } catch (error) {
      console.warn("[TiltCard] WebGL metal disabled, using the CSS fallback.", error);
      return null;
    }
  }

  private constructor(
    private canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext,
    private read: () => FrameInput,
    private seed: number,
    private side: number,
  ) {
    this.gl = gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "link failed");
    }
    this.program = program;
    gl.useProgram(program);

    // One triangle that covers the whole canvas.
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    for (const name of UNIFORMS) this.loc[name] = gl.getUniformLocation(program, name);

    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }

  setMaterial(finish: FinishParams, surface: TextureParams) {
    this.finish = finish;
    this.surface = surface;
    this.request();
  }

  setVideo(video: HTMLVideoElement | null) {
    this.video = video;
    if (!video) this.videoReady = false;
    this.request();
  }

  setSize(width: number, height: number, radius: number) {
    // A touch over 1:1 so the grain stays crisp while the card is scaled up on hover.
    this.dpr = Math.min(window.devicePixelRatio || 1, 2) * 1.06;
    this.radius = radius;
    const w = Math.max(1, Math.round(width * this.dpr));
    const h = Math.max(1, Math.round(height * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      // Resizing clears the canvas: repaint now, not next frame, so it never flashes blank.
      this.drawNow();
    }
    this.request();
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.request();
  }

  request() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    const { gl } = this;
    gl.deleteTexture(this.texture);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
  }

  private drawNow() {
    if (!this.visible) return;
    const s = this.read();
    if (Math.abs(s.ry) > 92 + s.reach || Math.abs(s.rx) > 92) return;
    this.draw(s);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible) return;
    const s = this.read();
    // Facing away from the viewer: nothing to draw until the card turns back.
    if (Math.abs(s.ry) > 92 + s.reach || Math.abs(s.rx) > 92) {
      this.last = 0;
      return;
    }
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 1 / 60;
    this.last = now;

    const target = this.videoReady ? 1 : 0;
    this.videoMix += (target - this.videoMix) * (1 - Math.exp(-dt * 4));
    if (Math.abs(target - this.videoMix) < 0.003) this.videoMix = target;

    this.draw(s);

    // A live camera needs every frame; otherwise draw only while something moves.
    if (this.video || this.videoMix !== target) this.request();
    else this.last = 0;
  };

  private draw(s: FrameInput) {
    const { gl, loc, finish, surface, video } = this;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    let videoAspect = 16 / 9;
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      videoAspect = video.videoWidth / video.videoHeight;
      this.videoReady = true;
    }

    gl.uniform2f(loc.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(loc.uDpr, this.dpr);
    gl.uniform1f(loc.uRadius, this.radius * this.dpr);
    // Past edge-on (drawn only for motion-blur copies), shade it as seen edge-on.
    gl.uniform2f(loc.uTilt, s.rx * DEG, clamp(s.ry, -90, 90) * DEG);
    gl.uniform2f(loc.uPointer, s.px, s.py);
    gl.uniform1f(loc.uHover, clamp(s.hover, 0, 1));
    gl.uniform1i(loc.uVideo, 0);
    gl.uniform1f(loc.uVideoMix, this.videoMix);
    gl.uniform1f(loc.uVideoAspect, videoAspect);
    gl.uniform3fv(loc.uF0, finish.f0);
    gl.uniform1f(loc.uHolo, finish.holo);
    gl.uniform1f(loc.uCd, finish.cd);
    gl.uniform1f(loc.uDesat, finish.desat);
    gl.uniform1f(loc.uExposure, finish.exposure);
    gl.uniform1f(loc.uLightGain, finish.lights);
    gl.uniform2fv(loc.uAniso, surface.aniso);
    gl.uniform2fv(loc.uBlur, surface.blur);
    gl.uniform1f(loc.uBrush, surface.brush);
    gl.uniform1f(loc.uSparkle, surface.sparkle);
    gl.uniform1f(loc.uSoft, surface.soft);
    gl.uniform1f(loc.uPeel, surface.peel);
    gl.uniform1f(loc.uGrain, surface.grain);
    gl.uniform1f(loc.uLights, surface.lights);
    gl.uniform1f(loc.uPrints, s.wear.fingerprints);
    gl.uniform1f(loc.uSmudge, s.wear.smudges);
    gl.uniform1f(loc.uSpots, s.wear.waterSpots);
    gl.uniform1f(loc.uScratch, s.wear.scratches);
    gl.uniform1f(loc.uStainGain, 1.25 * surface.stains * finish.shows);
    gl.uniform1f(loc.uScratchGain, surface.scratch * finish.shows);
    gl.uniform1f(loc.uSide, this.side);
    gl.uniform1f(loc.uSeed, this.seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.copyToMirrors();
  }

  /**
   * Copy the frame into the motion-blur samples. This has to happen right
   * after drawing, while the WebGL drawing buffer still holds the frame.
   * The first copy is scaled down; the rest copy that small canvas.
   */
  private copyToMirrors() {
    const mirror = this.mirror;
    if (!mirror?.active || mirror.canvases.size === 0) return;
    const w = Math.max(1, Math.round(this.canvas.width * MIRROR_SCALE));
    const h = Math.max(1, Math.round(this.canvas.height * MIRROR_SCALE));
    let source: HTMLCanvasElement = this.canvas;
    for (const target of mirror.canvases) {
      if (target.width !== w || target.height !== h) {
        target.width = w;
        target.height = h;
      }
      const ctx = target.getContext("2d");
      if (!ctx) continue;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      source = target;
    }
  }
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(log ?? "shader compile failed");
  }
  return shader;
}

/* -------------------------------------------------------------------------- */
/*  One face of the card                                                      */
/* -------------------------------------------------------------------------- */

interface MetalFaceProps {
  side: "front" | "back";
  read: () => FrameInput;
  seed: number;
  finish: MetalFinish;
  texture: MetalTexture;
  roughness: number;
  wantsCamera: boolean;
  stream: MediaStream | null;
  hidden: boolean;
  depth: number;
  registry: React.MutableRefObject<Set<MetalRenderer>>;
  mirrors: React.MutableRefObject<Record<"front" | "back", Mirror>>;
  children?: React.ReactNode;
}

function MetalFace({
  side,
  read,
  seed,
  finish,
  texture,
  roughness,
  wantsCamera,
  stream,
  hidden,
  depth,
  registry,
  mirrors,
  children,
}: MetalFaceProps) {
  const clipRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const rendererRef = React.useRef<MetalRenderer | null>(null);
  const [webgl, setWebgl] = React.useState(false);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const clip = clipRef.current;
    if (!canvas || !clip) return;
    const renderer = MetalRenderer.create(canvas, read, seed, side === "back" ? 1 : 0);
    if (!renderer) return;
    renderer.mirror = mirrors.current[side];
    rendererRef.current = renderer;
    registry.current.add(renderer);
    setWebgl(true);

    let alive = true;
    const teardown = () => {
      if (!alive) return;
      alive = false;
      renderer.destroy();
      registry.current.delete(renderer);
      rendererRef.current = null;
    };

    const measure = () => {
      const radius = parseFloat(getComputedStyle(clip).borderTopLeftRadius) || 0;
      renderer.setSize(clip.clientWidth, clip.clientHeight, radius);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(clip);
    const onScreen = new IntersectionObserver(([entry]) => renderer.setVisible(entry.isIntersecting));
    onScreen.observe(clip);

    const onLost = (e: Event) => {
      e.preventDefault();
      teardown();
      setWebgl(false);
    };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      resize.disconnect();
      onScreen.disconnect();
      teardown();
      setWebgl(false);
    };
  }, [read, seed, side, registry, mirrors]);

  React.useEffect(() => {
    rendererRef.current?.setMaterial(FINISHES[finish], surfaceFor(texture, roughness));
  }, [finish, texture, roughness, webgl]);

  React.useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      if (stream) video.play().catch(() => {});
    }
    rendererRef.current?.setVideo(stream && video ? video : null);
  }, [stream, webgl]);

  const transform = side === "back" ? `rotateY(180deg) translateZ(${depth}px)` : `translateZ(${depth}px)`;

  return (
    <div
      className={`mtc-face mtc-face--${side}`}
      data-gl={webgl ? "true" : "false"}
      aria-hidden={hidden || undefined}
      style={{ transform }}
    >
      <div ref={clipRef} className="mtc-clip" aria-hidden="true">
        <div className="mtc-reflection">
          <div className="mtc-env" />
          {wantsCamera && <video ref={videoRef} className="mtc-video" muted playsInline />}
        </div>
        <div className="mtc-tint" />
        <div className="mtc-glaze" />
        <div className="mtc-grain" />
        <div className="mtc-sheen" />
        <div className="mtc-spot-soft" />
        <div className="mtc-spot-hot" />
        <canvas ref={canvasRef} className="mtc-canvas" />
      </div>
      <div className="mtc-rim" aria-hidden="true" />
      <div className="mtc-content">{children}</div>
    </div>
  );
}

/**
 * A face for a motion-blur sample: the same content, with the metal copied
 * from the real face's WebGL canvas instead of rendered again.
 */
function GhostFace({
  side,
  depth,
  mirror,
  children,
}: {
  side: "front" | "back";
  depth: number;
  mirror: Mirror;
  children?: React.ReactNode;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    mirror.canvases.add(canvas);
    return () => {
      mirror.canvases.delete(canvas);
    };
  }, [mirror]);

  const transform = side === "back" ? `rotateY(180deg) translateZ(${depth}px)` : `translateZ(${depth}px)`;

  return (
    <div className={`mtc-face mtc-face--${side}`} data-gl="true" style={{ transform }}>
      <div className="mtc-clip">
        <canvas ref={canvasRef} className="mtc-canvas" />
      </div>
      <div className="mtc-rim" />
      <div className="mtc-content">{children}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tilt card                                                                 */
/* -------------------------------------------------------------------------- */

export interface TiltCardProps {
  /** Maximum tilt angle in degrees. */
  tiltLimit?: number;
  /** Scale factor on hover. */
  scale?: number;
  /** Perspective distance in pixels. */
  perspective?: number;
  /** "evade" tilts away from the cursor, "gravitate" leans toward it. */
  effect?: "gravitate" | "evade";
  /** The cursor acts as a light over the card. */
  spotlight?: boolean;
  /** Colour of the steel, or a holographic foil. */
  finish?: MetalFinish;
  /** Surface treatment: mirror polish, bead-blasted satin, or brushed grain. */
  texture?: MetalTexture;
  /** How coarse the satin or brushed surface is, 0 to 1. */
  roughness?: number;
  /**
   * "camera" reflects the viewer through their webcam.
   * "environment" reflects a painted photo studio instead (also the fallback
   * while the camera is off, blocked or missing).
   */
  reflection?: "camera" | "environment";
  /** Stains and scratches. A number sets all of them; an object sets each, 0 to 1. */
  wear?: number | WearAmounts;
  /** Card thickness in pixels, visible on the edge as it tilts and flips. */
  thickness?: number;
  /** Play a metallic tap when the card is clicked or tapped. Off unless you turn it on. */
  sound?: boolean;
  /** Tap timbre, from 0 (a dull thock) to 1 (a bright ring). */
  tapTone?: number;
  /** Smear the card while it flips fast, the way a camera's shutter would. Off unless you turn it on. */
  motionBlur?: boolean;
  /**
   * On phones, tilt the card with the gyroscope: turn the phone and the card keeps its place in
   * the room ("gravitate" leans it with the phone instead). iOS asks first; see `usePhoneTilt`.
   */
  phoneTilt?: boolean;
  /** Content for the back of the card. Drag the card sideways or double-click it to flip. */
  back?: React.ReactNode;
  /** Show the back. Leave undefined to let double-click flip the card on its own. */
  flipped?: boolean;
  /** Start on the back when `flipped` is uncontrolled. */
  defaultFlipped?: boolean;
  /** Called when a double-click asks to flip the card. */
  onFlip?: (flipped: boolean) => void;
  /** Card front content, painted on top of the metal. */
  children?: React.ReactNode;
  /** Classes for the card: size and border radius go here. */
  className?: string;
  /** Inline styles for the card. */
  style?: React.CSSProperties;
}

interface DragState {
  id: number;
  x0: number;
  y0: number;
  flip0: number;
  active: boolean;
  samples: { t: number; a: number }[];
}

type Channel = "rx" | "ry" | "s" | "hover" | "flip";
type Vec = Record<Channel, number>;
const CHANNELS: readonly Channel[] = ["rx", "ry", "s", "hover", "flip"];

/** [stiffness, damping] per channel, tuned to feel like 18 g of steel rather than plastic. */
const SPRINGS: Record<Channel, readonly [number, number]> = {
  rx: [150, 17],
  ry: [150, 17],
  s: [300, 24],
  hover: [170, 26],
  flip: [95, 13],
};

/** CSS fallback: how far the reflection slides, in % of its own size, per degree of tilt. */
const REFLECTION_GAIN = 0.9;
/** CSS fallback: keep the oversized reflection layer from showing its edges. */
const REFLECTION_MAX = 13;

/** Motion blur: copies per frame, counting the card itself. Odd, so the card holds the middle of the shutter. */
const BLUR_SAMPLES = 7;
/** Motion blur: how long each frame's shutter stays open, in seconds. */
const BLUR_SHUTTER = 1 / 45;
/** Motion blur: degrees turned while the shutter is open where the smear starts, reaches full strength, and stops growing. */
const BLUR_START = 1.5;
const BLUR_FULL = 6;
const BLUR_MAX = 40;

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function smoothstep(lo: number, hi: number, v: number) {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

const wrapAngle = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

function seedFrom(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 10;
}

export function TiltCard({
  tiltLimit = 15,
  scale = 1.05,
  perspective = 1200,
  effect = "evade",
  spotlight = true,
  finish = "silver",
  texture = "polished",
  roughness = 0.5,
  reflection = "camera",
  wear = 0.35,
  thickness = 6,
  sound = false,
  tapTone = 0.2,
  motionBlur = false,
  phoneTilt = false,
  back,
  flipped,
  defaultFlipped = false,
  onFlip,
  children,
  className,
  style,
}: TiltCardProps) {
  useInjectedStyles();

  const rootRef = React.useRef<HTMLDivElement>(null);
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const stackRef = React.useRef<HTMLDivElement>(null);
  const sampleRef = React.useRef<HTMLDivElement>(null);
  const ghostRefs = React.useRef<(HTMLDivElement | null)[]>([]);
  const renderers = React.useRef(new Set<MetalRenderer>());
  const mirrors = React.useRef<Record<"front" | "back", Mirror>>({
    front: { active: false, canvases: new Set() },
    back: { active: false, canvases: new Set() },
  });
  const reduceMotion = usePrefersReducedMotion();
  const id = React.useId();
  const seed = seedFrom(id);
  const brushId = `mtc-brush-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  /* camera ----------------------------------------------------------------- */

  const wantsCamera = reflection === "camera";
  const camera = useMirrorCamera();
  const stream = wantsCamera && camera.status === "live" ? camera.stream : null;

  React.useEffect(() => {
    if (!wantsCamera) return;
    const release = holdCamera();
    void startCamera();
    return release;
  }, [wantsCamera]);

  /* flip ------------------------------------------------------------------- */

  const hasBack = back !== undefined && back !== null;
  const [innerFlipped, setInnerFlipped] = React.useState(defaultFlipped);
  const isFlipped = hasBack && (flipped ?? innerFlipped);

  const toggleFlip = () => {
    if (!hasBack) return;
    const next = !isFlipped;
    if (flipped === undefined) setInnerFlipped(next);
    onFlip?.(next);
  };

  /* motion ----------------------------------------------------------------- */

  const amounts = normalizeWear(wear);
  const wearKey = `${amounts.fingerprints}|${amounts.smudges}|${amounts.waterSpots}|${amounts.scratches}`;

  const motion = React.useRef({
    cur: { rx: 0, ry: 0, s: 1, hover: 0, flip: isFlipped ? 180 : 0 } as Vec,
    vel: { rx: 0, ry: 0, s: 0, hover: 0, flip: 0 } as Vec,
    target: { rx: 0, ry: 0, s: 1, hover: 0, flip: isFlipped ? 180 : 0 } as Vec,
    pointer: { x: 0.5, y: 0.5 },
    pressed: false,
    drag: null as DragState | null,
    lastDrag: 0,
    frame: 0,
    last: 0,
  });

  /** Motion blur state: whether the copies are showing, and how fast the card is turning over. */
  const blur = React.useRef({ on: false, angle: 0, at: 0, speed: 0, reach: 0, phase: 0, quietSince: 0, width: 300 });

  const tilt = { limit: reduceMotion ? 0 : tiltLimit, dir: effect === "evade" ? 1 : -1 };
  const opts = React.useRef({ spotlight, wear: amounts, blur: motionBlur && !reduceMotion, tilt });
  opts.current = { spotlight, wear: amounts, blur: motionBlur && !reduceMotion, tilt };

  const setBlur = React.useCallback((on: boolean) => {
    const b = blur.current;
    if (b.on === on) return;
    b.on = on;
    b.reach = 0;
    b.quietSince = 0;
    mirrors.current.front.active = on;
    mirrors.current.back.active = on;
    // Measured once per smear rather than every frame, to avoid forcing layout mid-animation.
    if (on) b.width = rootRef.current?.offsetWidth || b.width;
    const stack = stackRef.current;
    if (on) stack?.setAttribute("data-blur", "on");
    else stack?.removeAttribute("data-blur");
    if (!on && sampleRef.current) sampleRef.current.style.opacity = "";
  }, []);

  /**
   * Motion blur. A camera's shutter stays open for a moment, so a card that
   * turns while it's open lands on the film at every angle in between. Copies
   * of the card stand in for those angles, spread evenly across the shutter
   * and centred on the card itself, and the stack adds them up like light on
   * film: solid where every copy overlaps, fading where only some pass.
   */
  const paintBlur = React.useCallback(
    (now: number) => {
      const m = motion.current;
      const b = blur.current;

      // How fast the card is turning over, in degrees per second.
      if (m.drag?.active) {
        // In the hand it follows the pointer. Pointer events arrive unevenly, so smooth it a little.
        const elapsed = b.at ? (now - b.at) / 1000 : 0;
        if (elapsed > 0 && elapsed < 0.1) {
          const raw = (m.cur.flip - b.angle) / elapsed;
          b.speed += (raw - b.speed) * (1 - Math.exp(-elapsed / 0.03));
        } else {
          b.speed = 0;
        }
      } else {
        b.speed = m.vel.flip;
      }
      b.angle = m.cur.flip;
      b.at = now;

      // The copies borrow the WebGL metal, so the CSS fallback goes without.
      const enabled = opts.current.blur && renderers.current.size > 0;
      const spread = enabled ? Math.min(Math.abs(b.speed) * BLUR_SHUTTER, BLUR_MAX) : 0;
      const strength = smoothstep(BLUR_START, BLUR_FULL, spread);

      if (strength > 0) {
        b.quietSince = 0;
        setBlur(true);
      } else if (b.on) {
        // Wait a moment before taking the copies down, so a slow drag doesn't flicker them.
        if (!b.quietSince) b.quietSince = now;
        if (!enabled || now - b.quietSince > 250) setBlur(false);
      }
      if (!b.on) return;

      // Each copy gets an equal share; the card keeps whatever the copies leave.
      const share = strength / BLUR_SAMPLES;
      if (sampleRef.current) sampleRef.current.style.opacity = (1 - share * (BLUR_SAMPLES - 1)).toFixed(4);
      // Faces just past edge-on still show in the copies, so keep drawing them.
      b.reach = spread / 2 + 3;

      // Shift the copies along a little every frame, so they blend into one smear instead of a strobe.
      b.phase = (b.phase + 0.618034) % 1;
      const { rx, ry, s, hover, flip } = m.cur;
      const sweep = Math.sign(b.speed) * spread;
      const middle = (BLUR_SAMPLES - 1) / 2;
      // Neighbouring copies land this many pixels apart at the card's outer edge (most when it's
      // side-on, least when it faces you). Soften each copy by about half that, so the edges
      // merge into one smear instead of showing as steps.
      const gap = (b.width / 2) * (spread / BLUR_SAMPLES) * DEG * Math.abs(Math.sin((ry + flip) * DEG));
      const soften = Math.min(gap * 0.5, 8);
      const filter = soften > 0.3 ? `blur(${soften.toFixed(2)}px)` : "";
      let g = 0;
      for (let j = 0; j < BLUR_SAMPLES; j++) {
        if (j === middle) continue; // the card itself holds the middle of the shutter
        const ghost = ghostRefs.current[g++];
        const surface = ghost?.firstElementChild as HTMLElement | null | undefined;
        if (!ghost || !surface) continue;
        const turn = flip + sweep * ((j + b.phase) / BLUR_SAMPLES - 0.5);
        ghost.style.opacity = share.toFixed(4);
        ghost.style.filter = filter;
        const set = (name: string, value: string) => surface.style.setProperty(name, value);
        set("--mtc-rx", `${rx.toFixed(3)}deg`);
        set("--mtc-ry", `${ry.toFixed(3)}deg`);
        set("--mtc-flip", `${turn.toFixed(3)}deg`);
        set("--mtc-scale", s.toFixed(4));
        set("--mtc-hover", clamp(hover, 0, 1).toFixed(3));
        set("--mtc-nx", (ry / 20).toFixed(4));
        set("--mtc-ny", (rx / 20).toFixed(4));
      }
    },
    [setBlur],
  );

  const paint = React.useCallback((now: number) => {
    const el = surfaceRef.current;
    if (!el) return;
    const { rx, ry, s, hover, flip } = motion.current.cur;
    const set = (name: string, value: string) => el.style.setProperty(name, value);
    set("--mtc-rx", `${rx.toFixed(3)}deg`);
    set("--mtc-ry", `${ry.toFixed(3)}deg`);
    set("--mtc-flip", `${flip.toFixed(3)}deg`);
    set("--mtc-scale", s.toFixed(4));
    set("--mtc-hover", clamp(hover, 0, 1).toFixed(3));
    set("--mtc-ox", `${clamp(-ry * REFLECTION_GAIN, -REFLECTION_MAX, REFLECTION_MAX).toFixed(3)}%`);
    set("--mtc-oy", `${clamp(rx * REFLECTION_GAIN, -REFLECTION_MAX, REFLECTION_MAX).toFixed(3)}%`);
    set("--mtc-nx", (ry / 20).toFixed(4));
    set("--mtc-ny", (rx / 20).toFixed(4));
    paintBlur(now);
    renderers.current.forEach((r) => r.request());
  }, [paintBlur]);

  const animate = React.useCallback(() => {
    const m = motion.current;
    if (m.frame) return;
    const tick = (now: number) => {
      const dt = m.last ? Math.min((now - m.last) / 1000, 1 / 30) : 1 / 60;
      m.last = now;
      let settled = true;
      for (const k of CHANNELS) {
        const [stiffness, damping] = SPRINGS[k];
        const accel = stiffness * (m.target[k] - m.cur[k]) - damping * m.vel[k];
        m.vel[k] += accel * dt;
        m.cur[k] += m.vel[k] * dt;
        if (Math.abs(m.vel[k]) < 0.002 && Math.abs(m.target[k] - m.cur[k]) < 0.002) {
          m.cur[k] = m.target[k];
          m.vel[k] = 0;
        } else {
          settled = false;
        }
      }
      paint(now);
      if (settled) {
        m.frame = 0;
        m.last = 0;
        setBlur(false); // at rest nothing smears
      } else {
        m.frame = requestAnimationFrame(tick);
      }
    };
    m.frame = requestAnimationFrame(tick);
  }, [paint, setBlur]);

  React.useEffect(
    () => () => {
      // Clear the id too, or a remount (StrictMode, fast refresh) thinks a frame is still queued.
      const m = motion.current;
      cancelAnimationFrame(m.frame);
      m.frame = 0;
      m.last = 0;
    },
    [],
  );

  React.useEffect(() => {
    const m = motion.current;
    const k = Math.round(m.target.flip / 180);
    // Turn forward to the requested side, keeping any whole turns from earlier drags.
    if ((Math.abs(k) % 2 === 1) !== isFlipped) m.target.flip = (k + 1) * 180;
    animate();
  }, [isFlipped, animate]);

  React.useEffect(() => {
    renderers.current.forEach((r) => r.request());
  }, [spotlight, wearKey]);

  // Each face sees the card's tilt plus the flip; the back is turned half a revolution.
  const readFace = React.useCallback((offset: number): FrameInput => {
    const m = motion.current;
    const o = opts.current;
    return {
      rx: m.cur.rx,
      ry: wrapAngle(m.cur.ry + m.cur.flip + offset),
      hover: o.spotlight ? m.cur.hover : 0,
      px: m.pointer.x,
      py: m.pointer.y,
      wear: o.wear,
      reach: blur.current.reach,
    };
  }, []);
  const readFront = React.useCallback(() => readFace(0), [readFace]);
  const readBack = React.useCallback(() => readFace(-180), [readFace]);

  /* phone tilt ------------------------------------------------------------- */

  // Turn the phone and the card leans the other way, as if it kept its place in the room
  // ("gravitate" leans it with the phone), and the light slides across it.
  React.useEffect(() => {
    if (!phoneTilt || reduceMotion || typeof window === "undefined") return;
    const m = motion.current;
    const turned = { x: 0, y: 0, at: 0 };
    const onMotion = (e: DeviceMotionEvent) => {
      const rate = e.rotationRate;
      if (rate?.beta == null || rate.gamma == null) return;
      const now = performance.now();
      const dt = turned.at ? Math.min((now - turned.at) / 1000, 0.1) : 0;
      turned.at = now;
      if (dt === 0) return;
      // The gyroscope reports in the phone's own axes; turn them to match the screen.
      const legacy = (window as unknown as { orientation?: number }).orientation;
      const angle = (((screen.orientation?.angle ?? legacy ?? 0) % 360) + 360) % 360;
      const [ax, ay] =
        angle === 90
          ? [-rate.gamma, rate.beta]
          : angle === 180
            ? [-rate.beta, -rate.gamma]
            : angle === 270
              ? [rate.gamma, -rate.beta]
              : [rate.beta, rate.gamma];
      // How far the phone has turned lately. It eases back to zero, so the card rests level
      // however the phone is held, and only a turn tilts it.
      const keep = Math.exp(-dt / 2.5);
      turned.x = (turned.x + ax * dt) * keep;
      turned.y = (turned.y + ay * dt) * keep;
      if (m.pressed || m.drag) return; // a finger on the card takes over

      const { limit, dir } = opts.current.tilt;
      if (!limit) return;
      const rx = clamp(turned.x * 0.8 * dir, -limit, limit);
      const ry = clamp(-turned.y * 0.8 * dir, -limit, limit);
      // The light sits where a cursor would to cause this tilt, and comes up as the card leans.
      const nx = ry / (limit * dir);
      const ny = -rx / (limit * dir);
      const hover = smoothstep(0.1, 0.7, Math.hypot(nx, ny)) * 0.85;
      const t = m.target;
      if (Math.abs(rx - t.rx) + Math.abs(ry - t.ry) < 0.05 && Math.abs(hover - t.hover) < 0.01) return;
      t.rx = rx;
      t.ry = ry;
      t.hover = hover;
      m.pointer = { x: 0.5 + nx * 0.5, y: 0.5 + ny * 0.5 };
      surfaceRef.current?.style.setProperty("--mtc-px", `${(m.pointer.x * 100).toFixed(2)}%`);
      surfaceRef.current?.style.setProperty("--mtc-py", `${(m.pointer.y * 100).toFixed(2)}%`);
      animate();
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [phoneTilt, reduceMotion, animate]);

  /* pointer ---------------------------------------------------------------- */

  const track = (e: React.PointerEvent<HTMLDivElement>, holding = false) => {
    const root = rootRef.current;
    const el = surfaceRef.current;
    if (!root || !el) return;
    // Measure the untransformed wrapper so the tilt can't feed back into itself.
    const r = root.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width, 0, 1);
    const y = clamp((e.clientY - r.top) / r.height, 0, 1);
    const m = motion.current;
    m.pointer = { x, y };
    el.style.setProperty("--mtc-px", `${(x * 100).toFixed(2)}%`);
    el.style.setProperty("--mtc-py", `${(y * 100).toFixed(2)}%`);

    const dir = effect === "evade" ? 1 : -1;
    const limit = reduceMotion ? 0 : tiltLimit;
    if (holding) {
      // Held by the edge while it turns: no sideways tilt, a slight lean from the grip.
      m.target.ry = 0;
      m.target.rx = -(y * 2 - 1) * limit * 0.35;
    } else {
      m.target.ry = (x * 2 - 1) * limit * dir;
      m.target.rx = -(y * 2 - 1) * limit * dir;
    }
    m.target.s = reduceMotion ? 1 : scale * (m.pressed ? 0.97 : 1);
    m.target.hover = 1;
    animate();
  };

  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current;
    m.pressed = true;
    track(e);
    if (hasBack) {
      // Possibly a grab: it becomes one once the pointer moves sideways.
      m.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, flip0: m.cur.flip, active: false, samples: [] };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* without capture the grab still works while the pointer stays over the card */
      }
    }
    if (!reduceMotion) {
      // A tap pushes the card away under the finger, and it rocks back on its own weight.
      m.vel.ry += (m.pointer.x * 2 - 1) * 70;
      m.vel.rx += -(m.pointer.y * 2 - 1) * 70;
    }
    animate();
    if (sound) playTap(m.pointer.x, m.pointer.y, finish, tapTone);
    if (e.pointerType === "touch") navigator.vibrate?.(8);
  };

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current;
    const drag = m.drag;
    if (drag && drag.id === e.pointerId) {
      if (!drag.active) {
        const dx = e.clientX - drag.x0;
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(e.clientY - drag.y0)) {
          drag.active = true;
          drag.x0 = e.clientX; // start turning from here, so the card doesn't jump
          drag.flip0 = m.cur.flip;
          rootRef.current?.setAttribute("data-dragging", "true");
        }
      }
      if (drag.active) {
        const width = rootRef.current?.getBoundingClientRect().width || 300;
        // Dragging about 80% of the card's width turns it over.
        const angle = drag.flip0 + ((e.clientX - drag.x0) / (width * 0.8)) * 180;
        const now = performance.now();
        drag.samples.push({ t: now, a: angle });
        while (drag.samples.length > 2 && now - drag.samples[0].t > 100) drag.samples.shift();
        m.cur.flip = angle;
        m.target.flip = angle;
        m.vel.flip = 0;
        track(e, true);
        return;
      }
    }
    track(e);
  };

  const release = (e: React.PointerEvent<HTMLDivElement>) => {
    const m = motion.current;
    resumeAudio();
    const drag = m.drag;
    m.drag = null;
    if (drag) {
      try {
        e.currentTarget.releasePointerCapture(drag.id);
      } catch {
        /* already released */
      }
    }
    if (drag?.active) {
      rootRef.current?.removeAttribute("data-dragging");
      m.lastDrag = performance.now();
      const first = drag.samples[0];
      const last = drag.samples[drag.samples.length - 1];
      const dt = first && last ? (last.t - first.t) / 1000 : 0;
      const velocity = dt > 0 ? clamp((last.a - first.a) / dt, -1800, 1800) : 0;
      // Let go and it lands on whichever face the throw carries it to.
      const start = Math.round(drag.flip0 / 180);
      const k = clamp(Math.round((m.cur.flip + velocity * 0.12) / 180), start - 2, start + 2);
      m.target.flip = k * 180;
      m.vel.flip = velocity;
      if ((Math.abs(k) % 2 === 1) !== isFlipped) toggleFlip();
    }
    if (m.pressed) {
      m.pressed = false;
      if (m.target.hover > 0) m.target.s = reduceMotion ? 1 : scale;
    }
    animate();
  };

  const settle = () => {
    const m = motion.current;
    if (m.drag?.active) return; // a grab in progress ends on pointerup
    m.pressed = false;
    m.drag = null;
    Object.assign(m.target, { rx: 0, ry: 0, s: 1, hover: 0 });
    animate();
  };

  const cancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (motion.current.drag?.active) release(e);
    else settle();
  };

  const onDoubleClick = () => {
    // Two quick drags also make a double-click; only a real double-click flips.
    if (performance.now() - motion.current.lastDrag < 500) return;
    toggleFlip();
  };

  /* render ----------------------------------------------------------------- */

  const depth = Math.max(0, thickness) / 2;
  const layers = thickness > 0 ? clamp(Math.round(thickness), 2, 12) : 0;
  const edgeZ = Array.from({ length: layers }, (_, i) => -depth + ((i + 0.5) * thickness) / layers);
  const faceProps = { seed, finish, texture, roughness, wantsCamera, stream, depth, registry: renderers, mirrors };

  const surfaceClass = className ? `mtc-surface ${className}` : "mtc-surface";
  const surfaceData = {
    "data-finish": finish,
    "data-texture": texture,
    "data-live": stream ? "true" : "false",
    "data-spotlight": spotlight ? "true" : "false",
  };
  const surfaceStyle = { "--mtc-brush": `url("#${brushId}")`, ...style } as React.CSSProperties;

  // Motion-blur copies: faint and moving, so they make do with fewer edge slices.
  const ghosts = motionBlur && !reduceMotion ? BLUR_SAMPLES - 1 : 0;
  const ghostLayers = Math.min(layers, 6);
  const ghostEdgeZ = Array.from({ length: ghostLayers }, (_, i) => -depth + ((i + 0.5) * thickness) / ghostLayers);

  return (
    <div
      ref={rootRef}
      className="mtc-root"
      data-flippable={hasBack ? "true" : undefined}
      style={{ "--mtc-perspective": `${perspective}px` } as React.CSSProperties}
      onPointerEnter={(e) => track(e)}
      onPointerMove={move}
      onPointerDown={press}
      onPointerUp={release}
      onPointerLeave={settle}
      onPointerCancel={cancel}
      onDoubleClick={hasBack ? onDoubleClick : undefined}
    >
      <svg className="mtc-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <filter id={brushId} x="-5%" y="-5%" width="110%" height="110%">
          {/* CSS fallback: grooves run left to right, so reflections smear up and down. */}
          <feGaussianBlur stdDeviation="0.5 6" />
        </filter>
      </svg>

      <div ref={stackRef} className="mtc-stack">
        {Array.from({ length: ghosts }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              ghostRefs.current[i] = el;
              el?.setAttribute("inert", "");
            }}
            className="mtc-sample mtc-sample--ghost"
            aria-hidden="true"
          >
            <div className={`${surfaceClass} mtc-surface--ghost`} {...surfaceData} style={surfaceStyle}>
              {ghostEdgeZ.map((z, k) => (
                <div key={k} className="mtc-edge" style={{ transform: `translateZ(${z.toFixed(2)}px)` }} />
              ))}
              <GhostFace side="front" depth={depth} mirror={mirrors.current.front}>
                {children}
              </GhostFace>
              {hasBack && (
                <GhostFace side="back" depth={depth} mirror={mirrors.current.back}>
                  {back}
                </GhostFace>
              )}
            </div>
          </div>
        ))}

        <div ref={sampleRef} className="mtc-sample">
          <div
            ref={surfaceRef}
            className={surfaceClass}
            {...surfaceData}
            data-flipped={isFlipped ? "true" : "false"}
            style={surfaceStyle}
          >
            {edgeZ.map((z, i) => (
              <div key={i} className="mtc-edge" aria-hidden="true" style={{ transform: `translateZ(${z.toFixed(2)}px)` }} />
            ))}
            <MetalFace side="front" read={readFront} hidden={isFlipped} {...faceProps}>
              {children}
            </MetalFace>
            {hasBack && (
              <MetalFace side="back" read={readBack} hidden={!isFlipped} {...faceProps}>
                {back}
              </MetalFace>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function usePrefersReducedMotion() {
  return React.useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED_MOTION);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

const STYLE_ID = "mirror-tilt-card-styles";

function useInjectedStyles() {
  React.useInsertionEffect(() => {
    let tag = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!tag) {
      tag = document.createElement("style");
      tag.id = STYLE_ID;
      document.head.appendChild(tag);
    }
    if (tag.textContent !== CSS) tag.textContent = CSS;
  }, []);
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

// CSS fallback: horizontal brushing, long in x, short in y.
const GRAIN = svgUrl(
  `<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.004 0.85' numOctaves='2' seed='7' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`,
);

// Frosting for laser-etched text.
const ETCH = svgUrl(
  `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><filter id='e'><feTurbulence type='fractalNoise' baseFrequency='1.15' numOctaves='2' seed='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(#e)'/></svg>`,
);

/*
 * Layout props (size, radius) live in :where() so a className on the card
 * always wins, whatever order the stylesheets load in.
 */
const CSS = /* css */ `
.mtc-root{
  display:inline-block;vertical-align:top;
  -webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;
  touch-action:pan-y; /* sideways drags turn the card; vertical ones still scroll the page */
}
.mtc-root[data-flippable="true"]{cursor:grab}
.mtc-root[data-dragging="true"]{cursor:grabbing}
.mtc-defs{position:absolute;width:0;height:0;overflow:hidden}
:where(.mtc-surface){position:relative;display:block;width:320px;aspect-ratio:85.6/53.98;border-radius:20px}
.mtc-surface{
  --mtc-rx:0deg;--mtc-ry:0deg;--mtc-flip:0deg;--mtc-scale:1;--mtc-hover:0;
  --mtc-ox:0%;--mtc-oy:0%;--mtc-nx:0;--mtc-ny:0;--mtc-px:50%;--mtc-py:50%;--mtc-sheen:.5;
  /* the perspective lives in the transform, so motion-blur copies each carry their own */
  transform:perspective(var(--mtc-perspective,1200px)) rotateX(var(--mtc-rx)) rotateY(calc(var(--mtc-ry) + var(--mtc-flip))) scale(var(--mtc-scale));
  transform-style:preserve-3d;
  will-change:transform;
  box-shadow:
    0 1px 1px rgba(0,0,0,.4),
    0 calc(5px + var(--mtc-hover) * 5px) calc(9px + var(--mtc-hover) * 9px) -3px rgba(0,0,0,.45),
    calc(var(--mtc-nx) * -26px) calc(28px + var(--mtc-ny) * 16px + var(--mtc-hover) * 12px) calc(48px + var(--mtc-hover) * 30px) -16px rgba(0,0,0,.7);
}
/* each face is one flat layer; the other side is hidden when it turns away */
.mtc-face{position:absolute;inset:0;border-radius:inherit;-webkit-backface-visibility:hidden;backface-visibility:hidden}
/* stacked slices between the faces make the milled edge */
.mtc-edge{position:absolute;inset:0;border-radius:inherit;background:var(--mtc-edge);pointer-events:none}

/* motion blur: copies of the card at the angles it turns through while the shutter is open */
.mtc-stack{position:relative}
.mtc-sample{position:relative}
.mtc-sample--ghost{position:absolute;inset:0;display:none;pointer-events:none}
.mtc-sample--ghost>.mtc-surface{
  position:absolute!important;inset:0!important;margin:0!important;
  width:auto!important;height:auto!important;aspect-ratio:auto!important;
}
/* added together like light on film: solid where every copy overlaps, fading where few pass */
.mtc-stack[data-blur="on"]{isolation:isolate}
.mtc-stack[data-blur="on"]>.mtc-sample{mix-blend-mode:plus-lighter}
.mtc-stack[data-blur="on"]>.mtc-sample--ghost{display:block}

/* finishes (colour) -------------------------------------------------------- */
.mtc-surface[data-finish="silver"]{
  --mtc-base:#9aa3ad;--mtc-edge:linear-gradient(180deg,#e3e7eb,#6b727a);
  --mtc-env:linear-gradient(180deg,#fbfcfd 0%,#d8dee5 22%,#9aa4af 40%,#2b3038 49%,#59616b 53%,#c3cad2 68%,#eef1f4 84%,#a7afb8 100%);
  --mtc-video-filter:grayscale(.4) contrast(1.16) brightness(1.14);
  --mtc-tint:#d5dde7;--mtc-glaze:.34;
  --mtc-etch:#8a9199;--mtc-etch-lip:rgba(255,255,255,.3);--mtc-etch-shade:rgba(0,0,0,.25);
}
.mtc-surface[data-finish="platinum"]{
  --mtc-base:#a8a49c;--mtc-edge:linear-gradient(180deg,#ebe7df,#77736b);
  --mtc-env:linear-gradient(180deg,#fbfaf7 0%,#e2ded6 22%,#a9a59d 40%,#34322e 49%,#66625b 53%,#cdc9c1 68%,#f2efe9 84%,#b3afa7 100%);
  --mtc-video-filter:grayscale(.6) contrast(1.12) brightness(1.15);
  --mtc-tint:#dcd7cc;--mtc-glaze:.32;
  --mtc-etch:#97938b;--mtc-etch-lip:rgba(255,255,255,.3);--mtc-etch-shade:rgba(0,0,0,.22);
}
.mtc-surface[data-finish="space-grey"]{
  --mtc-base:#4b5058;--mtc-edge:linear-gradient(180deg,#80868e,#26292e);
  --mtc-env:linear-gradient(180deg,#a6acb4 0%,#7c828a 22%,#4c5158 40%,#16181b 49%,#2e3237 53%,#666c74 68%,#8f959d 84%,#555a62 100%);
  --mtc-video-filter:grayscale(.7) contrast(1.3) brightness(1.05);
  --mtc-tint:#7d848d;--mtc-glaze:.38;
  /* the laser burns through the coating to bright steel */
  --mtc-etch:#a3a8ae;--mtc-etch-lip:rgba(255,255,255,.1);--mtc-etch-shade:rgba(0,0,0,.45);
}
.mtc-surface[data-finish="black"]{
  --mtc-base:#1b1d21;--mtc-edge:linear-gradient(180deg,#4a4f56,#0c0d0f);
  --mtc-env:linear-gradient(180deg,#6b717a 0%,#30343a 25%,#121417 47%,#050607 52%,#24272c 66%,#4c5159 85%,#1c1e22 100%);
  --mtc-video-filter:grayscale(.85) contrast(1.5) brightness(1.05);
  --mtc-tint:#5b626c;--mtc-glaze:.4;
  --mtc-etch:#a6acb3;--mtc-etch-lip:rgba(255,255,255,.08);--mtc-etch-shade:rgba(0,0,0,.55);
}
.mtc-surface[data-finish="gold"]{
  --mtc-base:#c99a45;--mtc-edge:linear-gradient(180deg,#f1d390,#8a6420);
  --mtc-env:linear-gradient(180deg,#fff4d6 0%,#f0cf7f 22%,#b8862e 42%,#4a3410 50%,#8a6424 55%,#e2b960 70%,#fbe6a6 86%,#c79a3e 100%);
  --mtc-video-filter:grayscale(1) contrast(1.22) brightness(1.28);
  --mtc-tint:#eec266;--mtc-glaze:.3;
  --mtc-etch:#a9a79f;--mtc-etch-lip:rgba(255,240,205,.32);--mtc-etch-shade:rgba(60,38,0,.3);
}
.mtc-surface[data-finish="rose-gold"]{
  --mtc-base:#c98f7c;--mtc-edge:linear-gradient(180deg,#f2c5b5,#8a5a4a);
  --mtc-env:linear-gradient(180deg,#fff0ea 0%,#f0c3b3 22%,#b97f6c 42%,#4a2a20 50%,#8a5747 55%,#e2a995 70%,#fbe0d6 86%,#c78d7a 100%);
  --mtc-video-filter:grayscale(1) contrast(1.2) brightness(1.25);
  --mtc-tint:#eeb9a6;--mtc-glaze:.3;
  --mtc-etch:#aaa6a2;--mtc-etch-lip:rgba(255,236,228,.32);--mtc-etch-shade:rgba(70,30,20,.28);
}
.mtc-surface[data-finish="cd"]{
  --mtc-base:#c9ccd3;--mtc-edge:linear-gradient(180deg,#eef0f3,#80868e);
  --mtc-env:conic-gradient(from 210deg at 50% 50%,#e9ecf1 0deg,#ffd1e8 16deg,#c9f0ff 32deg,#fff6c4 48deg,#dfe3ea 70deg,#e9ecf1 180deg,#ffd1e8 196deg,#c9f0ff 212deg,#fff6c4 228deg,#dfe3ea 250deg,#e9ecf1 360deg);
  --mtc-video-filter:grayscale(.2) contrast(1.12) brightness(1.15);
  --mtc-tint:#e6e9f0;--mtc-glaze:.45;
  --mtc-etch:#8a9199;--mtc-etch-lip:rgba(255,255,255,.3);--mtc-etch-shade:rgba(0,0,0,.25);
}
.mtc-surface[data-finish="holographic"]{
  --mtc-base:#c4cad3;--mtc-edge:linear-gradient(180deg,#eef1f5,#7a828c);
  --mtc-env:linear-gradient(115deg,#f6c6ff 0%,#c3e4ff 22%,#cfffe1 42%,#fff3bd 62%,#ffcfd9 82%,#d9cbff 100%);
  --mtc-video-filter:grayscale(.3) contrast(1.12) brightness(1.15);
  --mtc-tint:#e4e6ff;--mtc-glaze:.5;
  --mtc-etch:#8e95a0;--mtc-etch-lip:rgba(255,255,255,.3);--mtc-etch-shade:rgba(0,0,0,.25);
}

/* textures (surface) ------------------------------------------------------- */
.mtc-surface[data-texture="polished"]{--mtc-tex-filter:blur(0px);--mtc-grain:.05}
.mtc-surface[data-texture="satin"]{--mtc-tex-filter:blur(3px);--mtc-grain:.1}
.mtc-surface[data-texture="brushed"]{--mtc-tex-filter:var(--mtc-brush);--mtc-grain:.34}

/* layers ------------------------------------------------------------------- */
.mtc-clip{
  position:absolute;inset:0;border-radius:inherit;overflow:hidden;isolation:isolate;
  background:var(--mtc-base);
  -webkit-mask-image:-webkit-radial-gradient(white,black); /* Safari: clip video to the radius */
}
.mtc-clip>*{position:absolute;pointer-events:none}
.mtc-canvas{inset:0;width:100%;height:100%;display:none}

/* WebGL draws everything; the video stays in the page as the texture source */
.mtc-face[data-gl="true"] .mtc-canvas{display:block}
.mtc-face[data-gl="true"] .mtc-clip>:not(.mtc-canvas):not(.mtc-reflection){display:none}
.mtc-face[data-gl="true"] .mtc-reflection{opacity:0}
.mtc-face[data-gl="true"] .mtc-rim{opacity:.4}

/* CSS fallback layers, used when WebGL is unavailable */
.mtc-reflection{inset:-26%;transform:translate3d(var(--mtc-ox),var(--mtc-oy),0)}
.mtc-env{position:absolute;inset:0;background:var(--mtc-env)}
.mtc-video{
  position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
  transform:scaleX(-1); /* mirrors flip left and right */
  filter:var(--mtc-tex-filter,blur(0px)) var(--mtc-video-filter);
  opacity:0;transition:opacity .7s ease;
}
.mtc-tint{inset:0;background:var(--mtc-tint);mix-blend-mode:multiply;opacity:0;transition:opacity .7s ease}
.mtc-glaze{
  inset:-22%;background:var(--mtc-env);mix-blend-mode:overlay;opacity:0;transition:opacity .7s ease;
  transform:translate3d(calc(var(--mtc-ox) * .5),calc(var(--mtc-oy) * .5),0);
}
.mtc-surface[data-live="true"] .mtc-video,
.mtc-surface[data-live="true"] .mtc-tint{opacity:1}
.mtc-surface[data-live="true"] .mtc-glaze{opacity:var(--mtc-glaze)}
.mtc-grain{inset:0;background-image:${GRAIN};background-size:320px 320px;mix-blend-mode:overlay;opacity:var(--mtc-grain)}
.mtc-sheen{
  inset:-60%;
  background:linear-gradient(105deg,transparent 40%,rgba(255,255,255,.5) 46.5%,rgba(255,255,255,.1) 49%,transparent 55%);
  mix-blend-mode:screen;
  opacity:calc(var(--mtc-sheen) * (.45 + var(--mtc-hover) * .55));
  transform:translate3d(calc(-16% + var(--mtc-nx) * -26%),calc(var(--mtc-ny) * 18%),0);
}
.mtc-spot-soft{
  inset:0;mix-blend-mode:soft-light;opacity:var(--mtc-hover);
  background:radial-gradient(circle at var(--mtc-px) var(--mtc-py),rgba(255,255,255,.75) 0%,rgba(255,255,255,.2) 24%,transparent 52%);
}
.mtc-spot-hot{
  inset:0;mix-blend-mode:screen;opacity:calc(var(--mtc-hover) * .55);
  background:radial-gradient(circle at var(--mtc-px) var(--mtc-py),rgba(255,255,255,.55) 0%,rgba(255,255,255,.12) 9%,transparent 18%);
}
.mtc-surface[data-spotlight="false"] .mtc-spot-soft,
.mtc-surface[data-spotlight="false"] .mtc-spot-hot{display:none}
.mtc-rim{
  position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;
  background:linear-gradient(calc(135deg + var(--mtc-ry) * 3),rgba(255,255,255,.95),rgba(255,255,255,.15) 30%,rgba(0,0,0,.4) 58%,rgba(255,255,255,.7) 88%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;
  mask-composite:exclude;
}
.mtc-content{position:relative;height:100%}

/* opt-in helper: frosted, laser-etched text that doesn't reflect */
.mtc-engrave{
  color:transparent;
  background-image:${ETCH},linear-gradient(var(--mtc-etch),var(--mtc-etch));
  background-size:140px 140px,auto;
  background-blend-mode:overlay;
  -webkit-background-clip:text;
  background-clip:text;
  filter:drop-shadow(0 1px 0 var(--mtc-etch-lip)) drop-shadow(0 -0.5px 0 var(--mtc-etch-shade));
}

@media (prefers-reduced-motion: reduce){
  .mtc-video,.mtc-tint,.mtc-glaze{transition:none}
}
`;
