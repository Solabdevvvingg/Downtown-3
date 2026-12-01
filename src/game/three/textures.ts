import * as THREE from 'three';
import {
  BALLS_PER_RACK,
  BASELINE_Y,
} from '../constants';
import { getBallSkinConfig } from '../ballSkins';
import { CourtThemeConfig } from '../courts';
import { BallSkinId, CourtThemeId } from '../types';

export interface CourtTextureSet {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  apronMap: THREE.CanvasTexture;
}

export interface BallTextureSet {
  colorMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const courtTextureCache = new Map<CourtThemeId, CourtTextureSet>();
const ballTextureCache = new Map<string, BallTextureSet>();
let sharedContactShadowTex: THREE.CanvasTexture | null = null;
const jerseyTextureCache = new Map<string, THREE.CanvasTexture>();
const shortsTextureCache = new Map<string, THREE.CanvasTexture>();
const sockTextureCache = new Map<string, THREE.CanvasTexture>();

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/**
 * Court plane covers world X in [-25, +25] (width 50 ft) and world Y in [-4.2, +42.8] (length 47 ft).
 * Texture UV u maps X: [-25, 25] -> [0, 1], v maps Y: [-4.2, 42.8] -> [0, 1] (top in canvas is Y = +42.8).
 */
export const COURT_WORLD_WIDTH = 50;
export const COURT_WORLD_LENGTH = 47;
export const COURT_MIN_X = -25;
export const COURT_MIN_Y = BASELINE_Y; // -4.2

export function getCourtTextures(
  theme: CourtThemeConfig,
  maxAnisotropy: number
): CourtTextureSet {
  const existing = courtTextureCache.get(theme.id);
  if (existing) return existing;

  const size = 1024;
  const [colorCanvas, ctx] = createCanvas(size, size);
  const [roughCanvas, rctx] = createCanvas(size, size);
  const [apronCanvas, actx] = createCanvas(256, 256);

  const toPxX = (wx: number) => ((wx - COURT_MIN_X) / COURT_WORLD_WIDTH) * size;
  const toPxY = (wy: number) => (1 - (wy - COURT_MIN_Y) / COURT_WORLD_LENGTH) * size;

  const palette = theme.palette;

  // Base fill
  ctx.fillStyle = palette.plankColors[0];
  ctx.fillRect(0, 0, size, size);

  rctx.fillStyle = theme.id === 'street_asphalt' ? '#d0d0d0' : '#4a4a4a';
  rctx.fillRect(0, 0, size, size);

  if (theme.id === 'street_asphalt') {
    // Textured outdoor blacktop aggregate + subtle cracks
    const strips = 36;
    const stripW = size / strips;
    for (let i = 0; i < strips; i++) {
      ctx.fillStyle = palette.plankColors[i % palette.plankColors.length];
      ctx.fillRect(i * stripW, 0, stripW + 1, size);
    }
    for (let i = 0; i < 4200; i++) {
      const gx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const gy = (Math.sin(i * 78.233) * 24634.6345) % 1;
      const px = Math.abs(gx) * size;
      const py = Math.abs(gy) * size;
      const bright = i % 3 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.16)';
      ctx.fillStyle = bright;
      ctx.fillRect(px, py, 2.2, 2.2);
      rctx.fillStyle = i % 2 === 0 ? '#dcdcdc' : '#bdbdbd';
      rctx.fillRect(px, py, 2.5, 2.5);
    }
  } else if (theme.id === 'neon_arena') {
    // Sleek composite midnight tiles + subtle cyber grid
    const cols = 20;
    const rows = 20;
    const cw = size / cols;
    const ch = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = palette.plankColors[(r + c) % palette.plankColors.length];
        ctx.fillRect(c * cw, r * ch, cw + 0.5, ch + 0.5);
        const rVal = 48 + ((r * 7 + c * 11) % 24);
        rctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rctx.fillRect(c * cw, r * ch, cw + 0.5, ch + 0.5);
      }
    }
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i <= cols; i++) {
      ctx.beginPath();
      ctx.moveTo(i * cw, 0);
      ctx.lineTo(i * cw, size);
      ctx.stroke();
    }
    for (let j = 0; j <= rows; j++) {
      ctx.beginPath();
      ctx.moveTo(0, j * ch);
      ctx.lineTo(size, j * ch);
      ctx.stroke();
    }
  } else {
    // Varnished maple / championship espresso hardwood planks
    const plankCols = 28;
    const pw = size / plankCols;
    const segRows = 10;
    const sh = size / segRows;
    for (let col = 0; col < plankCols; col++) {
      const stagger = ((col * 37) % 10) * 0.1 * sh;
      for (let row = -1; row <= segRows; row++) {
        const py = row * sh + stagger;
        const cIdx = (col * 3 + Math.abs(row)) % palette.plankColors.length;
        ctx.fillStyle = palette.plankColors[cIdx];
        ctx.fillRect(col * pw, py, pw + 0.6, sh + 0.6);

        // Wood grain streaks
        ctx.fillStyle = 'rgba(255, 240, 210, 0.045)';
        ctx.fillRect(col * pw + pw * 0.22, py + 2, pw * 0.16, sh - 4);
        ctx.fillStyle = 'rgba(20, 10, 4, 0.07)';
        ctx.fillRect(col * pw + pw * 0.64, py + 2, pw * 0.12, sh - 4);

        // Subtle plank seam
        ctx.strokeStyle = 'rgba(18, 10, 4, 0.24)';
        ctx.lineWidth = 1;
        ctx.strokeRect(col * pw, py, pw, sh);

        // Varnish roughness variation per plank
        const rBase = theme.id === 'championship_gold' ? 44 : 52;
        const rShade = rBase + ((col * 13 + Math.abs(row) * 7) % 28);
        rctx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
        rctx.fillRect(col * pw, py, pw + 0.6, sh + 0.6);
      }
    }
  }

  // Painted Key / Lane (X: -8..8, Y: BASELINE_Y..14.8)
  const keyX0 = toPxX(-8);
  const keyX1 = toPxX(8);
  const keyYTop = toPxY(14.8);
  const keyYBot = toPxY(BASELINE_Y);
  ctx.fillStyle = palette.paint;
  ctx.fillRect(keyX0, keyYTop, keyX1 - keyX0, keyYBot - keyYTop);
  rctx.fillStyle = theme.id === 'street_asphalt' ? '#bcbcbc' : '#3d3d3d';
  rctx.fillRect(keyX0, keyYTop, keyX1 - keyX0, keyYBot - keyYTop);

  // Subtle court center key logo ring
  ctx.save();
  if (palette.lineGlow) {
    ctx.shadowColor = palette.threeArcColor;
    ctx.shadowBlur = 14;
  }

  // Boundary & Key Lines
  ctx.strokeStyle = palette.lineColor;
  ctx.lineWidth = 5;
  ctx.strokeRect(
    toPxX(-24.8),
    toPxY(42.65),
    toPxX(24.8) - toPxX(-24.8),
    toPxY(-4.1) - toPxY(42.65)
  );

  ctx.lineWidth = 4.5;
  ctx.strokeRect(keyX0, keyYTop, keyX1 - keyX0, keyYBot - keyYTop);

  // Free throw circle (centered at X=0, Y=14.8, R=6 ft)
  const ftCx = toPxX(0);
  const ftCy = toPxY(14.8);
  const ftRx = (6 / COURT_WORLD_WIDTH) * size;
  const ftRy = (6 / COURT_WORLD_LENGTH) * size;
  ctx.beginPath();
  ctx.ellipse(ftCx, ftCy, ftRx, ftRy, 0, Math.PI, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.ellipse(ftCx, ftCy, ftRx, ftRy, 0, 0, Math.PI);
  ctx.stroke();
  ctx.restore();

  // Half-court center jump circle arc (curving onto active half-court from y = 42.8)
  const halfCx = toPxX(0);
  const halfCy = toPxY(42.8);
  ctx.beginPath();
  ctx.ellipse(halfCx, halfCy, ftRx, ftRy, 0, 0, Math.PI);
  ctx.stroke();

  // Restricted arc (R=4 ft around hoop X=0, Y=0)
  const hoopPxX = toPxX(0);
  const hoopPxY = toPxY(0);
  const restRx = (4 / COURT_WORLD_WIDTH) * size;
  const restRy = (4 / COURT_WORLD_LENGTH) * size;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(hoopPxX, hoopPxY, restRx, restRy, 0, Math.PI, Math.PI * 2);
  ctx.stroke();

  // 3-Point Arc + Corner lines (23.75 ft arc, 22 ft corners)
  const cornerAngle = Math.acos(22 / 23.75);
  const cornerJoinY = Math.sin(cornerAngle) * 23.75;
  const threeRx = (23.75 / COURT_WORLD_WIDTH) * size;
  const threeRy = (23.75 / COURT_WORLD_LENGTH) * size;

  ctx.strokeStyle = palette.threeArcColor;
  ctx.lineWidth = 6.2;
  ctx.beginPath();
  ctx.moveTo(toPxX(-22), toPxY(BASELINE_Y));
  ctx.lineTo(toPxX(-22), toPxY(cornerJoinY));
  const arcSteps = 48;
  for (let i = 0; i <= arcSteps; i++) {
    const a = Math.PI - cornerAngle - (i / arcSteps) * (Math.PI - 2 * cornerAngle);
    ctx.lineTo(
      hoopPxX + Math.cos(a) * threeRx,
      hoopPxY - Math.sin(a) * threeRy
    );
  }
  ctx.lineTo(toPxX(22), toPxY(cornerJoinY));
  ctx.lineTo(toPxX(22), toPxY(BASELINE_Y));
  ctx.stroke();
  ctx.restore();

  // Apron texture
  actx.fillStyle = palette.apron;
  actx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 650; i++) {
    const ax = Math.abs(Math.sin(i * 19.3) * 9812.1) % 1;
    const ay = Math.abs(Math.cos(i * 41.7) * 5412.7) % 1;
    actx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.08)';
    actx.fillRect(ax * 256, ay * 256, 3, 3);
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = maxAnisotropy;
  colorMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.needsUpdate = true;

  const apronMap = new THREE.CanvasTexture(apronCanvas);
  apronMap.colorSpace = THREE.SRGBColorSpace;
  apronMap.wrapS = THREE.RepeatWrapping;
  apronMap.wrapT = THREE.RepeatWrapping;
  apronMap.repeat.set(6, 6);
  apronMap.anisotropy = maxAnisotropy;
  apronMap.needsUpdate = true;

  const set: CourtTextureSet = { colorMap, roughnessMap, apronMap };
  courtTextureCache.set(theme.id, set);
  return set;
}

export function getBasketballTextures(
  ballSkin: BallSkinId,
  isMoney: boolean,
  isRemote: boolean,
  maxAnisotropy: number
): BallTextureSet {
  const key = `${ballSkin}_${isMoney ? 'M' : 'R'}_${isRemote ? 'G' : 'L'}`;
  const cached = ballTextureCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 256;
  const [colorCanvas, ctx] = createCanvas(w, h);
  const [bumpCanvas, bctx] = createCanvas(w, h);

  const skinCfg = getBallSkinConfig(ballSkin);

  if (isRemote) {
    ctx.fillStyle = '#3B82F6';
    ctx.fillRect(0, 0, w, h);
  } else if (isMoney && ballSkin === 'classic_leather') {
    // Classic red-white-blue / gold ABA money ball panels across circumference
    ctx.fillStyle = '#B45309';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, w * 0.33, h);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillRect(w * 0.33, 0, w * 0.34, h);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(w * 0.67, 0, w * 0.33, h);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, skinCfg.palette.shellStops[0]);
    grad.addColorStop(0.35, skinCfg.palette.shellStops[1]);
    grad.addColorStop(0.75, skinCfg.palette.shellStops[2]);
    grad.addColorStop(1, skinCfg.palette.shellStops[3]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (isMoney) {
      // Gold alternating money panels on custom skins
      ctx.fillStyle =
        ballSkin === 'electric'
          ? 'rgba(254, 240, 138, 0.88)'
          : 'rgba(248, 250, 252, 0.78)';
      ctx.fillRect(w * 0.14, 0, w * 0.22, h);
      ctx.fillStyle =
        ballSkin === 'fireball'
          ? 'rgba(245, 158, 11, 0.85)'
          : 'rgba(250, 204, 21, 0.82)';
      ctx.fillRect(w * 0.64, 0, w * 0.22, h);
    }
  }

  // Pebbled leather grain on both color and bump map
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 3200; i++) {
    const px = Math.abs(Math.sin(i * 23.17) * 43758.5) % 1;
    const py = Math.abs(Math.cos(i * 91.37) * 19371.2) % 1;
    const x = px * w;
    const y = py * h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(x, y, 2, 2);
    bctx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#585858';
    bctx.fillRect(x, y, 2.2, 2.2);
  }

  // Basketball rib channels (equator + vertical meridian + curved side ribs)
  const seamStroke = isRemote ? 'rgba(15, 23, 42, 0.7)' : skinCfg.palette.seamColor;
  ctx.strokeStyle = seamStroke;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';

  bctx.strokeStyle = '#202020';
  bctx.lineWidth = 8;

  const drawChannel = (drawFn: (c: CanvasRenderingContext2D) => void) => {
    drawFn(ctx);
    drawFn(bctx);
  };

  // Equator seam
  drawChannel((c) => {
    c.beginPath();
    c.moveTo(0, h * 0.5);
    c.lineTo(w, h * 0.5);
    c.stroke();
  });

  // Orthogonal meridian seams
  drawChannel((c) => {
    c.beginPath();
    c.moveTo(w * 0.25, 0);
    c.lineTo(w * 0.25, h);
    c.moveTo(w * 0.75, 0);
    c.lineTo(w * 0.75, h);
    c.stroke();
  });

  // Classic curved side seams
  drawChannel((c) => {
    c.beginPath();
    c.moveTo(0, h * 0.16);
    c.bezierCurveTo(w * 0.18, h * 0.34, w * 0.32, h * 0.34, w * 0.5, h * 0.16);
    c.bezierCurveTo(w * 0.68, h * 0.34, w * 0.82, h * 0.34, w, h * 0.16);
    c.stroke();

    c.beginPath();
    c.moveTo(0, h * 0.84);
    c.bezierCurveTo(w * 0.18, h * 0.66, w * 0.32, h * 0.66, w * 0.5, h * 0.84);
    c.bezierCurveTo(w * 0.68, h * 0.66, w * 0.82, h * 0.66, w, h * 0.84);
    c.stroke();
  });

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.anisotropy = maxAnisotropy;
  colorMap.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.needsUpdate = true;

  const set: BallTextureSet = { colorMap, bumpMap };
  ballTextureCache.set(key, set);
  return set;
}

export function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedContactShadowTex) return sharedContactShadowTex;
  const [canvas, ctx] = createCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(3, 5, 9, 0.82)');
  grad.addColorStop(0.55, 'rgba(3, 5, 9, 0.42)');
  grad.addColorStop(1, 'rgba(3, 5, 9, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  sharedContactShadowTex = tex;
  return tex;
}

export function getJerseyTexture(
  accentHex: string,
  isGhost: boolean,
  maxAnisotropy: number,
  jerseyNumber = '3',
  jerseyName = 'METRO'
): THREE.CanvasTexture {
  const cleanNum = (jerseyNumber || '3').replace(/\D/g, '').slice(0, 2) || '3';
  const cleanName =
    (jerseyName || 'METRO')
      .trim()
      .replace(/^@/, '')
      .toUpperCase()
      .replace(/[^A-Z0-9 _.-]/g, '')
      .slice(0, 14) || 'METRO';
  const key = `${accentHex}_${isGhost ? 'G' : 'L'}_${cleanNum}_${cleanName}`;
  const cached = jerseyTextureCache.get(key);
  if (cached) return cached;

  // Cap cache to avoid holding stale textures during live typing
  if (jerseyTextureCache.size >= 24) {
    const oldestKey = jerseyTextureCache.keys().next().value;
    if (oldestKey) {
      jerseyTextureCache.get(oldestKey)?.dispose();
      jerseyTextureCache.delete(oldestKey);
    }
  }

  const S = 512;
  const [canvas, ctx] = createCanvas(S, S);
  ctx.fillStyle = isGhost ? '#1E3A8A' : '#111827';
  ctx.fillRect(0, 0, S, S);

  // Subtle shoulder yoke gradient & breathable mesh weave
  const yokeGrad = ctx.createLinearGradient(0, 0, 0, S);
  yokeGrad.addColorStop(0, isGhost ? 'rgba(59, 130, 246, 0.28)' : 'rgba(30, 41, 59, 0.72)');
  yokeGrad.addColorStop(0.28, 'rgba(0, 0, 0, 0)');
  yokeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
  ctx.fillStyle = yokeGrad;
  ctx.fillRect(0, 0, S, S);

  ctx.fillStyle = isGhost ? 'rgba(147, 197, 253, 0.08)' : 'rgba(255, 255, 255, 0.045)';
  for (let y = 6; y < S; y += 8) {
    const xOff = y % 16 === 6 ? 0 : 4;
    for (let x = xOff; x < S; x += 8) {
      ctx.fillRect(x, y, 2.5, 2.5);
    }
  }

  // Tailored side jersey accent stripes aligned to left (x=0 / 512) and right (x=256) underarm panels
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 16, S);
  ctx.fillRect(240, 0, 32, S);
  ctx.fillRect(496, 0, 16, S);

  // Crisp contrast piping bordering side panels
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(16, 0, 4, S);
  ctx.fillRect(236, 0, 4, S);
  ctx.fillRect(272, 0, 4, S);
  ctx.fillRect(492, 0, 4, S);

  // Collar yoke & lower hem trim bands
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 38, S, 8);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 472, S, 22);

  // V-neck front chest trim accent centered at u=0.75 (x=384)
  ctx.strokeStyle = '#F8FAFC';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(346, 40);
  ctx.lineTo(384, 102);
  ctx.lineTo(422, 40);
  ctx.stroke();

  // Front chest bar
  ctx.fillStyle = accentHex;
  ctx.fillRect(344, 134, 80, 10);

  // Back Nameplate right on top of the jersey number (u=0.25, x=128)
  const nameLen = cleanName.length;
  const fontSize = nameLen <= 6 ? 34 : nameLen <= 9 ? 30 : nameLen <= 12 ? 26 : 23;
  const baseScaleX = nameLen <= 6 ? 0.78 : nameLen <= 9 ? 0.7 : 0.62;
  ctx.save();
  ctx.font = `900 ${fontSize}px "Space Mono", "Inter", system-ui, sans-serif`;
  const measuredW = ctx.measureText(cleanName).width * baseScaleX;
  const maxNameplateW = 148;
  const fitScaleX = measuredW > maxNameplateW ? baseScaleX * (maxNameplateW / measuredW) : baseScaleX;
  ctx.translate(128, 128);
  ctx.scale(fitScaleX, 1.0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4.5;
  ctx.strokeText(cleanName, 0, 0);
  ctx.fillStyle = '#F8FAFC';
  ctx.fillText(cleanName, 0, 0);
  ctx.restore();

  // Back (u=0.25, x=128) & Front (u=0.75, x=384) tall athletic block jersey number
  const isTwoDigit = cleanNum.length >= 2;
  const drawBlockNumber = (cx: number, cy: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(isTwoDigit ? 0.5 : 0.58, 1.0);
    ctx.font = `900 ${isTwoDigit ? 182 : 208}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 10;
    ctx.strokeText(cleanNum, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(cleanNum, 0, 0);
    ctx.restore();
  };
  drawBlockNumber(128, 286);
  drawBlockNumber(384, 286);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;

  jerseyTextureCache.set(key, tex);
  return tex;
}

export function getShortsTexture(
  accentHex: string,
  isGhost: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const key = `${accentHex}_${isGhost ? 'G' : 'L'}`;
  const cached = shortsTextureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(256, 256);
  ctx.fillStyle = isGhost ? '#1D4ED8' : '#0F172A';
  ctx.fillRect(0, 0, 256, 256);

  // Breathable mesh knit dots
  ctx.fillStyle = isGhost ? 'rgba(147, 197, 253, 0.08)' : 'rgba(255, 255, 255, 0.04)';
  for (let y = 4; y < 256; y += 6) {
    const xOff = y % 12 === 4 ? 0 : 3;
    for (let x = xOff; x < 256; x += 6) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Tailored outer & inner leg accent panels (aligned to u=0/1 & u=0.5)
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 8, 246);
  ctx.fillRect(119, 0, 18, 246);
  ctx.fillRect(248, 0, 8, 246);

  // Crisp subtle white piping borders
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(8, 0, 2, 246);
  ctx.fillRect(117, 0, 2, 246);
  ctx.fillRect(137, 0, 2, 246);
  ctx.fillRect(246, 0, 2, 246);

  // Clean low-profile bottom hem trim band
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 242, 256, 3);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 245, 256, 11);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;

  shortsTextureCache.set(key, tex);
  return tex;
}

export function getSockTexture(
  accentHex: string,
  isGhost: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const key = `${accentHex}_${isGhost ? 'G' : 'L'}`;
  const cached = sockTextureCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createCanvas(128, 128);
  ctx.fillStyle = isGhost ? '#93C5FD' : '#F8FAFC';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle ribbed knit texture
  ctx.fillStyle = isGhost ? 'rgba(30, 58, 138, 0.12)' : 'rgba(15, 23, 42, 0.08)';
  for (let x = 0; x < 128; x += 6) {
    ctx.fillRect(x, 0, 2, 128);
  }

  // Twin varsity top cuff stripes
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 14, 128, 10);
  ctx.fillRect(0, 32, 128, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;

  sockTextureCache.set(key, tex);
  return tex;
}

export function disposeAllProceduralTextures(): void {
  courtTextureCache.forEach((set) => {
    set.colorMap.dispose();
    set.roughnessMap.dispose();
    set.apronMap.dispose();
  });
  courtTextureCache.clear();

  ballTextureCache.forEach((set) => {
    set.colorMap.dispose();
    set.bumpMap.dispose();
  });
  ballTextureCache.clear();

  jerseyTextureCache.forEach((t) => t.dispose());
  jerseyTextureCache.clear();

  shortsTextureCache.forEach((t) => t.dispose());
  shortsTextureCache.clear();

  sockTextureCache.forEach((t) => t.dispose());
  sockTextureCache.clear();

  if (sharedContactShadowTex) {
    sharedContactShadowTex.dispose();
    sharedContactShadowTex = null;
  }
}

export const RACK_MAX_BALLS = BALLS_PER_RACK;
