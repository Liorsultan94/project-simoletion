import * as THREE from 'three';
import { SUN_DIR } from './environment';
import { WIND } from './daylight';

/** One tile of the cloud pattern covers this many metres. */
const TILE_M = 240;
/** Height of the cloud layer [m]; only used to shift the shadows away from the sun. */
const CLOUD_H = 260;
/** How long the clouds may sit still between redraws on a fast device [ms]. */
const STEP_MS = 120;

/** Tileable fractal noise, 0..1, as one channel of a canvas. */
function cloudCanvas(size: number, seed: number): HTMLCanvasElement {
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const octaves = [4, 8, 16, 32, 64];
  const grids = octaves.map((n) => Float32Array.from({ length: n * n }, rand));
  const field = new Float32Array(size * size);
  let lo = Infinity;
  let hi = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 1;
      let sum = 0;
      octaves.forEach((n, o) => {
        const g = grids[o]!;
        const fx = (x / size) * n;
        const fy = (y / size) * n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        let tx = fx - x0;
        let ty = fy - y0;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const at = (i: number, j: number): number => g[((j + n) % n) * n + ((i + n) % n)]!;
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
        v += (a + (b - a) * ty) * amp;
        sum += amp;
        amp *= 0.52;
      });
      v /= sum;
      field[y * size + x] = v;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let k = 0; k < field.length; k++) {
    const g = Math.round(((field[k]! - lo) / (hi - lo)) * 255);
    img.data[k * 4] = g;
    img.data[k * 4 + 1] = g;
    img.data[k * 4 + 2] = g;
    img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

function layerMaterial(tex: THREE.Texture, o: { color: THREE.Color; alpha: number; lo: number; hi: number; radius: number; shade: boolean }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    // the shadow layer lies on the turf: pulled towards the camera past the turf (-1/-4) and the paint (-4/-8)
    polygonOffset: !o.shade,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -16,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTex: { value: tex },
      uOff: { value: new THREE.Vector2() },
      uColor: { value: o.color },
      uAlpha: { value: o.alpha },
      uRange: { value: new THREE.Vector2(o.lo, o.hi) },
      uCenter: { value: new THREE.Vector2() },
      uRadius: { value: o.radius },
    },
    defines: o.shade ? { SHADE: '' } : {},
    vertexShader: `
      varying vec2 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xy;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform sampler2D uTex;
      uniform vec2 uOff;
      uniform vec3 uColor;
      uniform float uAlpha;
      uniform vec2 uRange;
      uniform vec2 uCenter;
      uniform float uRadius;
      varying vec2 vW;
      void main() {
        float d = texture2D(uTex, vW / ${TILE_M.toFixed(1)} + uOff).r;
        float a = smoothstep(uRange.x, uRange.y, d) * uAlpha;
        a *= 1.0 - smoothstep(0.55 * uRadius, uRadius, length(vW - uCenter));
        vec3 c = uColor;
        #ifdef SHADE
        // thick cloud is darker underneath
        c *= mix(1.0, 0.78, smoothstep(uRange.y, 1.0, d));
        #endif
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Fair-weather clouds drifting over the venue, and their soft shadows sliding across the turf
 * (decision 71). Display only.
 */
export class Clouds {
  readonly group = new THREE.Group();
  private sky: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private shade: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private tex: THREE.CanvasTexture;
  private t0 = performance.now();
  private at = 0;
  /** Off: the clouds stand still (slow devices, reduced motion). */
  moving = true;
  private sun = SUN_DIR.clone();

  constructor() {
    this.tex = new THREE.CanvasTexture(cloudCanvas(256, 0xc10d5));
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.colorSpace = THREE.NoColorSpace;
    const skyR = 2600;
    this.sky = new THREE.Mesh(
      new THREE.PlaneGeometry(skyR * 2, skyR * 2),
      layerMaterial(this.tex, { color: new THREE.Color(1, 1, 1), alpha: 0.92, lo: 0.52, hi: 0.78, radius: skyR, shade: true }),
    );
    this.sky.position.z = CLOUD_H;
    this.sky.rotation.x = Math.PI; // seen from below
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    const shR = 420;
    this.shade = new THREE.Mesh(
      new THREE.PlaneGeometry(shR * 2, shR * 2),
      layerMaterial(this.tex, { color: new THREE.Color(0, 0.02, 0.04), alpha: 0.3, lo: 0.5, hi: 0.72, radius: shR, shade: false }),
    );
    // above the turf, the guides and the paint (0.016); below the robot's wheels' contact patch
    this.shade.position.z = 0.03;
    this.shade.renderOrder = 4;
    this.group.add(this.sky, this.shade);
  }

  /**
   * The sun moved (decision 74): the shadows shift, a low sun tints the clouds warm, and the shadows
   * grow fainter (more of the light then comes from the whole sky).
   */
  setSun(dir: THREE.Vector3, tint: THREE.Color, shadeK: number): void {
    this.sun.copy(dir);
    (this.sky.material.uniforms['uColor']!.value as THREE.Color).copy(tint);
    this.shade.material.uniforms['uAlpha']!.value = 0.3 * shadeK;
    this.at = 0; // place again on the next tick
  }

  /** Centre the layers on the venue. */
  setCenter(x: number, y: number): void {
    this.sky.position.x = x;
    this.sky.position.y = y;
    this.shade.position.x = x;
    this.shade.position.y = y;
    this.sky.material.uniforms['uCenter']!.value.set(x, y);
    this.shade.material.uniforms['uCenter']!.value.set(x, y);
  }

  /** Moves the clouds on; returns true when a redraw is due. */
  tick(now: number): boolean {
    // standing still, the clouds are placed once
    if (now - this.at < STEP_MS || (!this.moving && this.at > 0)) return false;
    this.at = now;
    const t = (now - this.t0) / 1000;
    const off = new THREE.Vector2(-WIND.x * t, -WIND.y * t).divideScalar(TILE_M);
    this.sky.material.uniforms['uOff']!.value.copy(off);
    // a shadow falls away from the sun: the cloud above a point p shades p - h·(sun.xy / sun.z)
    const sh = new THREE.Vector2(this.sun.x, this.sun.y).multiplyScalar(CLOUD_H / Math.max(0.08, this.sun.z) / TILE_M);
    this.shade.material.uniforms['uOff']!.value.copy(off).add(sh);
    return true;
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.shade.geometry.dispose();
    this.shade.material.dispose();
    this.tex.dispose();
  }
}
