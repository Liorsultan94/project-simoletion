import type { EventMsg } from '@fm/core';

/**
 * Alerts for the operator in the field (decision 42): the phone may be in a pocket or the app in the
 * background while the robot works. Faults, an empty tank and "job done" vibrate, beep and, while the
 * page is hidden, raise a system notification if the user allowed it.
 */
export type AlertKind = 'fault' | 'attention' | 'done';
export interface AlertSettings {
  sound: boolean;
  vibrate: boolean;
  notify: boolean;
}
export const ALERTS_KEY = 'fm.alerts';
const DEFAULTS: AlertSettings = { sound: true, vibrate: true, notify: false };

/** Which events reach the operator, and how loudly. Info and minor warnings stay on screen only. */
export function alertKind(ev: Pick<EventMsg, 'level' | 'code'>): AlertKind | null {
  if (ev.code === 'mission.done' || ev.code === 'scan.done') return 'done';
  if (ev.code === 'fault.tank_empty' || ev.code === 'warn.battery_low') return 'attention';
  if (ev.level === 'fault') return 'fault';
  return null;
}

/** Vibration patterns [ms]: long-long-long for a fault, two short for attention, one short when done. */
export const VIBRATE: Record<AlertKind, number[]> = { fault: [400, 150, 400, 150, 400], attention: [180, 120, 180], done: [120] };
/** Beeps: [frequency Hz, duration s] in turn. */
const TONES: Record<AlertKind, [number, number][]> = {
  fault: [[880, 0.18], [660, 0.18], [880, 0.18], [660, 0.18]],
  attention: [[740, 0.14], [740, 0.14]],
  done: [[660, 0.12], [880, 0.2]],
};

export function alertSettings(): AlertSettings {
  try {
    const raw = localStorage.getItem(ALERTS_KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<AlertSettings>) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveAlertSettings(s: AlertSettings): void {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

let audio: AudioContext | null = null;
function beep(kind: AlertKind): void {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  audio ??= new Ctx();
  if (audio.state === 'suspended') void audio.resume();
  let at = audio.currentTime + 0.02;
  for (const [f, d] of TONES[kind]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = f;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + d);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + d + 0.02);
    at += d + 0.06;
  }
}

/** Browsers start audio only after a tap: open the audio context on the first one. */
export function unlockAudioOnTap(): void {
  const once = () => {
    try {
      const Ctx = window.AudioContext;
      if (Ctx && !audio) audio = new Ctx();
      void audio?.resume();
    } catch {
      /* no audio */
    }
  };
  window.addEventListener('pointerdown', once, { once: true, capture: true });
}

/** Last alert, for tests and the settings preview. */
export const lastAlert: { kind: AlertKind | null; at: number } = { kind: null, at: 0 };

/**
 * A light tick under the finger when a control lands on a stop (the sheet snapping). Follows the
 * vibration setting, and never cuts short an alert pattern that is still running.
 */
export function tick(s: AlertSettings = alertSettings()): boolean {
  if (!s.vibrate || typeof navigator.vibrate !== 'function') return false;
  if (Date.now() - lastAlert.at < 3000) return false;
  try {
    return navigator.vibrate(8);
  } catch {
    return false;
  }
}

export function alert(kind: AlertKind, text: string, s: AlertSettings = alertSettings()): void {
  lastAlert.kind = kind;
  lastAlert.at = Date.now();
  try {
    if (s.vibrate && typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE[kind]);
    if (s.sound) beep(kind);
    if (s.notify && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(text, { tag: `fm-${kind}`, silent: true });
    }
  } catch {
    /* an alert must never break the app */
  }
}
