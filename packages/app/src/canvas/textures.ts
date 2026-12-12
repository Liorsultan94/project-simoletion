import { mulberry32, type Rng } from '@fm/core';

/**
 * Procedural, seeded textures for the realistic field look. All tiles wrap seamlessly
 * and are generated once, then reused as world-anchored canvas patterns.
 */

function canvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Seamless value noise: a cells×cells random grid, bicubically upscaled with wrap-around. */
function tileNoise(size: number, cells: number, rng: Rng): HTMLCanvasElement {
  const [g, gx] = canvas(cells);
  const img = gx.createImageData(cells, cells);
  for (let i = 0; i < cells * cells; i++) {
    const v = Math.floor(rng.next() * 255);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  gx.putImageData(img, 0, 0);
  // 3×3 copies so smoothing interpolates across the wrap edges
  const [big, bx] = canvas(cells * 3);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) bx.drawImage(g, i * cells, j * cells);
  const [out, ox] = canvas(size);
  ox.imageSmoothingEnabled = true;
  ox.imageSmoothingQuality = 'high';
  const k = size / cells;
  ox.drawImage(big, -size, -size, cells * 3 * k, cells * 3 * k);
  return out;
}

/** Fractal noise (several octaves), returned as greyscale 0..255. */
function fbm(size: number, rng: Rng, octaves: number[], weights: number[]): HTMLCanvasElement {
  const [out, ox] = canvas(size);
  ox.fillStyle = '#808080';
  ox.fillRect(0, 0, size, size);
  octaves.forEach((cells, i) => {
    ox.globalAlpha = weights[i] ?? 0.5;
    ox.globalCompositeOperation = 'overlay';
    ox.drawImage(tileNoise(size, cells, rng), 0, 0);
  });
  ox.globalAlpha = 1;
  ox.globalCompositeOperation = 'source-over';
  return out;
}

/** Turn greyscale noise into a coloured, semi-transparent overlay between two colours. */
function colorize(src: HTMLCanvasElement, dark: [number, number, number, number], light: [number, number, number, number], contrast = 1.6): HTMLCanvasElement {
  const [out, ox] = canvas(src.width, src.height);
  ox.drawImage(src, 0, 0);
  const img = ox.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let t = (d[i]! / 255 - 0.5) * contrast + 0.5;
    t = Math.max(0, Math.min(1, t));
    d[i] = dark[0] + (light[0] - dark[0]) * t;
    d[i + 1] = dark[1] + (light[1] - dark[1]) * t;
    d[i + 2] = dark[2] + (light[2] - dark[2]) * t;
    d[i + 3] = (dark[3] + (light[3] - dark[3]) * t) * 255;
  }
  ox.putImageData(img, 0, 0);
  return out;
}

/**
 * Close-up turf: thousands of short blades with varied hue, drawn with wrap-around.
 * `metres` is the world size of the tile (used to keep blade length physical).
 */
function blades(size: number, metres: number, count: number, rng: Rng, opts: { len: number; width: number; dir: number; spread: number }): HTMLCanvasElement {
  const [out, ox] = canvas(size);
  const pxPerM = size / metres;
  ox.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rng.next() * size;
    const y = rng.next() * size;
    const len = opts.len * pxPerM * (0.5 + rng.next());
    const a = opts.dir + (rng.next() - 0.5) * opts.spread;
    const dx = Math.cos(a) * len;
    const dy = Math.sin(a) * len;
    const light = rng.next();
    const hue = 85 + rng.next() * 30;
    const lum = 18 + light * 32;
    ox.strokeStyle = `hsla(${hue}, ${45 + rng.next() * 25}%, ${lum}%, ${0.35 + rng.next() * 0.45})`;
    ox.lineWidth = opts.width * pxPerM * (0.6 + rng.next() * 0.8);
    for (const ox2 of [-size, 0, size]) {
      for (const oy2 of [-size, 0, size]) {
        if (x + ox2 + Math.abs(dx) < -2 || x + ox2 - Math.abs(dx) > size + 2) continue;
        if (y + oy2 + Math.abs(dy) < -2 || y + oy2 - Math.abs(dy) > size + 2) continue;
        ox.beginPath();
        ox.moveTo(x + ox2, y + oy2);
        ox.quadraticCurveTo(x + ox2 + dx * 0.6 + dy * 0.15, y + oy2 + dy * 0.6 - dx * 0.15, x + ox2 + dx, y + oy2 + dy);
        ox.stroke();
      }
    }
  }
  return out;
}

/** Paint as it sits on turf: mostly opaque white with tiny gaps where blades poke through. */
function paintSpeckle(size: number, metres: number, rng: Rng): HTMLCanvasElement {
  const [out, ox] = canvas(size);
  ox.fillStyle = 'rgba(252,253,250,0.98)';
  ox.fillRect(0, 0, size, size);
  const pxPerM = size / metres;
  ox.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < size * size * 0.012; i++) {
    const x = rng.next() * size;
    const y = rng.next() * size;
    const r = (0.0015 + rng.next() * 0.0025) * pxPerM;
    ox.globalAlpha = 0.15 + rng.next() * 0.4;
    ox.beginPath();
    ox.ellipse(x, y, r, r * (1.5 + rng.next() * 2), rng.next() * Math.PI, 0, Math.PI * 2);
    ox.fill();
  }
  ox.globalCompositeOperation = 'source-over';
  ox.globalAlpha = 1;
  // faint grey streaks of uneven coverage
  for (let i = 0; i < 40; i++) {
    ox.fillStyle = `rgba(190,200,190,${0.03 + rng.next() * 0.04})`;
    ox.fillRect(rng.next() * size, rng.next() * size, (0.01 + rng.next() * 0.04) * pxPerM, (0.002 + rng.next() * 0.004) * pxPerM);
  }
  return out;
}

/** Packed soil with gravel and a few dry stalks: base colour, noise, pebbles with a lit side. */
function soilTile(size: number, metres: number, rng: Rng): HTMLCanvasElement {
  const [out, ox] = canvas(size);
  ox.fillStyle = 'rgb(138, 112, 78)';
  ox.fillRect(0, 0, size, size);
  ox.drawImage(colorize(fbm(size, rng, [6, 20, 64, 200], [0.8, 0.6, 0.5, 0.45]), [112, 88, 60, 0.35], [180, 156, 118, 0.3], 1.3), 0, 0);
  const pxPerM = size / metres;
  const wrap = (x: number, y: number, r: number, draw: (x: number, y: number) => void) => {
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      if (x + dx < -r || x + dx > size + r || y + dy < -r || y + dy > size + r) continue;
      draw(x + dx, y + dy);
    }
  };
  for (let i = 0; i < 2600; i++) {
    const x = rng.next() * size;
    const y = rng.next() * size;
    const r = (0.003 + rng.next() * rng.next() * 0.012) * pxPerM;
    const g = 120 + rng.next() * 90;
    const col = `rgb(${g}, ${g * 0.9}, ${g * 0.78})`;
    wrap(x, y, r * 2, (px, py) => {
      ox.fillStyle = 'rgba(40, 28, 15, 0.35)';
      ox.beginPath();
      ox.ellipse(px + r * 0.35, py + r * 0.35, r, r * 0.8, 0, 0, Math.PI * 2);
      ox.fill();
      ox.fillStyle = col;
      ox.beginPath();
      ox.ellipse(px, py, r, r * 0.8, rng.next() * Math.PI, 0, Math.PI * 2);
      ox.fill();
    });
  }
  // a few dry stalks and weeds
  ox.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    const x = rng.next() * size;
    const y = rng.next() * size;
    const a = rng.next() * Math.PI * 2;
    const L = (0.02 + rng.next() * 0.05) * pxPerM;
    const green = rng.next() < 0.35;
    ox.strokeStyle = green ? `rgba(80, 110, 40, ${0.5 + rng.next() * 0.3})` : `rgba(170, 150, 95, ${0.4 + rng.next() * 0.3})`;
    ox.lineWidth = 0.004 * pxPerM;
    wrap(x, y, L, (px, py) => {
      ox.beginPath();
      ox.moveTo(px, py);
      ox.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
      ox.stroke();
    });
  }
  return out;
}

/** A tile drawn as a world-anchored pattern: `metres` = world size of one tile. */
export interface WorldTile {
  img: HTMLCanvasElement;
  metres: number;
}

export interface Textures {
  /** Large-scale colour variation of the turf (patches, moisture), 128 m tile. */
  macro: WorldTile;
  /** Clumps visible at mid zoom, 8 m tile. */
  clumps: WorldTile;
  /** Individual blades at close zoom, 0.5 m tile. */
  blades: WorldTile;
  /** Mid zoom (about 30–200 px/m): a dense mat of blades a few cm long, 2 m tile. */
  turf: WorldTile;
  /** Mid zoom shading under the blades: small light/dark tufts, 2 m tile. */
  tufts: WorldTile;
  /** Grass seen from further away (about 6–40 px/m): fine streaky blades, 8 m tile. */
  sward: WorldTile;
  /** Bare soil and gravel around the grass area (simulator ground truth), 4 m tile. */
  soil: WorldTile;
  /** Soil seen from afar: soft, low-contrast colour variation, 32 m tile. */
  soilFar: WorldTile;
  /** Brighter/coarser turf outside the mown area, 16 m tile. */
  rough: WorldTile;
  /** Painted line surface, 0.5 m tile. */
  paint: WorldTile;
  /** Wear (bare soil) mask, soft blob used for goal-mouths and baselines. */
  wear: HTMLCanvasElement;
  /** Net mesh (white cords on transparent), 1 m tile. */
  net: WorldTile;
  /** Neutral fine grain (light and dark specks) for man-made surfaces: track, concrete, seats; 2 m tile. */
  grain: WorldTile;
  /** Neutral soft blotches for the same surfaces seen from afar, 24 m tile. */
  blotch: WorldTile;
}

let cache: Textures | null = null;

export function getTextures(): Textures {
  if (cache) return cache;
  const rng = mulberry32(20261209);

  const macroNoise = fbm(512, rng, [4, 9, 23], [0.9, 0.6, 0.35]);
  const macro = colorize(macroNoise, [24, 60, 18, 0.16], [170, 200, 90, 0.12], 1.5);

  const clumpNoise = fbm(512, rng, [48, 128, 256], [0.7, 0.6, 0.5]);
  const clumps = colorize(clumpNoise, [10, 40, 12, 0.10], [180, 220, 120, 0.08], 1.6);

  const bladeTile = blades(512, 0.5, 5200, rng, { len: 0.018, width: 0.0022, dir: -Math.PI / 2, spread: 2.6 });

  const roughNoise = fbm(512, rng, [12, 40, 160], [0.8, 0.6, 0.5]);
  const rough = colorize(roughNoise, [36, 58, 20, 0.2], [175, 185, 100, 0.16], 1.7);

  const paint = paintSpeckle(512, 0.5, rng);

  const [wear, wx] = canvas(256);
  const wn = fbm(256, rng, [6, 17, 50], [0.9, 0.6, 0.4]);
  const grd = wx.createRadialGradient(128, 128, 8, 128, 128, 126);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  wx.fillStyle = grd;
  wx.fillRect(0, 0, 256, 256);
  wx.globalCompositeOperation = 'source-in';
  wx.drawImage(colorize(wn, [120, 95, 55, 0.0], [140, 112, 70, 1], 3.2), 0, 0);

  const [netImg, nx] = canvas(128);
  nx.strokeStyle = 'rgba(245,248,250,0.85)';
  nx.lineWidth = 2;
  for (let i = 0; i <= 128; i += 16) {
    nx.beginPath();
    nx.moveTo(i, 0);
    nx.lineTo(i, 128);
    nx.moveTo(0, i);
    nx.lineTo(128, i);
    nx.stroke();
  }

  // generated last so the textures above keep their seeded look
  const turf = blades(512, 2, 22000, rng, { len: 0.05, width: 0.006, dir: -Math.PI / 2, spread: 3.0 });
  const tuftNoise = fbm(512, rng, [32, 96, 256], [0.8, 0.7, 0.6]);
  const tufts = colorize(tuftNoise, [8, 32, 8, 0.22], [160, 205, 100, 0.14], 2.0);

  const sward = blades(512, 8, 26000, rng, { len: 0.13, width: 0.02, dir: -Math.PI / 2, spread: 3.0 });
  const soil = soilTile(512, 4, rng);
  const soilFar = colorize(fbm(512, rng, [5, 14, 40, 120], [0.8, 0.6, 0.45, 0.4]), [104, 82, 56, 0.5], [176, 150, 112, 0.42], 1.2);

  const grain = colorize(fbm(512, rng, [64, 160, 256], [0.7, 0.7, 0.6]), [0, 0, 0, 0.16], [255, 255, 255, 0.12], 2.2);
  const blotch = colorize(fbm(512, rng, [4, 11, 30], [0.9, 0.6, 0.4]), [0, 0, 0, 0.12], [255, 255, 255, 0.08], 1.4);

  cache = {
    grain: { img: grain, metres: 2 },
    blotch: { img: blotch, metres: 24 },
    sward: { img: sward, metres: 8 },
    soil: { img: soil, metres: 4 },
    soilFar: { img: soilFar, metres: 32 },
    turf: { img: turf, metres: 2 },
    tufts: { img: tufts, metres: 2 },
    macro: { img: macro, metres: 128 },
    clumps: { img: clumps, metres: 8 },
    blades: { img: bladeTile, metres: 0.5 },
    rough: { img: rough, metres: 16 },
    paint: { img: paint, metres: 0.5 },
    wear,
    net: { img: netImg, metres: 1.0 },
  };
  return cache;
}

/**
 * Pattern whose tile is `tile.metres` in the *current user space* units (metres, when the
 * context already has the world transform applied).
 */
export function worldPattern(ctx: CanvasRenderingContext2D, tile: WorldTile, rotation = 0): CanvasPattern | null {
  const p = ctx.createPattern(tile.img, 'repeat');
  if (!p) return null;
  const k = tile.metres / tile.img.width;
  p.setTransform(new DOMMatrix().rotateSelf(0, 0, (rotation * 180) / Math.PI).scaleSelf(k, k));
  return p;
}
