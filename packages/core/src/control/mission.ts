import { wrapAngle } from '../math/angles.js';
import type { Vec2 } from '../math/vec2.js';
import type { Pose } from '../geo/frames.js';
import type { Config } from '../config/schema.js';
import type { GnssFix } from '../protocol/messages.js';
import { lineSeg, Path, type Seg } from '../planner/path.js';
import type { MissionPlan, PlanItem } from '../planner/plan.js';
import { routeAround } from '../planner/zones.js';
import { dubins } from '../planner/dubins.js';

/** What the robot software knows each control tick (field frame). */
export interface Sense {
  t: number;
  pose: Pose;
  v: number;
  omega: number;
  fix: GnssFix;
  hAcc: number;
  pressureBar: number;
}

export interface Act {
  v: number;
  omega: number;
  valve: boolean;
  /**
   * Share of time the valve is open while `valve` is on (pulsed valve, decision 67): follows the
   * measured speed over the painting speed, so the line keeps its thickness while the robot speeds
   * up and brakes. Absent: fully open.
   */
  duty?: number;
}

export type MissionSub = 'TRANSIT' | 'ALIGN' | 'PAINT_LINE' | 'PAINT_ARC' | 'PAINT_DOT' | 'NEXT_ITEM';

/** Kanayama tracking law (spec ch. 11.2). Errors in the robot frame. */
export function kanayama(
  pose: Pose,
  ref: { p: Vec2; theta: number; kappa: number },
  vr: number,
  g: { kx: number; ky: number; ktheta: number },
): { v: number; omega: number; ex: number; ey: number; eth: number } {
  const dx = ref.p.x - pose.x;
  const dy = ref.p.y - pose.y;
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const ex = c * dx + s * dy;
  const ey = -s * dx + c * dy;
  const eth = wrapAngle(ref.theta - pose.theta);
  const v = vr * Math.cos(eth) + g.kx * ex;
  const omega = ref.kappa * vr + vr * (g.ky * ey + g.ktheta * Math.sin(eth));
  return { v, omega, ex, ey, eth };
}

/** Turn in place (spec ch. 11.3): ω = sat(ka·eθ, ωmax). */
export function alignStep(eth: number, ka: number, omegaMax: number): number {
  return Math.max(-omegaMax, Math.min(omegaMax, ka * eth));
}

/** A hop to the next line shorter than this flows into painting it without a stop [m] (decision 66). */
const MERGE_HOP_M = 4;

type Phase =
  | { kind: 'turn'; target: number; next: Phase }
  | { kind: 'transit'; path: Path; s: number; then?: Phase }
  /** s0: where this pass starts on the path; sOn: valve on from here; sItem: where the item starts (accounting). */
  | { kind: 'paint'; path: Path; s: number; s0: number; sOn: number; sOff: number; sItem: number; vItem: number; sprayedTo: number }
  | { kind: 'dot'; until: number; opened: boolean }
  /** placeholder resolved on the next step into turn → transit → turn → paint */
  | { kind: 'resume'; target: Vec2; heading: number; next: Phase }
  /** at the home point, waiting (decision 55) */
  | { kind: 'parked' };

/**
 * Runs a mission plan (spec ch. 10–12, MARKING sub-states): for each item TRANSIT (turn to face,
 * drive straight to the lead-in), ALIGN, PAINT along lead-in + item + lead-out with a trapezoidal
 * speed profile and the spray gated per ch. 11.4; dots stop and open the valve for t_dot.
 * Pure robot software: it sees only `Sense`.
 */
export class MissionExecutor {
  index = 0;
  sub: MissionSub = 'NEXT_ITEM';
  crossTrack = 0;
  /**
   * The tracking law's last look at the path (field frame), for the engineer view: the reference
   * point, the errors in the robot frame and the reference speed. Null while turning or stopped.
   */
  track: { ref: { x: number; y: number; theta: number }; ex: number; ey: number; eth: number; vr: number } | null = null;
  paintedLen = 0;
  done = false;
  /** Where to go back to between lines (decision 55); null while working. */
  homeTarget: Vec2 | null = null;
  /** Reached the home point and stopped there. */
  atHome = false;
  private phase: Phase | null = null;
  private doneLen = 0;
  private stillSince: number | null = null;
  private gateBadSince: number | null = null;

  constructor(
    readonly plan: MissionPlan,
    private readonly cfg: () => Config,
    private readonly vPaint: number,
  ) {}

  get item(): PlanItem | undefined {
    return this.plan.items[this.index];
  }

  get progress(): number {
    return this.plan.totalPaintLen > 0 ? Math.min(1, this.paintedLen / this.plan.totalPaintLen) : this.done ? 1 : 0;
  }

  get etaS(): number {
    return Math.max(0, this.plan.estTimeS * (1 - this.progress));
  }

  /** Between two items: nothing under way, the next one not started. */
  get between(): boolean {
    return this.phase === null && !this.done;
  }

  /** Drive to `target` before the next item and stop there; call between items. */
  goHome(target: Vec2): void {
    this.homeTarget = target;
    this.atHome = false;
  }

  /**
   * After a pause: carry on painting from where the spray stopped. The robot drives back to a
   * lead-in before that point, aligns and opens the valve there again (a small overlap), so the line
   * is neither doubled nor gapped. Other phases simply start again.
   */
  restartItem(): void {
    if (this.homeTarget) {
      // back from home: the next item starts with a transit from here; stopped on the way: carry on home
      if (this.atHome) {
        this.homeTarget = null;
        this.atHome = false;
      }
      this.phase = null;
      this.paintedLen = this.doneLen;
      return;
    }
    const ph = this.phase;
    if (ph?.kind === 'turn' && ph.next.kind === 'paint' && ph.next.sprayedTo > ph.next.sItem) {
      this.phase = ph.next;
      return this.restartItem();
    }
    if (ph?.kind !== 'paint' || ph.sprayedTo <= ph.sItem) {
      this.phase = null;
      this.paintedLen = this.doneLen;
      return;
    }
    const c = this.cfg();
    const sOn = Math.max(ph.sItem, ph.sprayedTo - 0.01);
    const s0 = Math.max(0, sOn - c.control.leadInM);
    const target = ph.path.at(s0);
    const paint: Phase = { ...ph, s: s0, s0, sOn, sprayedTo: sOn };
    this.phase = { kind: 'resume', target: target.p, heading: target.theta, next: paint };
  }

  step(x: Sense, dt: number): Act {
    const c = this.cfg();
    const stop: Act = { v: 0, omega: 0, valve: false };
    this.track = null;
    if (this.done) return stop;
    if (!this.phase && this.homeTarget && !this.atHome) {
      const h = this.homeTarget;
      const d = Math.hypot(h.x - x.pose.x, h.y - x.pose.y);
      const park: Phase = { kind: 'parked' };
      this.phase = d < 0.05 ? park : this.legs(x.pose, h, park);
    }
    if (this.phase?.kind === 'parked') {
      this.atHome = true;
      this.sub = 'NEXT_ITEM';
      return stop;
    }
    if (!this.phase) {
      const it = this.item;
      if (!it) {
        this.done = true;
        this.sub = 'NEXT_ITEM';
        return stop;
      }
      this.phase = this.startItem(it, x.pose);
    }
    if (this.phase.kind === 'resume') {
      const r = this.phase;
      const d = Math.hypot(r.target.x - x.pose.x, r.target.y - x.pose.y);
      const align: Phase = { kind: 'turn', target: r.heading, next: r.next };
      // short way back: reverse is not used (spec: forward only), so loop round smoothly and drive
      if (d < 0.01) this.phase = align;
      else this.phase = this.smooth(x.pose, { ...r.target, theta: r.heading }, align) ?? this.legs(x.pose, r.target, align);
    }
    const ph = this.phase;
    const lim = c.limits;

    if (ph.kind === 'turn') {
      this.sub = ph.next.kind === 'paint' ? 'ALIGN' : 'TRANSIT';
      const eth = wrapAngle(ph.target - x.pose.theta);
      const tol = (c.control.alignTolDeg * Math.PI) / 180;
      if (Math.abs(eth) < tol && Math.abs(x.omega) < 0.02) {
        this.phase = ph.next;
        return stop;
      }
      return { v: 0, omega: alignStep(eth, c.control.kAlign, lim.omegaMax), valve: false };
    }

    if (ph.kind === 'dot') {
      this.sub = 'PAINT_DOT';
      if (!ph.opened) {
        ph.opened = true;
        ph.until = x.t + c.valve.openDelayS + c.paint.dotTimeS;
      }
      if (x.t >= ph.until) {
        this.finishItem(0);
        return stop;
      }
      return { v: 0, omega: 0, valve: true };
    }

    if (ph.kind === 'parked' || ph.kind === 'resume') return stop;

    // follow a path (transit or paint)
    const path = ph.path;
    ph.s = path.project(x.pose, Math.max(0, ph.s - 0.3), Math.min(path.length, ph.s + 0.5));
    const ref = path.at(ph.s);
    const left = path.length - ph.s;
    // slow down ahead of tight curves so ω = v·κ stays inside ωmax (corner arcs, r = 0.25 m)
    const vCurve = this.curveLimit(path, ph.s, x.v, lim.omegaMax, lim.aMax);
    const vTop = Math.min(ph.kind === 'paint' ? ph.vItem : lim.vTransitMax, vCurve);
    // the fastest the robot may go here: the line's speed, the curves ahead and a stop at the end,
    // braking with the jerk limit too; then follow that with smooth (jerk-limited) acceleration
    const vEnv = Math.max(0, Math.min(vTop, brakeSpeed(left, lim.aMax, lim.jMax)));
    const vr = this.follow(ph, vEnv, x, dt, lim.aMax, lim.jMax);
    const k = kanayama(x.pose, ref, Math.max(vr, left > 0.004 ? 0.03 : 0), c.control);
    // on the approach of a merged hop (before the lead-in) the robot is still in transit
    const approaching = ph.kind === 'paint' && ph.s < ph.sItem - c.control.leadInM;
    this.crossTrack = ph.kind === 'paint' && !approaching ? k.ey : 0;
    this.track = { ref: { x: ref.p.x, y: ref.p.y, theta: ref.theta }, ex: k.ex, ey: k.ey, eth: k.eth, vr };
    const omega = Math.max(-lim.omegaMax, Math.min(lim.omegaMax, k.omega));

    const arrived = left < 0.004 || (left < 0.03 && k.ex < 0);
    if (arrived) {
      // settle, then move on
      this.stillSince ??= x.t;
      if (Math.abs(x.v) < 0.02 || x.t - this.stillSince > 1) {
        this.stillSince = null;
        if (ph.kind === 'transit') this.phase = ph.then ?? this.afterTransit(this.item!, x.pose);
        else this.finishItem(this.item!.length);
      }
      return stop;
    }
    this.stillSince = null;

    if (ph.kind === 'transit') {
      this.sub = 'TRANSIT';
      return { v: Math.max(0, k.v), omega, valve: false };
    }

    // paint: spray gating (spec ch. 11.4, decision 1)
    this.sub = approaching ? 'TRANSIT' : path.at(ph.s).kappa !== 0 ? 'PAINT_ARC' : 'PAINT_LINE';
    const sOn = ph.sOn - x.v * c.valve.openDelayS;
    const sOff = ph.sOff - x.v * c.valve.closeDelayS;
    // pulsed valve (decision 67): the flow follows the speed, so any speed above a crawl will do
    const sync = this.plan.turnR !== undefined && !this.plan.zones?.length;
    const ok =
      x.fix === 2 &&
      x.hAcc <= 0.03 &&
      Math.abs(k.ey) <= c.control.maxCrossTrackSpray &&
      (sync ? x.v >= 0.02 : x.v >= c.control.minSpraySpeedFraction * Math.min(ph.vItem, vCurve)) &&
      x.pressureBar >= 0.8 * c.pump.setPressureBar;
    // a single noisy tick must not chop the line (each close/open costs ~5 cm): the gate closes
    // once a condition has failed for 0.1 s (decision 28); RTK loss is cut by the safety monitor
    if (ok) this.gateBadSince = null;
    else this.gateBadSince ??= x.t;
    const gateOk = ok || x.t - this.gateBadSince! < 0.1;
    const valve = gateOk && ph.s >= sOn && ph.s < sOff;
    // paint lands until the valve has shut: count the close delay in
    if (valve) ph.sprayedTo = Math.max(ph.sprayedTo, Math.min(ph.sOff, ph.s + x.v * c.valve.closeDelayS));
    this.paintedLen = this.doneLen + Math.max(0, Math.min(ph.sOff, ph.s) - ph.sItem);
    if (!sync) return { v: Math.max(0, k.v), omega, valve };
    return { v: Math.max(0, k.v), omega, valve, duty: Math.max(0, Math.min(1, x.v / ph.vItem)) };
  }

  /**
   * Highest speed that lets the robot follow the curvature from s up to its braking distance:
   * v ≤ 0.8·ωmax/|κ| at every point ahead, reached by braking at aMax (v² = vc² + 2a·d).
   */
  private curveLimit(path: Path, s: number, v: number, omegaMax: number, aMax: number): number {
    const reach = Math.min(path.length, s + (v * v) / (2 * aMax) + 0.1);
    let lim = Infinity;
    for (let q = s; q <= reach; q += 0.02) {
      const k = Math.abs(path.at(q).kappa);
      if (k < 1e-6) continue;
      const vc = (0.8 * omegaMax) / k;
      lim = Math.min(lim, Math.sqrt(vc * vc + 2 * aMax * (q - s)));
    }
    return lim;
  }

  /** The painted part (item segments only) of the item being painted, for metrics. */
  paintPath(): Path | null {
    const it = this.item;
    if (!it || it.kind === 'dot' || it.segs.length === 0 || this.phase?.kind !== 'paint') return null;
    // still on the approach of a merged hop: paint landing now belongs to what came before
    if (this.phase.s < this.phase.sItem - this.cfg().control.leadInM) return null;
    if (this.cachedFor !== it) {
      this.cachedFor = it;
      this.cachedPath = new Path(it.segs);
    }
    return this.cachedPath;
  }
  private cachedFor: PlanItem | null = null;

  /** The speed reference and its rate of change, and the phase they belong to. */
  private vRef = 0;
  private aRef = 0;
  private refFor: Phase | null = null;

  /**
   * Speed reference with a jerk limit (S-curve): the acceleration changes at most jMax per second,
   * and eases off as the speed nears its target (a ≤ √(2·j·Δv)), so the robot neither lurches off
   * nor jolts when it reaches speed. Never above the envelope, which already brakes in time.
   */
  private follow(ph: Phase, vEnv: number, x: Sense, dt: number, aMax: number, jMax: number): number {
    if (this.refFor !== ph) {
      this.refFor = ph;
      this.vRef = Math.max(0, x.v);
      this.aRef = 0;
    }
    const h = Math.max(1e-3, dt);
    const dv = vEnv - this.vRef;
    const aWant = dv >= 0 ? Math.min(aMax, Math.sqrt(2 * jMax * dv)) : -Math.min(1.5 * aMax, Math.sqrt(2 * jMax * -dv));
    const a = Math.max(this.aRef - jMax * h, Math.min(this.aRef + jMax * h, aWant));
    const v = Math.max(0, Math.min(vEnv, this.vRef + a * h));
    this.aRef = (v - this.vRef) / h;
    this.vRef = v;
    return v;
  }
  private cachedPath: Path | null = null;

  private finishItem(len: number): void {
    this.doneLen += len;
    this.paintedLen = this.doneLen;
    this.index++;
    this.phase = null;
    this.sub = 'NEXT_ITEM';
    if (this.index >= this.plan.items.length) this.done = true;
  }

  private startItem(it: PlanItem, pose: Pose): Phase {
    // a corner (decision 67): stopped with the nozzle on this item's start; turn there and paint on
    if (it.kind === 'path' && it.joinPrev) {
      const st = new Path(it.segs).start;
      if (Math.hypot(st.p.x - pose.x, st.p.y - pose.y) < 0.03) {
        return { kind: 'turn', target: st.theta, next: this.paintPhase(it, [], true) };
      }
    }
    const target = it.kind === 'dot' ? it.dot! : it.leadIn;
    const d = Math.hypot(target.x - pose.x, target.y - pose.y);
    if (d < 0.03) return this.afterTransit(it, pose);
    // arrive already facing along the item: the start tangent (a dot: the way we are going)
    const heading = it.kind === 'dot' ? Math.atan2(target.y - pose.y, target.x - pose.x) : new Path(it.segs).start.theta;
    const goal = { ...target, theta: heading };
    // a short hop to the next line flows straight into painting it, without stopping (decision 66)
    if (it.kind !== 'dot' && !this.plan.zones?.length) {
      const hop = dubins(pose, goal, this.cfg().robot.trackWidth / 2);
      const hopLen = hop.reduce((a, sg) => a + sg.len, 0);
      if (hopLen < MERGE_HOP_M) return this.paintPhase(it, hop);
    }
    return this.smooth(pose, goal) ?? this.legs(pose, target);
  }

  /**
   * One smooth forward drive from `pose` to `goal` (position and heading): the shortest path made of
   * turns of radius b/2 and straights (Dubins, decision 66), the way a two-wheel robot moves between
   * lines without stopping to turn on the spot. Null when no-go zones are set (those take straight
   * legs round the zones).
   */
  private smooth(pose: Pose, goal: Pose, then?: Phase): Phase | null {
    if (this.plan.zones?.length) return null;
    const r = this.cfg().robot.trackWidth / 2;
    const segs = dubins(pose, goal, r);
    if (segs.length === 0) return then ?? null;
    return { kind: 'transit', path: new Path(segs), s: 0, ...(then ? { then } : {}) };
  }

  /**
   * Drive to `target` in straight legs, round any no-go zones (decision 57): turn to face each leg,
   * then follow it. `then` follows the last leg (undefined: the item's alignment and paint).
   */
  private legs(pose: Pose, target: Vec2, then?: Phase): Phase {
    const z = this.plan.zones;
    const pts = z?.length ? routeAround({ x: pose.x, y: pose.y }, target, z, this.plan.zoneMargin ?? 0) : [{ x: pose.x, y: pose.y }, target];
    let next: Phase | undefined = then;
    for (let i = pts.length - 2; i >= 0; i--) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const leg: Phase = { kind: 'transit', path: new Path([lineSeg(a, b)]), s: 0, ...(next ? { then: next } : {}) };
      next = { kind: 'turn', target: Math.atan2(b.y - a.y, b.x - a.x), next: leg };
    }
    return next!;
  }

  private afterTransit(it: PlanItem, _pose: Pose): Phase {
    if (it.kind === 'dot') return { kind: 'dot', until: Infinity, opened: false };
    const paint = this.paintPhase(it, []);
    return { kind: 'turn', target: new Path(it.segs).start.theta, next: paint };
  }

  /**
   * Paint one item: [approach] + lead-in + the item + lead-out, one path followed without stopping.
   * At a corner join (decision 67) the lead-in (fromCorner) or the lead-out (it.joinNext) is left
   * out: the robot starts or stops with the nozzle on the corner.
   */
  private paintPhase(it: PlanItem, approach: Seg[], fromCorner = false): Extract<Phase, { kind: 'paint' }> {
    const lead = fromCorner ? 0 : this.cfg().control.leadInM;
    const first = new Path(it.segs);
    const pre = approach.reduce((a, sg) => a + sg.len, 0);
    const path = new Path([
      ...approach,
      ...(fromCorner ? [] : [lineSeg(it.leadIn, first.start.p)]),
      ...it.segs,
      ...(it.joinNext ? [] : [lineSeg(first.end.p, it.leadOut)]),
    ]);
    const vItem = Math.min(this.vPaint, it.vPaint || this.vPaint);
    const on = pre + lead;
    return { kind: 'paint', path, s: 0, s0: 0, sOn: on, sOff: on + it.length, sItem: on, vItem, sprayedTo: on };
  }
}

/**
 * Highest speed from which the robot still stops within `d` metres, braking at up to aMax with the
 * deceleration built up and let off at jMax: d = v²/(2a) + v·a/(2j), solved for v. Near the stop
 * it falls off linearly with d, so the robot comes to rest without a jolt.
 */
export function brakeSpeed(d: number, aMax: number, jMax: number): number {
  if (d <= 0) return 0;
  const k = aMax / (2 * jMax);
  return aMax * (-k + Math.sqrt(k * k + (2 * d) / aMax));
}
