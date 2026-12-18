import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { VignetteShader } from 'three/addons/shaders/VignetteShader.js';
import { fieldToWorld, type FieldDef, type FieldFrame, type Pose, type Vec2 } from '@fm/core';
import type { Layers } from '../canvas/scene2d';
import { stateColor, type RobotLook } from '../canvas/robot2d';
import { bakeField } from './bake';
import { buildLines, type Lines3D } from './lines3d';
import { Paint3D } from './paint3d';
import { PoseSmoother } from './poseSmooth';
import { Mist3D, siteMesh, Tracks3D, wetMeshes } from './live3d';
import { buildStadium3D, type Stadium3D } from './stadium3d';
import type { TrackPoint } from '../store';

/** Least time between two uploads of the sprayed-paint texture [ms]. */
const PAINT_UPLOAD_MS = 600;
import { paintLayer } from '../canvas/paintLayer';
import { runOff } from '../canvas/scene2d';
import { buildFurniture, disposeGroup, flutterFlag } from './furniture3d';
import { Clouds } from './clouds';
import { buildGround, buildSurroundings, createSky, grassUniforms, setFloodlights, type Ground, type Surroundings } from './environment';
import { SkyDeco } from './skyDeco';
import { daylightAt, DEFAULT_HOUR, WIND, type Daylight } from './daylight';
import type { Sky } from 'three/addons/objects/Sky.js';
import { XRAY_PARTS, type XrayPart, buildRobot, lightMode, type Robot3D } from './robot3d';

/** Where the automatic 3D quality level is remembered on this device. */
export const QUALITY_KEY = 'fm.3d.quality';
/** A frame slower than this (on average) steps the quality down [ms]. */
const SLOW_FRAME_MS = 70;
/** Frames faster than this (on average, for a long run) step it back up [ms]. */
const FAST_FRAME_MS = 22;
/** Least time between frames at each quality level [ms]. */
const MIN_FRAME_MS = [100, 50, 25, 0];
/** At the low quality levels the sun's shadow is redrawn this often [ms]. */
const SHADOW_REFRESH_MS = 1500;
const safeGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

/** True when WebGL runs on the CPU (SwiftShader, llvmpipe and the like): far too slow for the full look. */
export function softwareGL(r: THREE.WebGLRenderer): boolean {
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name);
  } catch {
    return false;
  }
}

export type CamPreset = 'broadcast' | 'top' | 'end' | 'robot' | 'xray';
/** Presets that ride along with the robot. */
const follows = (p: CamPreset | null) => p === 'robot' || p === 'xray';
/** A part's callout anchor on the screen (CSS px in the host), for the X-ray labels. */
export interface XrayPoint { id: XrayPart; x: number; y: number; hidden: boolean }

const BASE_FOV = 40;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface Flight {
  p0: THREE.Vector3;
  t0: THREE.Vector3;
  p1: THREE.Vector3;
  t1: THREE.Vector3;
  start: number;
  dur: number;
}

/**
 * Imperative three.js scene for the 3D map. World = ENU metres with z up; the field and its
 * dressing live in a group placed by the field frame, the robot lives in world coordinates.
 */
export class StadiumEngine {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 6000);
  private controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private fill: THREE.DirectionalLight;
  private fieldGroup = new THREE.Group();
  private ground: Ground | null = null;
  private furniture: THREE.Group | null = null;
  private flags: THREE.Object3D[] = [];
  private jobKey = '';
  /** Small motion when nothing else moves: breeze, flags, the robot's lights (decisions 75, 76). */
  private ambientAt = 0;
  private ambientOn = true;
  private lines: Lines3D | null = null;
  private paint: Paint3D | null = null;
  private paintAt = 0;
  private paintTimer = 0;
  /** Live map: dashed guides and the sprayed paint instead of finished white lines. */
  live = false;
  /** Live map in the simulator: the real grass area (world polygon) on bare soil. */
  site: Vec2[] | null = null;
  /** Simulator only: wet patches of the grass (decision 69). */
  wet: ReadonlyArray<{ x: number; y: number; r: number }> | null = null;
  private wetGroup: THREE.Group | null = null;
  private siteMesh: THREE.Mesh | null = null;
  private stadium: Stadium3D | null = null;
  private tracks: Tracks3D | null = null;
  private mist = new Mist3D();
  private sky: Sky | null = null;
  /** Time of day (decision 74): the sun's direction and the light that goes with it. */
  private day: Daylight = daylightAt(DEFAULT_HOUR);
  private hour = DEFAULT_HOUR;
  private hemi!: THREE.HemisphereLight;
  private envSky: Sky | null = null;
  private envScene = new THREE.Scene();
  private clouds = new Clouds();
  private skyDeco = new SkyDeco();
  private composer: EffectComposer | null = null;
  private gtao: GTAOPass | null = null;
  private surroundings: Surroundings | null = null;
  private robot: Robot3D | null = null;
  private ghost: Robot3D | null = null;
  private robotGeoKey = '';
  private field: FieldDef | null = null;
  private frame: FieldFrame = { A: { x: 0, y: 0 }, alpha: 0 };
  private fieldKey = '';
  /** The pose drawn this frame (smoothed between telemetry frames). */
  private pose: Pose = { x: 0, y: 0, theta: 0 };
  /** Pose and time of the last drawn frame, to roll the wheels by what moved since. */
  private animFrom: { p: Pose; t: number; truth: Pose | null } | null = null;
  private settleUntil = 0;
  private smooth = new PoseSmoother();
  private smoothTruth = new PoseSmoother();
  private hasTruth = false;
  /** The first real pose has arrived (until then the camera aims at the default pose). */
  private posed = false;
  private followPrev: THREE.Vector3 | null = null;
  private flight: Flight | null = null;
  private preset: CamPreset = 'broadcast';
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private mobile: boolean;
  private venueCenter = new THREE.Vector3();
  private venueHalf = 60;
  private shadowKey = '';
  /** Fraction of the viewport height covered by UI at the bottom (the mission card). */
  bottomInset = 0;
  /** Pixels of the canvas's right edge under a floating panel (wide screens). */
  sideInset = 0;
  /** Aspect of the part of the canvas that is not covered (presets frame for this). */
  private visAspect = 1;
  onPresetChange: ((p: CamPreset | null) => void) | null = null;
  /** X-ray robot (decision 53): see-through shell; callout anchors are reported after each frame. */
  private xray = false;
  onXray: ((pts: XrayPoint[] | null, view?: { w: number; h: number; right: number; bottom: number }) => void) | null = null;
  /** Called once when WebGL is lost or a frame throws; the view should fall back to 2D. */
  onFail: ((why: string) => void) | null = null;
  private failed = false;
  /** Shaders for the current scene are compiled (see precompile); until then nothing is drawn. */
  private warm = false;
  private compileSeq = 0;
  private frames = 0;
  /** Called once, after the first frames have been drawn. */
  onReady: (() => void) | null = null;
  /** The first warm-up frame drew: the GPU took the scene, so a reload is no longer a crash. */
  onStarted: (() => void) | null = null;
  private disposed = false;
  /**
   * Graphics quality, chosen automatically from how long frames take (decision 36):
   * 3 full (ambient occlusion, soft 4K shadows, sharp), 2 no post-processing, 1 low resolution
   * and small shadows, 0 lowest (no shadows). Remembered per device.
   */
  private quality = 3;
  private maxQuality = 3;
  private renderEma = 0;
  private rendersAtLevel = 0;
  private nextRenderAt = 0;
  private shadowAt = 0;
  private lastTick = 0;
  private lastRendered = false;
  /** Called when the automatic quality level changes. */
  onQuality: ((level: number) => void) | null = null;

  constructor(private host: HTMLElement) {
    this.mobile = Math.min(window.innerWidth, window.innerHeight) < 600;
    // phones (often inside an in-app browser) get far less GPU memory: no MSAA, lower resolution
    const r = new THREE.WebGLRenderer({ antialias: !this.mobile, powerPreference: this.mobile ? 'default' : 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.mobile ? 1.25 : 2));
    r.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.fail('context-lost');
    });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.86;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.className = 'map-canvas';
    r.domElement.setAttribute('data-testid', 'map-3d-canvas');
    host.appendChild(r.domElement);
    this.renderer = r;
    r.debug.checkShaderErrors = false;

    this.camera.up.set(0, 0, 1);
    const sky = createSky();
    this.scene.add(sky);
    this.sky = sky;
    this.scene.add(this.clouds.group, this.skyDeco.group);
    // image-based lighting from the same sky
    this.pmrem = new THREE.PMREMGenerator(r);
    this.envSky = createSky();
    this.envScene.add(this.envSky);
    this.scene.fog = new THREE.FogExp2(0xc4d4e2, 0.0011);

    const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x40562c, 0.45);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    this.hemi = hemi;
    this.sun = new THREE.DirectionalLight(0xfff0d8, 3.1);
    this.sun.castShadow = true;
    const sm = this.mobile ? 1024 : 4096;
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    // the far masts' floodlights at night (no shadows); always present so the light count never changes
    this.fill = new THREE.DirectionalLight(0xe8eeff, 0);
    this.scene.add(this.fill);
    this.scene.add(this.fieldGroup, this.mist.group);
    this.applyDaylight();

    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.minDistance = 0.7;
    this.controls.maxDistance = 900;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener('change', () => (this.dirty = true));
    this.controls.addEventListener('start', () => {
      this.flight = null;
      if (!follows(this.preset)) this.onPresetChange?.(null);
    });

    if (!this.mobile) this.setupPost();
    this.maxQuality = this.mobile ? 2 : 3;
    const saved = Number(safeGet(QUALITY_KEY));
    // a remembered level, else a guess: software rendering (no GPU) starts at the lowest level, so
    // the view never has to step down through levels (a switch can recompile every shader)
    this.quality = safeGet(QUALITY_KEY) !== null && Number.isFinite(saved) ? Math.max(0, Math.min(this.maxQuality, saved)) : softwareGL(r) ? 0 : this.maxQuality;
    this.applyQuality();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const loop = () => {
      if (this.failed) return;
      this.raf = requestAnimationFrame(loop);
      try {
        this.tick();
        if (this.lastRendered && ++this.frames === 3) this.onReady?.();
      } catch (err) {
        this.fail(err instanceof Error ? err.message : String(err));
      }
    };
    loop();
  }

  /**
   * Desktop post-processing: ground-truth ambient occlusion (contact darkening under the robot,
   * in the goal frames and the stand), ACES output and a soft lens vignette. Phones render directly.
   */
  private setupPost(): void {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(r, rt);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 2.0, scale: 1.0, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    gtao.blendIntensity = 0.85;
    // skip the sky and see-through things (nets, paint, decals) when computing occlusion
    const sky = this.sky;
    const cache = new Map<THREE.Object3D, boolean>();
    gtao.overrideVisibility = () => {
      this.scene.traverse((o) => {
        cache.set(o, o.visible);
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (o === sky || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (m && !Array.isArray(m) && (m.transparent || m.alphaTest > 0))) o.visible = false;
      });
    };
    gtao.restoreVisibility = () => {
      this.scene.traverse((o) => {
        const v = cache.get(o);
        if (v !== undefined) o.visible = v;
      });
      cache.clear();
    };
    composer.addPass(gtao);
    composer.addPass(new OutputPass());
    const vig = new ShaderPass(VignetteShader);
    vig.uniforms['offset']!.value = 1.05;
    vig.uniforms['darkness']!.value = 0.75;
    composer.addPass(vig);
    this.composer = composer;
    this.gtao = gtao;
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.applyViewOffset();
    this.dirty = true;
  }

  /** Shifts the image up so the subject is centred in the area not covered by the mission card. */
  private applyViewOffset(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    const shift = Math.round(h * this.bottomInset * 0.5);
    // a panel over the right edge: centre the subject in the open part to its left
    const side = Math.max(0, Math.min(Math.round(w * 0.5), Math.round(this.sideInset)));
    this.visAspect = (w - side) / h;
    // the full frustum is taller than the visible window: widen it so the window keeps BASE_FOV
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) * (h + shift) / h));
    this.camera.aspect = (w + side) / (h + shift);
    if (shift > 0 || side > 0) this.camera.setViewOffset(w + side, h + shift, side, shift, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  setBottomInset(f: number): void {
    this.bottomInset = f;
    this.applyViewOffset();
    this.dirty = true;
  }

  setSideInset(px: number): void {
    if (Math.abs(px - this.sideInset) < 1) return;
    this.sideInset = px;
    this.applyViewOffset();
    this.dirty = true;
  }

  private toWorld(u: number, v: number, z = 0): THREE.Vector3 {
    const p = fieldToWorld(this.frame, { x: u, y: v });
    return new THREE.Vector3(p.x, p.y, z);
  }

  /** Rebuilds the ground texture, furniture and venue when the field (or what is shown of it) changes. */
  setField(field: FieldDef | null, frame: FieldFrame, layers: Layers, look: RobotLook): void {
    const key = `${field ? JSON.stringify([field.template, field.params, field.primitives.length]) : 'none'}|${frame.A.x},${frame.A.y},${frame.alpha}|${layers.grass}${layers.preview}${layers.plan}${layers.furniture}${layers.paint}${this.live}|${this.site ? this.site.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(';') : ''}|${this.wet ? this.wet.map((w) => `${w.x.toFixed(1)},${w.y.toFixed(1)}`).join(';') : ''}`;
    if (key === this.fieldKey) return;
    const fieldChanged = field !== this.field || frame !== this.frame;
    // a different field is a new job: the robot starts it clean (decision 76)
    const job = field ? JSON.stringify([field.template, field.params]) : '';
    if (job !== this.jobKey) {
      this.jobKey = job;
      this.robot?.resetGrime();
    }
    this.fieldKey = key;
    this.field = field;
    this.frame = frame;
    this.fieldGroup.position.set(frame.A.x, frame.A.y, 0);
    this.fieldGroup.rotation.set(0, 0, frame.alpha);

    if (this.ground) {
      this.fieldGroup.remove(this.ground.group);
      this.ground.dispose();
    }
    if (this.furniture) {
      this.fieldGroup.remove(this.furniture);
      disposeGroup(this.furniture);
      this.furniture = null;
      this.flags = [];
    }
    if (this.lines) {
      this.fieldGroup.remove(this.lines.group);
      this.lines.dispose();
      this.lines = null;
    }
    if (this.paint) {
      this.fieldGroup.remove(this.paint.mesh);
      this.paint.dispose();
      this.paint = null;
    }
    if (this.surroundings) {
      this.fieldGroup.remove(this.surroundings.group);
      this.surroundings.dispose();
      this.surroundings = null;
    }
    if (this.stadium) {
      this.scene.remove(this.stadium.group);
      this.stadium.dispose();
      this.stadium = null;
    }
    if (this.wetGroup) {
      this.scene.remove(this.wetGroup);
      (this.wetGroup.userData.dispose as () => void)();
      this.wetGroup = null;
    }
    if (this.siteMesh) {
      this.scene.remove(this.siteMesh);
      this.siteMesh.geometry.dispose();
      this.siteMesh = null;
    }
    if (this.tracks) {
      this.scene.remove(this.tracks.mesh);
      this.tracks.dispose();
      this.tracks = null;
    }
    const maxTex = this.renderer.capabilities.maxTextureSize;
    // texture budget by quality level: the field bake is the biggest one-off cost of opening the view
    const texPx = Math.min(maxTex, this.quality >= 3 ? (this.mobile ? 2048 : 4096) : this.quality === 2 ? 2048 : 1024);
    const bakePx = texPx;
    const baked = field ? bakeField(field, layers, bakePx, look) : null;
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    let stripes;
    if (field && layers.grass) {
      const m = runOff(field);
      const ax = field.mow.axis === 'u' ? 0 : 1;
      // the mower drives along the bands
      const local = ax === 0 ? [0, 1] : [1, 0];
      const ca = Math.cos(frame.alpha), sa = Math.sin(frame.alpha);
      stripes = {
        axis: ax as 0 | 1,
        width: field.mow.width,
        offset: field.mow.offset,
        rect: [-m, -m, field.length + m, field.width + m] as [number, number, number, number],
        driveW: [ca * local[0]! - sa * local[1]!, sa * local[0]! + ca * local[1]!] as [number, number],
      };
    }
    const onSoil = this.live && !!this.site && this.site.length >= 3;
    this.ground = buildGround(baked, look, aniso, stripes, onSoil);
    this.fieldGroup.add(this.ground.group);
    if (onSoil && this.ground.turf) {
      this.siteMesh = siteMesh(this.site!, this.ground.turf);
      this.scene.add(this.siteMesh);
      this.stadium = buildStadium3D(this.site!, Math.min(texPx, 2048), aniso);
      if (this.stadium) this.scene.add(this.stadium.group);
    }
    if (this.live && field) {
      // wheel tracks: anywhere on the field, the grass area and a margin round them
      const pts = [...this.site ?? [], ...[[0, 0], [field.length, 0], [field.length, field.width], [0, field.width]].map(([u, v]) => fieldToWorld(frame, { x: u!, y: v! }))];
      const m = 4;
      const rect: [number, number, number, number] = [
        Math.min(...pts.map((p) => p.x)) - m, Math.min(...pts.map((p) => p.y)) - m,
        Math.max(...pts.map((p) => p.x)) + m, Math.max(...pts.map((p) => p.y)) + m,
      ];
      this.tracks = new Tracks3D(rect, Math.min(maxTex, 1024));
      this.scene.add(this.tracks.mesh);
      if (this.wet?.length) {
        this.wetGroup = wetMeshes(this.wet);
        this.scene.add(this.wetGroup);
      }
    }
    if (field && this.live) {
      if (layers.preview || layers.plan) {
        this.lines = buildLines(field, { paint: false, plan: true }, aniso);
        this.fieldGroup.add(this.lines.group);
      }
      if (layers.paint) {
        this.paint = new Paint3D(field, Math.max(texPx, 2048)); // the paint keeps its 2–3 cm detail
        this.paint.update(paintLayer);
        this.fieldGroup.add(this.paint.mesh);
      }
    } else if (field && (layers.preview || layers.plan)) {
      this.lines = buildLines(field, { paint: layers.preview, plan: layers.plan }, aniso);
      this.fieldGroup.add(this.lines.group);
    }
    if (field && layers.furniture) {
      this.furniture = buildFurniture(field.furniture);
      this.fieldGroup.add(this.furniture);
      // flags fly downwind (the wind is in the world frame, the furniture in the field frame)
      this.flags = [];
      const down = Math.atan2(WIND.y, WIND.x) - frame.alpha;
      this.furniture.traverse((o) => {
        if (o.userData.flag) {
          o.rotation.z = down;
          this.flags.push(o);
        }
      });
    }
    if (field && layers.grass) {
      this.surroundings = buildSurroundings(field, onSoil);
      this.fieldGroup.add(this.surroundings.group);
    }

    // shadow camera hugging the venue
    const L = field?.length ?? 20;
    const W = field?.width ?? 20;
    const c = this.toWorld(L / 2, W / 2);
    const half = Math.max(L, W) / 2 + (L > 60 ? 45 : 22);
    this.venueCenter.copy(c);
    this.venueHalf = half;
    this.shadowKey = '';
    this.dirty = true;
    if (fieldChanged) this.setPreset(this.preset, true);
    this.precompile();
  }

  /**
   * Compile the scene's shaders off the main thread where the browser can (parallel shader
   * compile), before the first frame draws them. A single blocking compile can freeze the page
   * for seconds on a weak or GPU-less device, and the robot stops when the app's heartbeat
   * stops (spec ch. 12, watchdog).
   */
  private precompile(): void {
    const seq = ++this.compileSeq;
    this.warm = false;
    void this.warmUp(seq);
  }

  private async warmUp(seq: number): Promise<void> {
    const live = () => seq === this.compileSeq && !this.failed;
    const pause = () => new Promise<void>((res) => setTimeout(res, 0));
    try {
      const r = this.renderer;
      // issue every compile at once: the GPU process works on them in the background
      r.compile(this.scene, this.camera);
      // then wait for them one at a time (reading a program's uniforms waits for its link), with a
      // break after each slow one so timers, input and the heartbeat still run
      const progs = (r.info.programs ?? []) as unknown as { getUniforms(): unknown }[];
      for (const p of progs) {
        if (!live()) return;
        const t = performance.now();
        p.getUniforms();
        if (performance.now() - t > 8) await pause();
      }
      // big textures (the field bake, the stadium) upload one per break as well
      const seen = new Set<THREE.Texture>();
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
          const map = (mat as THREE.MeshStandardMaterial).map;
          if (map) seen.add(map);
        }
      });
      for (const tex of seen) {
        if (!live()) return;
        const t = performance.now();
        r.initTexture(tex);
        if (performance.now() - t > 8) await pause();
      }
      // last, draw the scene a few objects at a time: drivers (and software GL) finish a shader
      // only when it first draws, so each short frame takes on just one new material
      await this.revealInSteps(live, pause);
    } catch {
      /* a failed warm-up only means the first frame does the work */
    }
    if (!live()) return;
    this.warm = true;
    this.dirty = true;
  }

  /** Puts back what a warm-up that has not finished yet hid (a newer warm-up must see the real visibility). */
  private revealRestore: (() => void) | null = null;

  private async revealInSteps(live: () => boolean, pause: () => Promise<void>): Promise<void> {
    this.revealRestore?.();
    const r = this.renderer;
    const items: { o: THREE.Object3D; was: boolean; key: string }[] = [];
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      const key = (Array.isArray(m) ? m : [m]).map((x) => x.uuid).join('+');
      items.push({ o, was: o.visible, key });
    });
    if (items.length === 0) return;
    const restore = () => {
      for (const it of items) it.o.visible = it.was;
      if (this.revealRestore === restore) this.revealRestore = null;
    };
    this.revealRestore = restore;
    for (const it of items) it.o.visible = false;
    const seen = new Set<string>();
    const deadline = performance.now() + 20_000;
    const px = new Uint8Array(4);
    try {
      for (const it of items) {
        if (!live()) return;
        it.o.visible = it.was;
        if (!it.was || seen.has(it.key)) continue;
        seen.add(it.key);
        const t = performance.now();
        r.shadowMap.needsUpdate = true;
        r.render(this.scene, this.camera);
        // read one pixel back: this waits for the step's GPU work, so it is not all paid at once later
        const gl = r.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        this.onStarted?.();
        if (performance.now() > deadline) break;
        if (performance.now() - t > 8) await pause();
      }
    } finally {
      if (this.revealRestore === restore) restore();
    }
  }

  /** New sprayed paint arrived (or a tile dried a little more). */
  updatePaint(): void {
    // a texture upload is heavy on weak GPUs: at most a few per second, the last one always lands
    const now = performance.now();
    const wait = this.paintAt + PAINT_UPLOAD_MS - now;
    if (wait > 0) {
      if (!this.paintTimer) this.paintTimer = window.setTimeout(() => { this.paintTimer = 0; this.updatePaint(); }, wait);
      return;
    }
    this.paintAt = now;
    if (this.paint?.update(paintLayer)) this.dirty = true;
  }

  /**
   * Live extras: wheel tracks pressed into the turf (fading with age) and the paint mist while the
   * valve is open (decision 34).
   */
  setLive(tracks: ReadonlyArray<TrackPoint>, now: number, halfTrack: number, fadeS: number, spraying: boolean): void {
    if (this.tracks?.update(tracks, now, halfTrack, fadeS)) this.dirty = true;
    if (this.mist.on !== spraying) {
      this.mist.on = spraying;
      this.mist.update(this.pose, performance.now() / 1000);
      this.dirty = true;
    }
  }

  private obstacleGroup: THREE.Group | null = null;
  private obstacleKey = '';

  /** Simulated obstacles as training cones (world, decision 56). */
  setObstacles(list: ReadonlyArray<{ x: number; y: number; r: number }>): void {
    const key = list.map((o) => `${o.x.toFixed(3)},${o.y.toFixed(3)},${o.r}`).join(';');
    if (key === this.obstacleKey) return;
    this.obstacleKey = key;
    if (this.obstacleGroup) {
      this.scene.remove(this.obstacleGroup);
      disposeGroup(this.obstacleGroup);
      this.obstacleGroup = null;
    }
    this.dirty = true;
    if (list.length === 0) return;
    const g = new THREE.Group();
    const orange = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    for (const o of list) {
      const h = o.r * 2.8;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(o.r * 0.9, h, 28, 1, true), orange);
      cone.rotation.x = Math.PI / 2;
      cone.position.set(o.x, o.y, h / 2 + 0.02);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(o.r * 0.5, o.r * 0.62, h * 0.16, 28, 1, true), white);
      band.rotation.x = Math.PI / 2;
      band.position.set(o.x, o.y, h * 0.52);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(o.r * 2.2, o.r * 2.2, 0.03), orange);
      foot.position.set(o.x, o.y, 0.015);
      for (const m of [cone, band, foot]) {
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
      }
    }
    this.obstacleGroup = g;
    this.scene.add(g);
  }

  setRobot(pose: Pose, look: RobotLook, show: boolean, truth: Pose | null, showTruth: boolean): void {
    const g = look.geo;
    const gk = `${g.length},${g.width},${g.trackWidth},${g.wheelRadius},${g.casterOffsetX}`;
    if (gk !== this.robotGeoKey) {
      for (const r of [this.robot, this.ghost]) {
        if (r) {
          this.scene.remove(r.group, r.marker);
          r.dispose();
        }
      }
      this.robot = buildRobot(g);
      this.robot.setXray(this.xray);
      this.robot.setNight(this.day.night);
      this.ghost = buildRobot(g, { ghost: true });
      this.scene.add(this.robot.group, this.robot.marker, this.ghost.group);
      this.robotGeoKey = gk;
    }
    const robot = this.robot!;
    const ghost = this.ghost!;
    const now = performance.now();
    this.smooth.push(pose, now);
    if (truth) this.smoothTruth.push(truth, now);
    this.hasTruth = !!truth;
    this.pose = this.smooth.at(now);
    if (!this.posed && (pose.x !== 0 || pose.y !== 0)) {
      this.posed = true;
      // the camera was aimed before the first telemetry: aim it at the robot, unless the person has moved it
      if (!this.field && this.preset) {
        if (this.flight) [this.flight.p1, this.flight.t1] = this.presetPose(this.preset);
        else this.setPreset(this.preset, true);
      }
    }
    robot.group.visible = show;
    robot.marker.visible = show;
    robot.setLook(stateColor(look.state), look.tank, look.state === 'MARKING', lightMode(look.state));
    if (!this.ambientOn) robot.pulse(null);
    ghost.group.visible = showTruth && !!truth;
    this.placeRobot(now);
    this.dirty = true;
  }

  /** Put the robot (and the truth ghost) at their smoothed poses for this frame. */
  private placeRobot(now: number): void {
    const robot = this.robot;
    if (!robot) return;
    const p = (this.pose = this.smooth.at(now));
    robot.group.position.set(p.x, p.y, 0);
    robot.group.rotation.set(0, 0, p.theta);
    robot.marker.position.set(p.x, p.y, 0);
    robot.marker.rotation.set(0, 0, p.theta);
    const t = this.ghost && this.hasTruth ? this.smoothTruth.at(now) : null;
    if (t) {
      this.ghost!.group.position.set(t.x, t.y, 0);
      this.ghost!.group.rotation.set(0, 0, t.theta);
    }
    const from = this.animFrom;
    if (from && now > from.t) {
      const dt = (now - from.t) / 1000;
      robot.animate(dt, ...travel(from.p, p));
      if (t && from.truth) this.ghost!.animate(dt, ...travel(from.truth, t));
    }
    this.animFrom = { p, t: now, truth: t };
  }

  /** Camera pose for a preset (position, target). */
  private presetPose(p: CamPreset): [THREE.Vector3, THREE.Vector3] {
    const L = this.field?.length ?? 12;
    const W = this.field?.width ?? 12;
    const aspect = this.visAspect;
    const vf = THREE.MathUtils.degToRad(BASE_FOV) / 2;
    const hf = Math.atan(Math.tan(vf) * aspect);
    const C = this.field ? this.toWorld(L / 2, W / 2) : new THREE.Vector3(this.pose.x, this.pose.y, 0);
    const a = this.frame.alpha;
    const dirU = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    const dirV = new THREE.Vector3(-Math.sin(a), Math.cos(a), 0);
    const up = new THREE.Vector3(0, 0, 1);
    switch (p) {
      case 'robot': {
        const h = new THREE.Vector3(Math.cos(this.pose.theta), Math.sin(this.pose.theta), 0);
        const side = new THREE.Vector3(-h.y, h.x, 0);
        const t = new THREE.Vector3(this.pose.x, this.pose.y, 0.25);
        const k = aspect < 1 ? 1.6 : 1;
        const pos = t.clone().addScaledVector(h, -2.1 * k).addScaledVector(side, 1.1 * k).addScaledVector(up, 1.15 * k);
        return [pos, t];
      }
      case 'xray': {
        // three-quarter view from the front right, close enough to read the parts
        const h = new THREE.Vector3(Math.cos(this.pose.theta), Math.sin(this.pose.theta), 0);
        const side = new THREE.Vector3(-h.y, h.x, 0);
        const t = new THREE.Vector3(this.pose.x, this.pose.y, 0.2).addScaledVector(h, 0.12);
        const k = aspect < 1 ? 1.7 : 1;
        const pos = t.clone().addScaledVector(h, 1.55 * k).addScaledVector(side, -1.6 * k).addScaledVector(up, 1.25 * k);
        return [pos, t];
      }
      case 'top': {
        // long axis along the longer screen dimension
        const alongScreenUp = aspect < 1 ? (L >= W ? dirU : dirV) : L >= W ? dirV : dirU;
        const spanUp = alongScreenUp === dirU ? L : W;
        const spanSide = alongScreenUp === dirU ? W : L;
        const m = 2 * (this.field ? Math.max(2, Math.min(6, Math.min(L, W) * 0.1)) : 2);
        const freeV = Math.max(0.4, 1 - this.bottomInset - 0.14); // top overlays + mission card
        const d = Math.max(((spanUp + m) * 0.5) / (Math.tan(vf) * freeV), ((spanSide + m) * 0.52) / Math.tan(hf));
        const pos = C.clone().addScaledVector(alongScreenUp, -d * 0.02).addScaledVector(up, d);
        return [pos, C.clone()];
      }
      case 'end': {
        const k = aspect < 1 ? 1.8 : 1;
        const t = this.toWorld(L * 0.3, W / 2);
        const pos = this.toWorld(-Math.max(5, L * 0.09) * k, W / 2, Math.max(5, L * 0.13) * k);
        return [pos, t];
      }
      case 'broadcast':
      default: {
        // TV angle from the side opposite the stand; on portrait screens look along the field
        const portrait = aspect < 0.9;
        const back = portrait ? dirU.clone().negate() : dirV.clone().negate();
        const across = portrait ? W : L;
        const el = THREE.MathUtils.degToRad((portrait ? 30 : 21) + (Math.max(L, W) < 60 ? 10 : 0));
        const d = Math.max((across * 0.6) / Math.tan(hf), Math.max(L, W) * 0.5) + (portrait ? L : W) * 0.25;
        const pos = C.clone().addScaledVector(back, Math.cos(el) * d).addScaledVector(up, Math.sin(el) * d);
        return [pos, C.clone()];
      }
    }
  }

  setPreset(p: CamPreset, instant = false): void {
    this.preset = p;
    const [pos, target] = this.presetPose(p);
    this.followPrev = follows(p) ? new THREE.Vector3(this.pose.x, this.pose.y, 0) : null;
    if (instant) {
      this.flight = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
    } else {
      this.flight = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos, t1: target, start: performance.now(), dur: 1100 };
    }
    this.dirty = true;
  }

  zoom(f: number): void {
    const off = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const len = THREE.MathUtils.clamp(off.length() * f, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).addScaledVector(off.normalize(), len);
    this.dirty = true;
  }

  private tick(): void {
    const now = performance.now();
    if (this.flight) {
      const fl = this.flight;
      const k = ease(Math.min(1, (now - fl.start) / fl.dur));
      // arc the camera up a little mid-flight for a smoother, more "broadcast" move
      this.camera.position.lerpVectors(fl.p0, fl.p1, k);
      this.camera.position.z += Math.sin(k * Math.PI) * fl.p0.distanceTo(fl.p1) * 0.12;
      this.controls.target.lerpVectors(fl.t0, fl.t1, k);
      if (k >= 1) this.flight = null;
      this.dirty = true;
    }
    const moving = this.smooth.moving(now) || this.smoothTruth.moving(now);
    // after a stop, keep drawing a moment so the body can settle on its suspension
    if (moving) this.settleUntil = now + 900;
    if (moving || now < this.settleUntil) {
      this.placeRobot(now);
      this.dirty = true;
    }
    if (follows(this.preset) && this.followPrev) {
      const cur = new THREE.Vector3(this.pose.x, this.pose.y, 0);
      const d = cur.clone().sub(this.followPrev);
      if (d.lengthSq() > 0) {
        this.camera.position.add(d);
        this.controls.target.add(d);
        if (this.flight) {
          this.flight.p1.add(d);
          this.flight.t1.add(d);
        }
        this.followPrev = cur;
        this.dirty = true;
      }
    }
    if (this.clouds.tick(now)) this.dirty = true;
    if (this.ambientOn && now - this.ambientAt >= (this.quality >= 3 ? 40 : 110)) {
      this.ambientAt = now;
      const tS = now / 1000;
      grassUniforms.uWind.value.z = tS;
      for (const f of this.flags) flutterFlag(f, tS);
      this.robot?.pulse(tS);
      this.dirty = true;
    }
    if (this.mist.on) {
      // the droplets move every frame while spraying
      this.mist.update(this.pose, now / 1000);
      this.dirty = true;
    }
    this.controls.update();
    // what a frame really costs shows in the gap to the next tick (the GPU's share included)
    if (this.lastRendered) this.measure(now - this.lastTick);
    this.lastTick = now;
    this.lastRendered = false;
    if (!this.dirty) return;
    // a slow device gets breathing room between frames, so the page (and the link heartbeat to
    // the robot) keeps running (see measure)
    if (now < this.nextRenderAt) return;
    if (!this.warm) return;
    this.dirty = false;
    this.fitShadow();
    this.skyDeco.follow(this.camera);
    // far-away marker: constant-ish screen size, fades out close up
    if (this.robot) {
      const dist = this.camera.position.distanceTo(this.robot.group.position);
      const s = THREE.MathUtils.clamp(dist * 0.022, 0.45, 8);
      this.robot.marker.scale.setScalar(s);
      this.robot.marker.visible = this.robot.group.visible && dist > 9;
    }
    if (!this.renderer.shadowMap.autoUpdate && now - this.shadowAt > SHADOW_REFRESH_MS) {
      this.shadowAt = now;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.composer && this.quality >= 3) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.lastRendered = true;
    if (this.xray) this.reportXray();
  }

  /** Shows the scene at a local hour (decision 74). */
  setHour(h: number): void {
    if (Math.abs(h - this.hour) < 1e-3) return;
    this.hour = h;
    this.day = daylightAt(h);
    this.applyDaylight();
  }

  private applyDaylight(): void {
    const d = this.day;
    for (const sky of [this.sky, this.envSky]) {
      if (!sky) continue;
      const u = sky.material.uniforms;
      u['sunPosition']!.value.copy(d.dir);
      u['turbidity']!.value = d.turbidity;
      u['rayleigh']!.value = d.rayleigh;
    }
    // image-based lighting from the same sky
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0.02);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = d.envIntensity;
    (this.scene.fog as THREE.FogExp2).color.copy(d.fog);
    (this.scene.fog as THREE.FogExp2).density = d.fogDensity;
    setFloodlights(d.night);
    this.robot?.setNight(d.night);
    this.skyDeco.set(d);
    this.hemi.color.copy(d.hemiSky);
    this.hemi.groundColor.copy(d.hemiGround);
    this.hemi.intensity = d.hemiIntensity;
    this.sun.color.copy(d.sunColor);
    this.sun.intensity = d.sunIntensity;
    this.fill.intensity = d.fillIntensity;
    this.fill.position.copy(d.fillDir).multiplyScalar(100);
    this.renderer.toneMappingExposure = d.exposure;
    this.clouds.setSun(d.dir, d.cloudTint, d.cloudShade);
    grassUniforms.uDew.value = d.dew;
    this.shadowKey = '';
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }

  setXray(on: boolean): void {
    if (on === this.xray) return;
    this.xray = on;
    this.robot?.setXray(on);
    if (on) this.setPreset('xray');
    else {
      if (this.preset === 'xray') this.setPreset('robot');
      this.onXray?.(null);
    }
    this.dirty = true;
  }

  private reportXray(): void {
    const r = this.robot;
    if (!r || !this.onXray) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    const pts = XRAY_PARTS.map((id) => {
      v.copy(r.anchors[id]).applyMatrix4(r.group.matrixWorld).project(this.camera);
      return { id, x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, hidden: v.z > 1 || !r.group.visible };
    });
    const side = Math.max(0, Math.min(Math.round(w * 0.5), Math.round(this.sideInset)));
    this.onXray(pts, { w, h, right: w - side, bottom: h * (1 - this.bottomInset) });
  }

  /** Current automatic quality level (0 … 3). */
  get qualityLevel(): number {
    return this.quality;
  }

  private measure(ms: number): void {
    this.renderEma = this.rendersAtLevel === 0 ? ms : this.renderEma * 0.7 + ms * 0.3;
    this.rendersAtLevel++;
    // lower levels also cap the frame rate; a frame that took long earns the page as long again
    this.nextRenderAt = performance.now() + Math.max(MIN_FRAME_MS[this.quality]!, ms > 40 ? ms : 0);
    // step down after a few slow frames; step back up after a long run of fast ones
    if (this.rendersAtLevel >= 4 && this.renderEma > SLOW_FRAME_MS && this.quality > 0) this.setQuality(this.quality - 1);
    else if (this.rendersAtLevel >= 240 && this.renderEma < FAST_FRAME_MS && this.quality < this.maxQuality) this.setQuality(this.quality + 1);
  }

  private setQuality(q: number): void {
    this.quality = q;
    this.rendersAtLevel = 0;
    safeSet(QUALITY_KEY, String(q));
    this.applyQuality();
    this.onQuality?.(q);
  }

  private applyQuality(): void {
    const q = this.quality;
    // the clouds drift only where frames are cheap, and never for users who ask for less motion
    this.clouds.moving = q >= 1 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.ambientOn = this.clouds.moving;
    if (!this.ambientOn) this.robot?.pulse(null);
    const dpr = window.devicePixelRatio || 1;
    const ratio = q >= 3 ? Math.min(dpr, 2) : q === 2 ? Math.min(dpr, this.mobile ? 1.25 : 1.5) : q === 1 ? 1 : 0.65;
    this.renderer.setPixelRatio(ratio);
    this.composer?.setPixelRatio(ratio);
    // Shadow type and the shadow on/off switch are left alone: changing either recompiles every
    // shader, which froze slow devices for seconds. The low levels shrink the shadow map and
    // redraw it only every SHADOW_REFRESH_MS instead.
    const map = q >= 3 ? (this.mobile ? 1024 : 4096) : q === 2 ? (this.mobile ? 1024 : 2048) : q === 1 ? 1024 : 512;
    this.renderer.shadowMap.autoUpdate = q >= 2;
    this.renderer.shadowMap.needsUpdate = true;
    if (this.sun.shadow.mapSize.x !== map) {
      this.sun.shadow.mapSize.set(map, map);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
    this.dirty = true;
  }

  /**
   * The shadow map covers the whole venue from afar and tightens around the camera target close up,
   * so small things (the robot, net cords) get crisp shadows when they are big on screen.
   */
  private fitShadow(): void {
    const dist = this.camera.position.distanceTo(this.controls.target);
    const half = THREE.MathUtils.clamp(dist * 1.1, 6, this.venueHalf);
    const full = half >= this.venueHalf * 0.98;
    const c = full ? this.venueCenter : this.controls.target;
    const q = half / 16; // snap to avoid shimmering while panning
    const cx = Math.round(c.x / q) * q;
    const cy = Math.round(c.y / q) * q;
    const key = `${half.toFixed(1)}|${cx}|${cy}`;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    const sc = this.sun.shadow.camera;
    sc.left = -half;
    sc.right = half;
    sc.top = half;
    sc.bottom = -half;
    sc.near = 1;
    sc.far = 900;
    sc.updateProjectionMatrix();
    this.sun.target.position.set(cx, cy, 0);
    this.sun.position.set(cx, cy, 0).addScaledVector(this.day.lightDir, 400);
    this.clouds.setCenter(cx, cy);
    this.sun.shadow.radius = full ? 3 : 4;
  }

  private fail(why: string): void {
    if (this.failed) return;
    this.failed = true;
    cancelAnimationFrame(this.raf);
    this.onFail?.(why);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.ground?.dispose();
    this.lines?.dispose();
    this.paint?.dispose();
    this.tracks?.dispose();
    this.siteMesh?.geometry.dispose();
    if (this.wetGroup) (this.wetGroup.userData.dispose as () => void)();
    this.mist.dispose();
    this.clouds.dispose();
    this.skyDeco.dispose();
    clearTimeout(this.paintTimer);
    if (this.furniture) disposeGroup(this.furniture);
    this.surroundings?.dispose();
    this.robot?.dispose();
    this.ghost?.dispose();
    this.envRT?.dispose();
    this.envSky?.geometry.dispose();
    this.envSky?.material.dispose();
    this.pmrem.dispose();
    this.composer?.dispose();
    this.gtao?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

/** Forward travel and turn between two poses (body frame of the first), for the wheel animation. */
function travel(a: Pose, b: Pose): [number, number] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ds = dx * Math.cos(a.theta) + dy * Math.sin(a.theta);
  const dth = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
  return [ds, dth];
}
