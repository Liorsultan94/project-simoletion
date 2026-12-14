import { z } from 'zod';
import { FAULT_IDS, type Command, type Envelope, type RobotMessage } from './messages.js';
import { ROBOT_STATES } from './version.js';
import { scenarioSchema } from '../scenarios.js';

/**
 * The WebSocket wire format (spec ch. 14, decision 60): one JSON text frame per message. Robot messages
 * are wrapped in the envelope { v: 1, seq, ...message }; commands in { seq, ...command }. Every frame is checked with zod on arrival, both ways; a frame
 * that does not pass is dropped and counted, never handed on. Paint tiles carry Float32Array data,
 * which travels as base64 of its little-endian bytes. Pure TS: runs in the browser, in Node and on the Pi.
 */

const num = z.number().finite();
const xy = z.object({ x: num, y: num });
const zone = z.object({ u0: num, v0: num, u1: num, v1: num });
const templateId = z.enum(['futsal', 'soccer', 'tennis', 'americanFootball', 'rugby', 'custom']);
const faultId = z.enum(FAULT_IDS as unknown as [string, ...string[]]);

/** Every command the app may send (spec ch. 14 and later decisions). */
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), client: z.string().max(64), protocol: z.literal(1) }),
  z.object({ type: z.literal('heartbeat') }),
  z.object({ type: z.literal('ping'), id: num }),
  z.object({ type: z.literal('teleop'), v: num, omega: num }),
  z.object({ type: z.literal('origin.set'), point: z.enum(['A', 'B']), at: xy.optional() }),
  z.object({ type: z.literal('field.load'), template: templateId, params: z.record(num) }),
  z.object({ type: z.literal('field.import'), format: z.enum(['json', 'dxf']), data: z.string().max(2_000_000) }),
  z.object({ type: z.literal('site.scan'), action: z.enum(['start', 'stop']) }),
  z.object({ type: z.literal('mission.plan'), skip: z.array(z.string()).optional(), zones: z.array(zone).optional() }),
  z.object({ type: z.literal('mission.start') }),
  z.object({ type: z.literal('battery.swap') }),
  z.object({ type: z.literal('mission.pause') }),
  z.object({ type: z.literal('mission.resume') }),
  z.object({ type: z.literal('mission.abort') }),
  z.object({ type: z.literal('estop') }),
  z.object({ type: z.literal('reset') }),
  z.object({ type: z.literal('paint.prime'), on: z.boolean() }),
  z.object({ type: z.literal('paint.flush'), seconds: num }),
  z.object({ type: z.literal('paint.spray'), on: z.boolean() }),
  z.object({ type: z.literal('paint.refill'), liters: num.optional() }),
  // the robot checks the patch itself against the full config schema
  z.object({ type: z.literal('config.set'), patch: z.record(z.unknown()) }),
  z.object({ type: z.literal('calib.start'), kind: z.enum(['wheelRadius', 'trackWidth', 'nozzleOffset', 'lineWidth']) }),
  z.object({ type: z.literal('calib.cancel') }),
  z.object({
    type: z.literal('sim.control'), action: z.enum(['play', 'pause', 'step', 'reset']),
    timeScale: num.optional(), seed: z.number().int().optional(),
  }),
  z.object({ type: z.literal('sim.fault'), fault: faultId, on: z.boolean(), params: z.record(num).optional() }),
  z.object({ type: z.literal('sim.obstacle'), action: z.enum(['ahead', 'clear']) }),
  z.object({ type: z.literal('sim.scenario'), scenario: scenarioSchema }),
]);

const envelope = { v: z.literal(1), seq: z.number().int().nonnegative(), t: num };

/**
 * Robot messages: the fields the app relies on are checked strictly; extra fields (added by later
 * decisions, or by a newer robot) pass through untouched.
 */
const telemetrySchema = z
  .object({
    ...envelope,
    type: z.literal('telemetry'),
    state: z.enum(ROBOT_STATES),
    pose: z.object({ x: num, y: num, theta: num, u: num, v: num }).passthrough(),
    vel: z.object({ v: num, omega: num, vL: num, vR: num }).passthrough(),
    gnss: z.object({ fix: z.union([z.literal(0), z.literal(1), z.literal(2)]), hAcc: num, numSV: num, lat: num, lon: num }).passthrough(),
    paint: z.object({ pressureBar: num, valveOpen: z.boolean(), pumpOn: z.boolean(), tankL: num, flowLmin: num }).passthrough(),
    battery: z.object({ volt: num, soc: num, powerW: num }).passthrough(),
  })
  .passthrough();
const eventSchema = z
  .object({ ...envelope, type: z.literal('event'), level: z.enum(['info', 'warn', 'fault']), code: z.string(), message: z.string() })
  .passthrough();
const tilesWire = z.object({
  ...envelope,
  type: z.literal('paint.tiles'),
  cell: num,
  tile: z.number().int().positive(),
  reset: z.boolean().optional(),
  tiles: z.array(z.object({ tx: z.number().int(), ty: z.number().int(), data: z.string() })),
});
const planSchema = z.object({ ...envelope, type: z.literal('plan'), plan: z.object({ items: z.array(z.unknown()) }).passthrough().nullable() });
const scanSchema = z
  .object({ ...envelope, type: z.literal('scan'), active: z.boolean(), boundary: z.array(xy), site: z.object({}).passthrough().nullable() })
  .passthrough();
const pongSchema = z.object({ ...envelope, type: z.literal('pong'), id: num });

const robotSchema = z.discriminatedUnion('type', [telemetrySchema, eventSchema, tilesWire, planSchema, scanSchema, pongSchema]);

export type Stamped<T> = T & Envelope;

// ---- base64 of Float32Array (no Buffer: this runs in browsers and in Node) ----
// both are globals in every browser and in Node ≥ 16; core builds without the DOM types
declare function btoa(s: string): string;
declare function atob(s: string): string;
function toBase64(f: Float32Array): string {
  const bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b: string): Float32Array {
  const s = atob(b);
  if (s.length % 4) throw new Error('bad tile length');
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** Robot → app: one text frame. */
export function encodeRobotMessage(m: Stamped<RobotMessage>): string {
  if (m.type !== 'paint.tiles') return JSON.stringify(m);
  return JSON.stringify({ ...m, tiles: m.tiles.map((t) => ({ tx: t.tx, ty: t.ty, data: toBase64(t.data) })) });
}

/** App side: a checked message, or null for a frame that is not valid JSON or does not pass the schema. */
export function decodeRobotMessage(frame: string): Stamped<RobotMessage> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(frame);
  } catch {
    return null;
  }
  const r = robotSchema.safeParse(raw);
  if (!r.success) return null;
  const m = r.data;
  if (m.type === 'paint.tiles') {
    try {
      return { ...m, tiles: m.tiles.map((t) => ({ tx: t.tx, ty: t.ty, data: fromBase64(t.data) })) } as Stamped<RobotMessage>;
    } catch {
      return null;
    }
  }
  return m as unknown as Stamped<RobotMessage>;
}

/**
 * App → robot: one text frame. Commands carry `seq` but not the envelope's `v`, which would collide
 * with teleop's speed `v`; the protocol version travels in `hello` (decision 60).
 */
export function encodeCommand(c: Command, seq: number): string {
  return JSON.stringify({ seq, ...c });
}

/** Robot side: a checked command, or null. */
export function decodeCommand(frame: string): Command | null {
  let raw: unknown;
  try {
    raw = JSON.parse(frame);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !Number.isInteger((raw as { seq?: unknown }).seq)) return null;
  const { seq: _seq, ...rest } = raw as Record<string, unknown>;
  const r = commandSchema.safeParse(rest);
  return r.success ? (r.data as Command) : null;
}
