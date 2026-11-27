import * as React from "react";

/* -------------------------------------------------------------------------- */
/*  Payment terminal, seen from above as it lies on the counter.              */
/*  White plastic body, black glass, a receipt slot on top, a side key and a  */
/*  chip slot below the screen. No brand marks.                               */
/* -------------------------------------------------------------------------- */

export type PayPhase =
  | "idle"
  | "arriving"
  | "approach"
  | "reading"
  | "approved"
  | "returning"
  | "leaving";

type Screen = "tap" | "processing" | "approved";

const SCREEN: Record<PayPhase, Screen> = {
  idle: "tap",
  arriving: "tap",
  approach: "tap",
  reading: "processing",
  approved: "approved",
  returning: "approved",
  leaving: "approved",
};

interface PayTerminalProps {
  phase: PayPhase;
  amount: string;
  firstName: string;
  /** Where the card taps: high on the screen, so the amount and status stay visible below it. */
  readerRef: React.Ref<HTMLDivElement>;
}

export const PayTerminal = React.forwardRef<HTMLDivElement, PayTerminalProps>(function PayTerminal(
  { phase, amount, firstName, readerRef },
  ref,
) {
  const visible = phase !== "idle" && phase !== "leaving";
  const screen = SCREEN[phase];
  const status =
    screen === "approved" ? `Approved, ${amount}` : screen === "processing" ? "Processing" : `${amount}, tap, insert or swipe`;

  return (
    <div
      ref={ref}
      className="terminal"
      data-visible={visible ? "true" : "false"}
      data-screen={screen}
      role="img"
      aria-label={`Payment terminal: ${status}`}
      aria-hidden={visible ? undefined : true}
    >
      <div ref={readerRef} className="terminal-target" />
      <div className="terminal-body">
        <div className="terminal-printer" />
        <div className="terminal-key" />
        <div className="terminal-bezel">
          <div className="terminal-screen">
            <span className="screen-close" />

            <div className="screen-pane screen-pane--tap">
              <div className="screen-reader">
                <svg viewBox="0 0 120 70" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                  <ellipse cx="60" cy="35" rx="56" ry="31" />
                  <path className="wave wave--1" d="M38 25c4 6 4 14 0 20" />
                  <path className="wave wave--2" d="M46 20c6 9 6 21 0 30" />
                  <path className="wave wave--3" d="M54 15c8 12 8 28 0 40" />
                  <rect x="72" y="23" width="24" height="16" rx="2.5" transform="rotate(-16 84 31)" />
                  <path d="M76 30.5h12" transform="rotate(-16 84 31)" />
                </svg>
              </div>
              <p className="screen-amount">{amount}</p>
              <p className="screen-note">Tap, insert or swipe</p>
            </div>

            <div className="screen-pane screen-pane--processing">
              <p className="screen-amount">{amount}</p>
              <p className="screen-note">
                <span className="screen-spinner" aria-hidden="true" />
                Processing
              </p>
            </div>

            <div className="screen-pane screen-pane--approved">
              <svg className="screen-check" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <circle cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="3" />
                <path d="M20 33l8 8 16-17" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <p className="screen-amount">Approved</p>
              <p className="screen-note">Thank you{firstName ? `, ${firstName}` : ""}</p>
            </div>
          </div>
          <div className="terminal-glare" />
        </div>
        <div className="terminal-slot" />
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/*  Reader sounds, synthesised: the beep when it reads the card, and the      */
/*  two-note chime when the payment is approved.                              */
/* -------------------------------------------------------------------------- */

let audio: AudioContext | null = null;

export function terminalSound(kind: "read" | "approved") {
  if (typeof window === "undefined") return;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  if (!audio) audio = new Ctor();
  const ctx = audio;
  if (ctx.state === "suspended") void ctx.resume();
  const t = ctx.currentTime + 0.01;

  const tone = (freq: number, start: number, length: number, type: OscillatorType, volume: number, cutoff = 12000) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.006);
    gain.gain.setValueAtTime(volume, start + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + length + 0.02);
  };

  if (kind === "read") {
    // A small speaker's beep: a buzzy square wave, rounded off by the plastic.
    tone(2350, t, 0.15, "square", 0.045, 3400);
  } else {
    // Rising two-note chime with a faint shimmer on the second note.
    tone(1318.5, t, 0.18, "sine", 0.16);
    tone(1760, t + 0.14, 0.5, "sine", 0.15);
    tone(3520, t + 0.14, 0.3, "sine", 0.025);
  }
}
