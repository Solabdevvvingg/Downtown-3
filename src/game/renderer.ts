import {
  BACKBOARD_BOTTOM_Z,
  BACKBOARD_TOP_Z,
  BACKBOARD_WIDTH,
  BACKBOARD_Y,
  BALL_RADIUS,
  BASELINE_Y,
  getRackBallCount,
  getSlotIndex,
  HOOP_POS,
  METER_PERFECT_CENTER,
  RACK_CONFIGS,
  RIM_RADIUS,
  STAMINA_EXHAUSTED_THRESHOLD,
  STAMINA_LOW_THRESHOLD,
} from './constants';
import { getBallSkinConfig } from './ballSkins';
import { CourtThemeConfig, getCourtThemeConfig } from './courts';
import { computeDribbleMotion, smoothstep01 } from './dribbleMotion';
import {
  buildCameraBasis,
  CameraRig,
  drawWorldPolygon,
  drawWorldPolyline,
  projectPoint,
} from './projection';
import {
  ActiveBall,
  AvatarCustomisation,
  BallSkinId,
  BallSlotRecord,
  CelebrationPoseId,
  CourtThemeId,
  DifficultyTier,
  Flashbulb,
  FloatingCallout,
  GameMode,
  GamePhase,
  OpponentGhostState,
  Particle,
  ProjectedPoint,
  ShooterAnimState,
  ShotTrajectoryArc,
  Vec3,
} from './types';

export interface RenderState {
  mode: GameMode;
  phase: GamePhase;
  camera: CameraRig;
  hoopPos: Vec3;
  shooterPos: Vec3;
  shooterZ: number;
  shooterFacing: { x: number; y: number };
  runPhase: number;
  runBlend?: number;
  isMovingToRack: boolean;
  shooterAnimState?: ShooterAnimState;
  dribbleBlend?: number;
  gatherAmount: number;
  followThroughAmount: number;
  landingSquat?: number;
  ballPickupBlend?: number;
  isHoldingShot: boolean;
  meterValue: number;
  meterFeedbackTimer: number;
  lastReleaseMeter: number;
  lastReleaseLabel: string | null;
  lastReleaseColor: string;
  difficulty: DifficultyTier;
  streak: number;
  multiplier: number;
  currentRack: number;
  currentBall: number;
  moneyRack: number;
  ballsRecord: BallSlotRecord[];
  activeBalls: ActiveBall[];
  opponentGhost: OpponentGhostState | null;
  particles: Particle[];
  callouts: FloatingCallout[];
  flashbulbs: Flashbulb[];
  netWhip: number;
  netWhipPhase: number;
  rimShake: number;
  screenShake: number;
  clockTime: number;
  timeLeft: number;
  hasShotAnyBall: boolean;
  shooterName?: string;
  shooterLabelAlpha: number;
  crowdHypeTimer?: number;
  crowdHypeDuration?: number;
  stamina: number;
  courtTheme: CourtThemeId;
  ballSkin?: BallSkinId;
  hideShotMeter?: boolean;
  sessionBestScore?: number;
  sessionBestStreak?: number;
  lastShotTrajectory?: ShotTrajectoryArc | null;
  celebrationPose?: CelebrationPoseId | null;
  celebrationProgress?: number;
  celebrationStrength?: number;
  avatarCustomisation?: AvatarCustomisation;
  isMobilePerf?: boolean;
}

export function renderArena(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState
): void {
  ctx.save();

  const exhaustion =
    state.phase === 'PLAYING' && state.stamina < STAMINA_EXHAUSTED_THRESHOLD
      ? Math.max(
          0,
          Math.min(1, (STAMINA_EXHAUSTED_THRESHOLD - state.stamina) / STAMINA_EXHAUSTED_THRESHOLD)
        )
      : 0;

  // Apply decaying impact camera shake + subtle exhaustion tremor below 20% stamina
  let shakeX = 0;
  let shakeY = 0;
  if (state.screenShake > 0.01) {
    shakeX += (Math.random() - 0.5) * state.screenShake * 10;
    shakeY += (Math.random() - 0.5) * state.screenShake * 8;
  }
  if (exhaustion > 0.01) {
    const tremor = 0.35 + exhaustion * 0.65;
    shakeX +=
      (Math.sin(state.clockTime * 19.3) * 1.45 + Math.cos(state.clockTime * 31.7) * 0.75) *
      tremor;
    shakeY +=
      (Math.cos(state.clockTime * 16.7) * 1.15 + Math.sin(state.clockTime * 27.1) * 0.65) *
      tremor;
  }
  if (Math.abs(shakeX) > 0.01 || Math.abs(shakeY) > 0.01) {
    ctx.translate(shakeX, shakeY);
  }

  const theme = getCourtThemeConfig(state.courtTheme);

  // 1. Arena Dark Backdrop & Crowd Bowl
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, theme.palette.bgStops[0]);
  bgGrad.addColorStop(0.45, theme.palette.bgStops[1]);
  bgGrad.addColorStop(1, theme.palette.bgStops[2]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const hypeBurst =
    state.crowdHypeTimer && state.crowdHypeDuration && state.crowdHypeTimer > 0
      ? Math.sin((state.crowdHypeTimer / state.crowdHypeDuration) * Math.PI)
      : 0;

  // Dynamic arena lighting: smoothly dim stadium lights during final 10 seconds (timed modes only)
  const isClockActive =
    state.mode !== 'HEAT_CHECK' &&
    state.mode !== 'PRACTICE' &&
    state.mode !== 'FAST_BREAK';
  const rawClutch =
    isClockActive && (state.phase === 'PLAYING' || state.phase === 'PAUSED')
      ? Math.max(0, Math.min(1, (10.0 - state.timeLeft) / 10.0))
      : 0;
  const dimFactor = Math.pow(rawClutch, 0.85);

  drawArenaSpotlights(
    ctx,
    width,
    height,
    state.streak,
    hypeBurst,
    state.clockTime,
    dimFactor,
    isClockActive && state.phase === 'PLAYING' ? state.timeLeft : 60,
    theme
  );
  drawArenaCrowd(
    ctx,
    width,
    height,
    state.flashbulbs,
    state.clockTime,
    state.streak,
    hypeBurst,
    theme,
    Boolean(state.isMobilePerf)
  );

  if (dimFactor > 0.01) {
    ctx.fillStyle = `rgba(4, 6, 12, ${(dimFactor * 0.48).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height * 0.46);
  }

  // 2. Build 3D->2D camera basis
  const basis = buildCameraBasis(state.camera, width, height);

  // 3. Draw Court Surface & Markings
  drawCourtFloor(ctx, basis, theme, Boolean(state.isMobilePerf));

  // In Heat Check mode, draw subtle court floor beacon under the relocated hoop for spatial clarity
  if (state.mode === 'HEAT_CHECK') {
    const shiftDist = Math.hypot(state.hoopPos.x - HOOP_POS.x, state.hoopPos.y - HOOP_POS.y);
    if (shiftDist > 0.15 || Math.abs(state.hoopPos.z - HOOP_POS.z) > 0.1) {
      const floorRingPts: Vec3[] = [];
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        floorRingPts.push({
          x: state.hoopPos.x + Math.cos(a) * 1.15,
          y: state.hoopPos.y + Math.sin(a) * 1.15,
          z: 0.03,
        });
      }
      drawWorldPolyline(ctx, basis, floorRingPts, 'rgba(245, 158, 11, 0.42)', 1.8);
    }
  }

  if (dimFactor > 0.01) {
    // Clutch spotlight vignette: darkens outer court apron while keeping hoop & shooter illuminated
    const clutchVig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.47,
      Math.min(width, height) * 0.22,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    clutchVig.addColorStop(0, 'rgba(4, 6, 12, 0)');
    clutchVig.addColorStop(0.55, `rgba(4, 6, 12, ${(dimFactor * 0.16).toFixed(3)})`);
    clutchVig.addColorStop(1, `rgba(4, 6, 12, ${(dimFactor * 0.42).toFixed(3)})`);
    ctx.fillStyle = clutchVig;
    ctx.fillRect(0, 0, width, height);
  }

  // 4. Draw Stanchion anchored dynamically to moving hoopPos
  drawStanchion(ctx, basis, state.hoopPos, theme);

  // 5. Collect depth-sorted elements
  const drawables: { depth: number; draw: () => void }[] = [];

  for (let r = 0; r < RACK_CONFIGS.length; r++) {
    const rack = RACK_CONFIGS[r];
    const rackWorldPos: Vec3 = {
      x: rack.x + rack.rackOffsetX,
      y: rack.y + rack.rackOffsetY,
      z: 0,
    };
    const p = projectPoint(basis, rackWorldPos);
    if (p.visible) {
      drawables.push({
        depth: p.depth,
        draw: () => drawBallRack(ctx, basis, r, state, theme),
      });
    }
  }

  // Opponent Ghost Shooter (in PVP)
  if (state.opponentGhost && state.opponentGhost.active) {
    const gPos = state.opponentGhost.pos;
    const gp = projectPoint(basis, { x: gPos.x, y: gPos.y, z: 0 });
    if (gp.visible) {
      drawables.push({
        depth: gp.depth + 0.05,
        draw: () =>
          drawOpponentGhost(
            ctx,
            basis,
            state.opponentGhost!,
            state.clockTime,
            Boolean(state.isMobilePerf)
          ),
      });
    }
  }

  // Local Shooter
  const shooterProj = projectPoint(basis, {
    x: state.shooterPos.x,
    y: state.shooterPos.y,
    z: 0,
  });
  if (shooterProj.visible) {
    drawables.push({
      depth: shooterProj.depth,
      draw: () => drawShooter(ctx, basis, state),
    });
  }

  // Hoop & Backboard depth anchor
  const hoopProj = projectPoint(basis, state.hoopPos);
  const backboardDepth = hoopProj.visible ? hoopProj.depth + 1.35 : Number.POSITIVE_INFINITY;
  if (hoopProj.visible) {
    drawables.push({
      depth: backboardDepth,
      draw: () => drawBackboard(ctx, basis, state.hoopPos, state.mode === 'HEAT_CHECK', theme),
    });
    drawables.push({
      depth: hoopProj.depth + 0.15,
      draw: () => drawHoopAndNet(ctx, basis, state, 'back', theme),
    });
    drawables.push({
      depth: hoopProj.depth - 0.15,
      draw: () => drawHoopAndNet(ctx, basis, state, 'front', theme),
    });
  }

  // Hoop & Score Callouts (Swish, Money Ball, Buzzer Beater, etc.) positioned above & behind the backboard plane
  for (const c of state.callouts) {
    if (!c.behindBackboard) continue;
    const progress = 1 - c.life / c.maxLife;
    const cp = projectPoint(basis, {
      x: c.worldPos.x,
      y: c.worldPos.y,
      z: c.worldPos.z + progress * 1.25,
    });
    if (cp.visible) {
      drawables.push({
        depth: hoopProj.visible ? Math.max(cp.depth, backboardDepth + 0.35) : cp.depth,
        draw: () =>
          drawBackgroundCallout(
            ctx,
            basis,
            width,
            height,
            state.hoopPos,
            c,
            Boolean(state.isMobilePerf)
          ),
      });
    }
  }

  // Active balls in flight
  for (const ball of state.activeBalls) {
    const bp = projectPoint(basis, ball.pos);
    if (bp.visible) {
      drawables.push({
        depth: bp.depth,
        draw: () =>
          drawActiveBall(
            ctx,
            basis,
            ball,
            state.streak,
            state.clockTime,
            state.ballSkin,
            Boolean(state.isMobilePerf)
          ),
      });
    }
  }

  // Trail particles depth-sorted with scene geometry so arcs sit naturally behind foreground shooter & ball
  for (const pt of state.particles) {
    if (!pt.isTrail) continue;
    const pp = projectPoint(basis, { x: pt.x, y: pt.y, z: pt.z });
    if (pp.visible) {
      drawables.push({
        depth: pp.depth + 0.25,
        draw: () => drawTrailParticle(ctx, pp.x, pp.y, pp.scale, pt),
      });
    }
  }

  // Last shot dotted trajectory arc (optional training aid toggled from Pause Menu)
  if (state.lastShotTrajectory && state.lastShotTrajectory.points.length >= 2) {
    collectShotTrajectoryDrawables(ctx, basis, state.lastShotTrajectory, drawables);
  }

  drawables.sort((a, b) => b.depth - a.depth);
  for (const item of drawables) {
    item.draw();
  }

  // 6. Burst Particles (rim/swish sparks)
  drawParticles(ctx, basis, state.particles);

  // 6b. Subtle peripheral exhaustion vignette when stamina < 20%
  if (exhaustion > 0.01) {
    const pulse = 0.78 + 0.22 * Math.sin(state.clockTime * 5.2);
    const edgeAlpha = (0.14 + exhaustion * 0.24) * pulse;
    const exhVig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.28,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    exhVig.addColorStop(0, 'rgba(18, 6, 10, 0)');
    exhVig.addColorStop(0.68, `rgba(48, 10, 14, ${(edgeAlpha * 0.38).toFixed(3)})`);
    exhVig.addColorStop(1, `rgba(127, 29, 29, ${edgeAlpha.toFixed(3)})`);
    ctx.fillStyle = exhVig;
    ctx.fillRect(-12, -12, width + 24, height + 24);
  }

  // 7. Shot Timing Arc Meter
  if (state.phase === 'PLAYING' && !state.hideShotMeter) {
    drawShotMeter(ctx, basis, width, height, state);
  }

  // 8. Foreground Floating Callouts (shooter-side cues like Second Wind / Difficulty)
  drawCallouts(
    ctx,
    basis,
    width,
    height,
    state.callouts.filter((c) => !c.behindBackboard),
    Boolean(state.isMobilePerf)
  );

  ctx.restore();
}

export function renderArenaHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState,
  shakeOffset?: { shakePxX: number; shakePxY: number }
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.save();

  if (
    shakeOffset &&
    (Math.abs(shakeOffset.shakePxX) > 0.01 || Math.abs(shakeOffset.shakePxY) > 0.01)
  ) {
    ctx.translate(shakeOffset.shakePxX, shakeOffset.shakePxY);
  }

  const basis = buildCameraBasis(state.camera, width, height);
  const exhaustion =
    state.phase === 'PLAYING' && state.stamina < STAMINA_EXHAUSTED_THRESHOLD
      ? Math.max(
          0,
          Math.min(1, (STAMINA_EXHAUSTED_THRESHOLD - state.stamina) / STAMINA_EXHAUSTED_THRESHOLD)
        )
      : 0;

  // Backboard / Hoop score callouts
  for (const c of state.callouts) {
    if (!c.behindBackboard) continue;
    drawBackgroundCallout(
      ctx,
      basis,
      width,
      height,
      state.hoopPos,
      c,
      Boolean(state.isMobilePerf)
    );
  }

  // Light peripheral exhaustion pulse on 2D layer (main court vignette renders underneath canvas)
  if (exhaustion > 0.01) {
    const pulse = 0.78 + 0.22 * Math.sin(state.clockTime * 5.2);
    const edgeAlpha = (0.07 + exhaustion * 0.13) * pulse;
    const exhVig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.34,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.74
    );
    exhVig.addColorStop(0, 'rgba(18, 6, 10, 0)');
    exhVig.addColorStop(0.72, `rgba(48, 10, 14, ${(edgeAlpha * 0.35).toFixed(3)})`);
    exhVig.addColorStop(1, `rgba(127, 29, 29, ${edgeAlpha.toFixed(3)})`);
    ctx.fillStyle = exhVig;
    ctx.fillRect(-12, -12, width + 24, height + 24);
  }

  // Shot Timing Arc Meter
  if (state.phase === 'PLAYING' && !state.hideShotMeter) {
    drawShotMeter(ctx, basis, width, height, state);
  }

  // Foreground Callouts
  drawCallouts(
    ctx,
    basis,
    width,
    height,
    state.callouts.filter((c) => !c.behindBackboard),
    Boolean(state.isMobilePerf)
  );

  ctx.restore();
}

function drawArenaSpotlights(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  streak: number,
  hypeBurst: number,
  clockTime: number,
  dimFactor: number,
  timeLeft: number,
  theme: CourtThemeConfig
): void {
  ctx.save();
  const sweep = hypeBurst > 0.02 ? Math.sin(clockTime * 4.5) * width * 0.06 * hypeBurst : 0;
  const sideScale = Math.max(0.28, 1 - dimFactor * 0.65);
  const centerBoost = 1 + dimFactor * 0.55;
  const beams = [
    { x0: width * 0.22, x1: width * 0.36 + sweep, w: width * 0.24, mult: sideScale, isSec: true },
    { x0: width * 0.5, x1: width * 0.5 - sweep * 0.6, w: width * (0.32 - dimFactor * 0.07), mult: centerBoost, isSec: false },
    { x0: width * 0.78, x1: width * 0.64 + sweep, w: width * 0.24, mult: sideScale, isSec: true },
  ];
  const baseAlpha = (streak >= 3 ? 0.095 : 0.06) + hypeBurst * 0.09;
  const finalUrgent = timeLeft <= 5.0 ? Math.max(0, Math.min(1, (5.0 - timeLeft) / 5.0)) : 0;
  const clutchR = Math.round(245 + (239 - 245) * finalUrgent);
  const clutchG = Math.round(158 + (68 - 158) * finalUrgent);
  const clutchB = Math.round(11 + (68 - 11) * finalUrgent);
  for (const b of beams) {
    const warmAlpha = baseAlpha * b.mult;
    const rawRgb = b.isSec ? theme.palette.spotlightSecondary : theme.palette.spotlightPrimary;
    let rgb = rawRgb;
    if (dimFactor > 0.02) {
      const [br, bg, bb] = rawRgb.split(',').map((v) => Number(v.trim()));
      const blend = b.isSec ? dimFactor * 0.65 : dimFactor * 0.9;
      rgb = `${Math.round(br + (clutchR - br) * blend)}, ${Math.round(bg + (clutchG - bg) * blend)}, ${Math.round(bb + (clutchB - bb) * blend)}`;
    }
    const grad = ctx.createLinearGradient(b.x0, 0, b.x1, height * 0.8);
    grad.addColorStop(
      0,
      hypeBurst > 0.05
        ? `rgba(253, 212, 118, ${warmAlpha})`
        : `rgba(${rgb}, ${warmAlpha})`
    );
    grad.addColorStop(0.7, `rgba(${rgb}, ${(0.015 + hypeBurst * 0.035) * b.mult})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(b.x0 - b.w * 0.16, 0);
    ctx.lineTo(b.x0 + b.w * 0.16, 0);
    ctx.lineTo(b.x1 + b.w * 0.65, height * 0.85);
    ctx.lineTo(b.x1 - b.w * 0.65, height * 0.85);
    ctx.closePath();
    ctx.fill();
  }

  if (timeLeft <= 5.0 && dimFactor > 0.35) {
    const urgentPulse = 0.5 + 0.5 * Math.sin(clockTime * 7.2);
    const tensionAlpha = (0.04 + urgentPulse * 0.055) * ((5.0 - Math.max(0, timeLeft)) / 5.0);
    const rimGrad = ctx.createLinearGradient(0, 0, 0, height * 0.35);
    rimGrad.addColorStop(0, `rgba(239, 68, 68, ${tensionAlpha.toFixed(3)})`);
    rimGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, width, height * 0.35);
  }

  if (hypeBurst > 0.03) {
    const horizonGlow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.28,
      width * 0.04,
      width * 0.5,
      height * 0.28,
      width * 0.58
    );
    horizonGlow.addColorStop(0, `rgba(${theme.palette.spotlightPrimary}, ${hypeBurst * 0.22})`);
    horizonGlow.addColorStop(0.55, `rgba(${theme.palette.spotlightSecondary}, ${hypeBurst * 0.09})`);
    horizonGlow.addColorStop(1, 'rgba(249, 99, 28, 0)');
    ctx.fillStyle = horizonGlow;
    ctx.fillRect(0, 0, width, height * 0.55);
  }
  ctx.restore();
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

let crowdStaticLayerCache: { key: string; canvas: HTMLCanvasElement } | null = null;

function drawArenaCrowd(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  flashbulbs: Flashbulb[],
  clockTime: number,
  streak: number,
  hypeBurst: number,
  theme: CourtThemeConfig,
  isMobilePerf: boolean = false
): void {
  ctx.save();
  const standTop = height * 0.14;
  const standBot = height * 0.44;
  const standHeight = standBot - standTop;
  const standPixelW = Math.max(1, Math.round(width));
  const standPixelH = Math.max(1, Math.ceil(standHeight));

  if (typeof document !== 'undefined' && standPixelW > 0 && standPixelH > 0) {
    const staticKey = `${standPixelW}x${standPixelH}:${theme.id}`;
    if (!crowdStaticLayerCache || crowdStaticLayerCache.key !== staticKey) {
      const layer = document.createElement('canvas');
      layer.width = standPixelW;
      layer.height = standPixelH;
      const lctx = layer.getContext('2d');
      if (lctx) {
        lctx.fillStyle = theme.palette.standBg;
        lctx.fillRect(0, 0, standPixelW, standPixelH);

        if (theme.palette.isOutdoorFence) {
          lctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
          lctx.lineWidth = 1;
          const step = 22;
          lctx.beginPath();
          for (let x = -standHeight; x < standPixelW + standHeight; x += step) {
            lctx.moveTo(x, 0);
            lctx.lineTo(x + standHeight * 0.7, standPixelH);
            lctx.moveTo(x + standHeight * 0.7, 0);
            lctx.lineTo(x, standPixelH);
          }
          lctx.stroke();
        }
        crowdStaticLayerCache = { key: staticKey, canvas: layer };
      }
    }
    if (crowdStaticLayerCache && crowdStaticLayerCache.key === staticKey) {
      ctx.drawImage(crowdStaticLayerCache.canvas, 0, standTop);
    } else {
      ctx.fillStyle = theme.palette.standBg;
      ctx.fillRect(0, standTop, width, standHeight);
    }
  } else {
    ctx.fillStyle = theme.palette.standBg;
    ctx.fillRect(0, standTop, width, standHeight);
  }

  // Tiered bleacher risers + subtle silhouetted spectators
  const rows = isMobilePerf ? 5 : 7;
  const hype = Math.min(1.6, (streak >= 6 ? 1.0 : streak >= 3 ? 0.65 : 0.25) + hypeBurst * 0.9);
  const bobSpeed = streak >= 3 || hypeBurst > 0.1 ? 6.5 + hypeBurst * 3.5 : 2.2;

  ctx.strokeStyle =
    hypeBurst > 0.08
      ? `rgba(245, 158, 11, ${0.035 + hypeBurst * 0.12})`
      : theme.palette.standRowLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let row = 0; row < rows; row++) {
    const y = standTop + (row / rows) * standHeight;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  for (let row = 0; row < rows; row++) {
    const rowFrac = row / rows;
    const y = standTop + rowFrac * standHeight;

    const spacing = isMobilePerf
      ? Math.max(22, Math.round(20 + row * 3))
      : Math.max(16, Math.round(14 + row * 2.2));
    const headR = Math.max(2.6, 2.8 + row * (isMobilePerf ? 0.42 : 0.35));
    const shade = 18 + row * 2 + Math.round(hypeBurst * 10);
    ctx.fillStyle = `rgb(${shade}, ${shade + 6}, ${shade + 16})`;

    const offset = (row % 2) * (spacing * 0.5);
    for (let x = offset, seat = 0; x < width + spacing; x += spacing, seat++) {
      const seed = (row * 31 + seat * 17) % 13;
      const stadiumWave =
        hypeBurst > 0.05
          ? Math.max(0, Math.sin(x * 0.02 - clockTime * 11.5 - row * 0.35)) *
            hypeBurst *
            (5.5 + row * 0.5)
          : 0;
      const sway =
        Math.sin(clockTime * bobSpeed + seed * 0.7) * (1.1 + hype * 2.6) - stadiumWave;
      const sx = x + ((seed % 5) - 2) * 1.4;
      const sy = y + headR * 1.2 + sway;

      // Shoulders
      ctx.beginPath();
      ctx.ellipse(sx, sy + headR * 1.35, headR * 1.45, headR * 1.05, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Head
      ctx.beginPath();
      ctx.arc(sx, sy, headR * 0.78, 0, Math.PI * 2);
      ctx.fill();

      // Raised cheering arms on hot streaks or record-streak stadium eruptions
      const raiseArms =
        (streak >= 3 && seed % 4 === 0) ||
        (hypeBurst > 0.12 && (seed % 2 === 0 || stadiumWave > 1.8));
      if (raiseArms) {
        const armR = hypeBurst > 0.15 ? shade + 24 : shade + 4;
        const armG = hypeBurst > 0.15 ? shade + 18 : shade + 10;
        const armB = hypeBurst > 0.15 ? shade + 10 : shade + 22;
        ctx.strokeStyle = `rgb(${armR}, ${armG}, ${armB})`;
        ctx.lineWidth = Math.max(1.2, headR * 0.38);
        ctx.beginPath();
        ctx.moveTo(sx - headR * 0.9, sy + headR * 0.5);
        ctx.lineTo(sx - headR * 1.35, sy - headR * (0.95 + hype * 0.45));
        ctx.moveTo(sx + headR * 0.9, sy + headR * 0.5);
        ctx.lineTo(sx + headR * 1.35, sy - headR * (0.95 + hype * 0.45));
        ctx.stroke();
      }
    }
  }

  for (const fb of flashbulbs) {
    const t = fb.life / fb.maxLife;
    const alpha = Math.sin(t * Math.PI);
    const fx = fb.x * width;
    const fy = fb.y * height;
    const r = fb.size * (0.6 + 0.5 * (1 - t));
    const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
    grad.addColorStop(0, `rgba(255, 252, 240, ${alpha * 0.9})`);
    grad.addColorStop(0.3, `rgba(255, 230, 180, ${alpha * 0.35})`);
    grad.addColorStop(1, 'rgba(255, 230, 180, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(fx, fy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawCourtFloor(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  theme: CourtThemeConfig,
  isMobilePerf = false
): void {
  const { palette } = theme;
  drawWorldPolygon(
    ctx,
    basis,
    [
      { x: -34, y: -10, z: 0 },
      { x: 34, y: -10, z: 0 },
      { x: 34, y: 56, z: 0 },
      { x: -34, y: 56, z: 0 },
    ],
    palette.apron
  );

  drawWorldPolygon(
    ctx,
    basis,
    [
      { x: -25, y: BASELINE_Y, z: 0 },
      { x: 25, y: BASELINE_Y, z: 0 },
      { x: 25, y: 42.8, z: 0 },
      { x: -25, y: 42.8, z: 0 },
    ],
    palette.plankColors[0]
  );

  const plankColors = palette.plankColors;
  const stripWidth = 2.5;
  for (let x = -25, idx = 0; x < 25; x += stripWidth, idx++) {
    const color = plankColors[idx % plankColors.length];
    drawWorldPolygon(
      ctx,
      basis,
      [
        { x, y: BASELINE_Y, z: 0 },
        { x: Math.min(25, x + stripWidth), y: BASELINE_Y, z: 0 },
        { x: Math.min(25, x + stripWidth), y: 42.8, z: 0 },
        { x, y: 42.8, z: 0 },
      ],
      color
    );
  }

  drawWorldPolygon(
    ctx,
    basis,
    [
      { x: -8, y: BASELINE_Y, z: 0 },
      { x: 8, y: BASELINE_Y, z: 0 },
      { x: 8, y: 14.8, z: 0 },
      { x: -8, y: 14.8, z: 0 },
    ],
    palette.paint
  );

  ctx.save();
  if (palette.lineGlow && !isMobilePerf) {
    ctx.shadowColor = palette.threeArcColor;
    ctx.shadowBlur = 10;
  }

  const ftCirclePts: Vec3[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    ftCirclePts.push({
      x: Math.cos(a) * 6,
      y: 14.8 + Math.sin(a) * 6,
      z: 0,
    });
  }
  drawWorldPolyline(ctx, basis, ftCirclePts, palette.lineColor, 2);

  // Half-court center jump circle arc (curving onto active half-court from y = 42.8)
  const centerCirclePts: Vec3[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = Math.PI + (i / 24) * Math.PI;
    centerCirclePts.push({
      x: Math.cos(a) * 6,
      y: 42.8 + Math.sin(a) * 6,
      z: 0,
    });
  }
  drawWorldPolyline(ctx, basis, centerCirclePts, palette.threeArcColor, 2.2);

  const lineColor = palette.lineColor;
  drawWorldPolyline(
    ctx,
    basis,
    [
      { x: -25, y: BASELINE_Y, z: 0 },
      { x: 25, y: BASELINE_Y, z: 0 },
      { x: 25, y: 42.8, z: 0 },
      { x: -25, y: 42.8, z: 0 },
      { x: -25, y: BASELINE_Y, z: 0 },
    ],
    lineColor,
    2.4
  );

  drawWorldPolyline(
    ctx,
    basis,
    [
      { x: -8, y: BASELINE_Y, z: 0 },
      { x: -8, y: 14.8, z: 0 },
      { x: 8, y: 14.8, z: 0 },
      { x: 8, y: BASELINE_Y, z: 0 },
    ],
    lineColor,
    2.2
  );

  const restrictedPts: Vec3[] = [];
  for (let i = 0; i <= 18; i++) {
    const a = (i / 18) * Math.PI;
    restrictedPts.push({
      x: Math.cos(a) * 4,
      y: Math.sin(a) * 4,
      z: 0,
    });
  }
  drawWorldPolyline(ctx, basis, restrictedPts, lineColor, 2);

  const threePts: Vec3[] = [];
  const cornerAngle = Math.acos(22 / 23.75);
  const cornerJoinY = Math.sin(cornerAngle) * 23.75;
  threePts.push({ x: -22, y: BASELINE_Y, z: 0 });
  threePts.push({ x: -22, y: cornerJoinY, z: 0 });

  const arcSteps = 44;
  for (let i = 0; i <= arcSteps; i++) {
    const a = Math.PI - cornerAngle - (i / arcSteps) * (Math.PI - 2 * cornerAngle);
    threePts.push({
      x: Math.cos(a) * 23.75,
      y: Math.sin(a) * 23.75,
      z: 0,
    });
  }
  threePts.push({ x: 22, y: cornerJoinY, z: 0 });
  threePts.push({ x: 22, y: BASELINE_Y, z: 0 });
  drawWorldPolyline(ctx, basis, threePts, palette.threeArcColor, 2.8);
  ctx.restore();

  for (const rack of RACK_CONFIGS) {
    const markerPts: Vec3[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      markerPts.push({
        x: rack.x + Math.cos(a) * 1.15,
        y: rack.y + Math.sin(a) * 1.15,
        z: 0,
      });
    }
    drawWorldPolyline(ctx, basis, markerPts, `${palette.accentHex}59`, 1.5);
  }
}

function drawStanchion(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  hoopPos: Vec3,
  theme: CourtThemeConfig
): void {
  const ox = hoopPos.x;
  const oy = hoopPos.y;
  const oz = hoopPos.z - HOOP_POS.z;
  const backboardY = oy + (BACKBOARD_Y - HOOP_POS.y);

  const baseBack = projectPoint(basis, { x: ox, y: backboardY - 3.6, z: 0 });
  const topPost = projectPoint(basis, { x: ox, y: backboardY - 3.6, z: 11.4 + oz });
  const armJoint = projectPoint(basis, { x: ox, y: backboardY - 0.15, z: 11.4 + oz });
  if (!baseBack.visible || !topPost.visible || !armJoint.visible) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = theme.palette.stanchionColor;
  ctx.lineWidth = Math.max(8, topPost.scale * 0.95);
  ctx.beginPath();
  ctx.moveTo(baseBack.x, baseBack.y);
  ctx.lineTo(topPost.x, topPost.y);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = Math.max(2, topPost.scale * 0.16);
  ctx.beginPath();
  ctx.moveTo(baseBack.x, baseBack.y);
  ctx.lineTo(topPost.x, topPost.y);
  ctx.lineTo(armJoint.x, armJoint.y);
  ctx.stroke();

  ctx.strokeStyle = theme.palette.stanchionColor;
  ctx.lineWidth = Math.max(6, armJoint.scale * 0.65);
  ctx.beginPath();
  ctx.moveTo(topPost.x, topPost.y);
  ctx.lineTo(armJoint.x, armJoint.y);
  ctx.stroke();
  ctx.restore();
}

function drawBackboard(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  hoopPos: Vec3,
  highlightMove = false,
  theme: CourtThemeConfig
): void {
  const ox = hoopPos.x;
  const oy = hoopPos.y + (BACKBOARD_Y - HOOP_POS.y);
  const oz = hoopPos.z - HOOP_POS.z;
  const hw = BACKBOARD_WIDTH * 0.5;
  const corners: Vec3[] = [
    { x: ox - hw, y: oy, z: BACKBOARD_BOTTOM_Z + oz },
    { x: ox + hw, y: oy, z: BACKBOARD_BOTTOM_Z + oz },
    { x: ox + hw, y: oy, z: BACKBOARD_TOP_Z + oz },
    { x: ox - hw, y: oy, z: BACKBOARD_TOP_Z + oz },
  ];

  drawWorldPolygon(
    ctx,
    basis,
    corners,
    highlightMove ? 'rgba(245, 196, 120, 0.22)' : theme.palette.backboardGlass,
    highlightMove ? 'rgba(253, 224, 150, 0.94)' : theme.palette.threeArcColor,
    2.6
  );

  // Subtle diagonal glass specular reflection streaks so objects/alerts behind the glass show clear 3D depth
  drawWorldPolygon(
    ctx,
    basis,
    [
      { x: ox - hw * 0.72, y: oy + 0.01, z: BACKBOARD_BOTTOM_Z + oz + 0.12 },
      { x: ox - hw * 0.34, y: oy + 0.01, z: BACKBOARD_BOTTOM_Z + oz + 0.12 },
      { x: ox + hw * 0.18, y: oy + 0.01, z: BACKBOARD_TOP_Z + oz - 0.12 },
      { x: ox - hw * 0.2, y: oy + 0.01, z: BACKBOARD_TOP_Z + oz - 0.12 },
    ],
    'rgba(255, 255, 255, 0.075)'
  );
  drawWorldPolygon(
    ctx,
    basis,
    [
      { x: ox + hw * 0.22, y: oy + 0.01, z: BACKBOARD_BOTTOM_Z + oz + 0.12 },
      { x: ox + hw * 0.42, y: oy + 0.01, z: BACKBOARD_BOTTOM_Z + oz + 0.12 },
      { x: ox + hw * 0.76, y: oy + 0.01, z: BACKBOARD_TOP_Z + oz - 0.12 },
      { x: ox + hw * 0.56, y: oy + 0.01, z: BACKBOARD_TOP_Z + oz - 0.12 },
    ],
    'rgba(255, 255, 255, 0.05)'
  );

  drawWorldPolyline(
    ctx,
    basis,
    [
      { x: ox - 1.0, y: oy + 0.02, z: 10.0 + oz },
      { x: ox + 1.0, y: oy + 0.02, z: 10.0 + oz },
      { x: ox + 1.0, y: oy + 0.02, z: 11.5 + oz },
      { x: ox - 1.0, y: oy + 0.02, z: 11.5 + oz },
      { x: ox - 1.0, y: oy + 0.02, z: 10.0 + oz },
    ],
    highlightMove ? 'rgba(245, 158, 11, 0.92)' : theme.palette.threeArcColor,
    2
  );
}

function drawHoopAndNet(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  state: RenderState,
  half: 'back' | 'front',
  theme: CourtThemeConfig
): void {
  const shakeOffset = state.rimShake * Math.sin(state.clockTime * 55) * 0.06;
  const hx = state.hoopPos.x;
  const hy = state.hoopPos.y;
  const hoopZ = state.hoopPos.z + shakeOffset;
  const backboardY = hy + (BACKBOARD_Y - HOOP_POS.y);

  const rimPts: Vec3[] = [];
  const startAngle = half === 'back' ? Math.PI : 0;
  const endAngle = half === 'back' ? Math.PI * 2 : Math.PI;
  const steps = 16;

  for (let i = 0; i <= steps; i++) {
    const a = startAngle + (i / steps) * (endAngle - startAngle);
    rimPts.push({
      x: hx + Math.cos(a) * RIM_RADIUS,
      y: hy + Math.sin(a) * RIM_RADIUS,
      z: hoopZ,
    });
  }

  const strands = 7;
  const whip = state.netWhip;
  const netBottomZ = hoopZ - 1.38 + whip * 0.42;
  const bottomRadius = RIM_RADIUS * (0.56 + whip * 0.34);

  for (let i = 0; i < strands; i++) {
    const t = i / strands;
    const a = startAngle + t * (endAngle - startAngle);
    const topPt: Vec3 = {
      x: hx + Math.cos(a) * RIM_RADIUS,
      y: hy + Math.sin(a) * RIM_RADIUS,
      z: hoopZ,
    };
    const midSwishX =
      hx +
      Math.cos(a + whip * 0.25 * Math.sin(state.netWhipPhase + i)) *
        (RIM_RADIUS * 0.72 + whip * 0.22);
    const midSwishY =
      hy +
      Math.sin(a + whip * 0.25 * Math.sin(state.netWhipPhase + i)) *
        (RIM_RADIUS * 0.72 + whip * 0.22);
    const midPt: Vec3 = {
      x: midSwishX,
      y: midSwishY,
      z: hoopZ - 0.68 + whip * 0.24,
    };
    const botPt: Vec3 = {
      x: hx + Math.cos(a) * bottomRadius,
      y: hy + Math.sin(a) * bottomRadius,
      z: netBottomZ,
    };
    drawWorldPolyline(
      ctx,
      basis,
      [topPt, midPt, botPt],
      half === 'front' ? theme.palette.netFront : theme.palette.netBack,
      1.6
    );
  }

  drawWorldPolyline(
    ctx,
    basis,
    rimPts,
    state.mode === 'HEAT_CHECK' ? '#F59E0B' : theme.palette.rimColor,
    4.2
  );

  if (half === 'back') {
    drawWorldPolyline(
      ctx,
      basis,
      [
        { x: hx, y: hy - RIM_RADIUS, z: hoopZ },
        { x: hx, y: backboardY, z: hoopZ },
      ],
      theme.palette.rimBraceColor,
      5
    );
  }
}

function drawBallRack(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  rackIndex: number,
  state: RenderState,
  theme: CourtThemeConfig
): void {
  const rack = RACK_CONFIGS[rackIndex];
  const rackBallCount = getRackBallCount(rackIndex);
  const isSinglePedestal = rackBallCount === 1;
  const rx = rack.x + rack.rackOffsetX;
  const ry = rack.y + rack.rackOffsetY;

  const len = Math.hypot(rack.x, rack.y) || 1;
  const tx = -rack.y / len;
  const ty = rack.x / len;

  const railHalf = isSinglePedestal ? 0.45 : 1.65;
  const pLeftBot = projectPoint(basis, { x: rx - tx * railHalf, y: ry - ty * railHalf, z: 0 });
  const pRightBot = projectPoint(basis, { x: rx + tx * railHalf, y: ry + ty * railHalf, z: 0 });
  const pLeftTop = projectPoint(basis, { x: rx - tx * railHalf, y: ry - ty * railHalf, z: 2.8 });
  const pRightTop = projectPoint(basis, { x: rx + tx * railHalf, y: ry + ty * railHalf, z: 2.8 });

  if (!pLeftBot.visible || !pRightBot.visible || !pLeftTop.visible || !pRightTop.visible) return;

  ctx.save();
  const isActiveRack = state.phase !== 'TITLE' && rackIndex === state.currentRack;
  // Subtle court shooting-spot ring on active rack so players feel the exact plant zone
  if (isActiveRack && (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN')) {
    const spotPts: ProjectedPoint[] = [];
    const spotR = 1.45;
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      spotPts.push(
        projectPoint(basis, {
          x: rack.x + Math.cos(a) * spotR,
          y: rack.y + Math.sin(a) * spotR,
          z: 0.03,
        })
      );
    }
    const visiblePts = spotPts.filter((p) => p.visible);
    if (visiblePts.length >= 3) {
      const pulse = state.isMovingToRack ? 0.5 + 0.5 * Math.sin(state.clockTime * 11) : 0.72;
      ctx.strokeStyle = state.isMovingToRack
        ? `rgba(253, 224, 71, ${(0.35 + pulse * 0.4).toFixed(3)})`
        : isSinglePedestal
          ? 'rgba(253, 224, 71, 0.7)'
          : 'rgba(0, 255, 170, 0.45)';
      ctx.lineWidth = state.isMovingToRack ? 2.2 : 1.8;
      ctx.beginPath();
      ctx.moveTo(visiblePts[0].x, visiblePts[0].y);
      for (let i = 1; i < visiblePts.length; i++) {
        ctx.lineTo(visiblePts[i].x, visiblePts[i].y);
      }
      ctx.stroke();
    }
  }

  ctx.strokeStyle = isActiveRack
    ? isSinglePedestal
      ? '#FDE047'
      : theme.palette.rackActiveColor
    : isSinglePedestal
      ? '#F59E0B'
      : theme.palette.rackColor;
  ctx.lineWidth = Math.max(2, pLeftTop.scale * 0.14);
  ctx.lineCap = 'round';

  if (isSinglePedestal) {
    const pCenterBot = projectPoint(basis, { x: rx, y: ry, z: 0 });
    const pCenterTop = projectPoint(basis, { x: rx, y: ry, z: 2.76 });
    if (pCenterBot.visible && pCenterTop.visible) {
      ctx.beginPath();
      ctx.moveTo(pLeftBot.x, pLeftBot.y);
      ctx.lineTo(pRightBot.x, pRightBot.y);
      ctx.moveTo(pCenterBot.x, pCenterBot.y);
      ctx.lineTo(pCenterTop.x, pCenterTop.y);
      ctx.moveTo(pLeftTop.x, pLeftTop.y);
      ctx.lineTo(pRightTop.x, pRightTop.y);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(pLeftBot.x, pLeftBot.y);
    ctx.lineTo(pLeftTop.x, pLeftTop.y);
    ctx.lineTo(pRightTop.x, pRightTop.y);
    ctx.lineTo(pRightBot.x, pRightBot.y);
    ctx.stroke();
  }

  const startIdx = getSlotIndex(rackIndex, 0);
  for (let b = 0; b < rackBallCount; b++) {
    const slot = state.ballsRecord[startIdx + b];
    const isCurrentlyInHands =
      isActiveRack &&
      b === state.currentBall &&
      (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN') &&
      !state.isMovingToRack;
    if (!slot || slot.status !== 'PENDING' || isCurrentlyInHands) continue;

    const u = (b - (rackBallCount - 1) * 0.5) * 0.72;
    const ballPos: Vec3 = {
      x: rx + tx * u,
      y: ry + ty * u,
      z: 2.8 + BALL_RADIUS * 0.9,
    };
    const bp = projectPoint(basis, ballPos);
    if (bp.visible) {
      drawBasketballSprite(
        ctx,
        bp.x,
        bp.y,
        BALL_RADIUS * bp.scale,
        slot.isMoney,
        b * 0.7,
        0,
        false,
        state.ballSkin ?? 'classic_leather',
        state.clockTime,
        Boolean(state.isMobilePerf)
      );
    }
  }
  ctx.restore();
}

function drawBasketballSprite(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  isMoney: boolean,
  spinAngle: number,
  heatGlow = 0,
  isRemote = false,
  ballSkin: BallSkinId = 'classic_leather',
  clockTime = 0,
  isMobilePerf = false
): void {
  if (r < 1.5) return;
  ctx.save();

  const skinCfg = getBallSkinConfig(ballSkin);

  if (isRemote) {
    ctx.globalAlpha = 0.65;
  }

  const effectiveGlow = isRemote
    ? 0
    : Math.max(heatGlow, skinCfg.alwaysTrail ? 0.55 : 0);

  if (effectiveGlow > 0 && !isRemote) {
    const glowColor = isMoney
      ? '#F59E0B'
      : skinCfg.alwaysTrail
        ? skinCfg.palette.glowHex
        : '#F9631C';
    if (isMobilePerf) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.28, 0.2 * effectiveGlow);
      ctx.fillStyle = glowColor;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = Math.min(20, r * 0.92 * effectiveGlow);
    }
  }

  const grad = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.32, r * 0.1, cx, cy, r);
  if (isRemote) {
    grad.addColorStop(0, '#93C5FD');
    grad.addColorStop(0.5, '#3B82F6');
    grad.addColorStop(1, '#1E3A8A');
  } else if (isMoney && ballSkin === 'classic_leather') {
    grad.addColorStop(0, '#FDE68A');
    grad.addColorStop(0.35, '#F59E0B');
    grad.addColorStop(0.75, '#B45309');
    grad.addColorStop(1, '#78350F');
  } else {
    grad.addColorStop(0, skinCfg.palette.shellStops[0]);
    grad.addColorStop(0.38, skinCfg.palette.shellStops[1]);
    grad.addColorStop(0.78, skinCfg.palette.shellStops[2]);
    grad.addColorStop(1, skinCfg.palette.shellStops[3]);
  }

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  // Subtle ambient rim highlight for special skins
  if (!isRemote && ballSkin === 'fireball') {
    const pulse = 0.28 + 0.12 * Math.sin(clockTime * 7.5);
    const ember = ctx.createRadialGradient(cx + r * 0.25, cy + r * 0.25, r * 0.08, cx, cy, r);
    ember.addColorStop(0, `rgba(254, 240, 138, ${pulse.toFixed(3)})`);
    ember.addColorStop(0.65, 'rgba(249, 115, 22, 0.14)');
    ember.addColorStop(1, 'rgba(185, 28, 28, 0)');
    ctx.fillStyle = ember;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  } else if (!isRemote && ballSkin === 'electric') {
    const pulse = 0.25 + 0.14 * Math.sin(clockTime * 11.2);
    const volt = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.2, r * 0.1, cx, cy, r);
    volt.addColorStop(0, `rgba(224, 242, 254, ${pulse.toFixed(3)})`);
    volt.addColorStop(0.7, 'rgba(34, 211, 238, 0.12)');
    volt.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = volt;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  if (isMoney && !isRemote) {
    ctx.fillStyle =
      ballSkin === 'electric'
        ? 'rgba(254, 240, 138, 0.86)'
        : 'rgba(248, 250, 252, 0.86)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.45 * Math.cos(spinAngle), cy, r * 0.32, r, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle =
      ballSkin === 'fireball'
        ? 'rgba(245, 158, 11, 0.88)'
        : ballSkin === 'championship_gold'
          ? 'rgba(16, 185, 129, 0.82)'
          : 'rgba(29, 78, 216, 0.85)';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.48 * Math.cos(spinAngle), cy, r * 0.3, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!isRemote && skinCfg.palette.seamGlowColor && !isMobilePerf) {
    ctx.shadowColor = skinCfg.palette.seamGlowColor;
    ctx.shadowBlur = Math.max(2, r * 0.32);
  } else {
    ctx.shadowBlur = 0;
  }

  ctx.strokeStyle = isRemote ? 'rgba(20, 14, 10, 0.72)' : skinCfg.palette.seamColor;
  ctx.lineWidth = Math.max(1, r * 0.088);

  const seamOffset = Math.sin(spinAngle) * r * 0.45;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy + seamOffset * 0.25);
  ctx.quadraticCurveTo(cx, cy + seamOffset, cx + r, cy - seamOffset * 0.25);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx + seamOffset * 0.3, cy - r);
  ctx.quadraticCurveTo(cx - seamOffset, cy, cx - seamOffset * 0.3, cy + r);
  ctx.stroke();

  // Electric crackling micro-arc across shell
  if (!isRemote && ballSkin === 'electric' && r >= 5) {
    const jag = Math.sin(clockTime * 19 + spinAngle) * r * 0.14;
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
    ctx.lineWidth = Math.max(0.9, r * 0.055);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.65, cy - r * 0.18);
    ctx.lineTo(cx - r * 0.18, cy - r * 0.36 + jag);
    ctx.lineTo(cx + r * 0.12, cy + r * 0.04 - jag);
    ctx.lineTo(cx + r * 0.62, cy - r * 0.22);
    ctx.stroke();
  }

  // Money ball gold rim ring on custom skins so 2x balls remain unmistakably legible
  if (isMoney && !isRemote && ballSkin !== 'classic_leather') {
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
    ctx.lineWidth = Math.max(1.2, r * 0.1);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1, r - ctx.lineWidth * 0.5), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawActiveBall(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  ball: ActiveBall,
  streak: number,
  clockTime = 0,
  stateBallSkin: BallSkinId = 'classic_leather',
  isMobilePerf = false
): void {
  const shadowP = projectPoint(basis, { x: ball.pos.x, y: ball.pos.y, z: 0.02 });
  if (shadowP.visible) {
    const heightFactor = Math.max(0.28, 1 - ball.pos.z / 20);
    const sr = BALL_RADIUS * shadowP.scale * (0.8 + 0.35 * (1 - heightFactor));
    ctx.save();
    ctx.fillStyle = `rgba(6, 8, 12, ${(ball.isRemote ? 0.18 : 0.38) * heightFactor})`;
    ctx.beginPath();
    ctx.ellipse(shadowP.x, shadowP.y, sr * 1.15, sr * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const activeSkin: BallSkinId = ball.isRemote
    ? 'classic_leather'
    : (ball.ballSkin ?? stateBallSkin);
  const skinCfg = getBallSkinConfig(activeSkin);
  const effectiveStreak = Math.max(streak, ball.streakAtRelease ?? 0);
  const isHighStreak = !ball.isRemote && effectiveStreak >= 3;
  const shouldDrawTrail =
    ball.isRemote || isHighStreak || ball.isMoney || skinCfg.alwaysTrail;

  if (shouldDrawTrail && ball.trail.length > 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const streakBoost = effectiveStreak >= 6 ? 1.24 : effectiveStreak >= 3 ? 1.1 : 1.0;

    for (let i = 1; i < ball.trail.length; i++) {
      const p0 = projectPoint(basis, ball.trail[i - 1]);
      const p1 = projectPoint(basis, ball.trail[i]);
      if (!p0.visible || !p1.visible) continue;
      const frac = i / ball.trail.length;
      const fade = frac * frac;

      if (ball.isRemote) {
        ctx.strokeStyle = `rgba(96, 165, 250, ${fade * 0.35})`;
        ctx.lineWidth = Math.max(1.5, BALL_RADIUS * p1.scale * 1.1 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      } else if (skinCfg.trailStyle === 'electric') {
        // Outer cyan high-voltage plasma envelope
        ctx.strokeStyle = `rgba(${skinCfg.palette.trailOuterRgb}, ${fade * (isHighStreak ? 0.36 : 0.28)})`;
        ctx.lineWidth = Math.max(2.2, BALL_RADIUS * p1.scale * 1.85 * streakBoost * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Jagged crackling electric core filament
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const segLen = Math.hypot(dx, dy) || 1;
        const nx = -dy / segLen;
        const ny = dx / segLen;
        const jitterAmp = Math.min(9, BALL_RADIUS * p1.scale * 0.42) * frac;
        const j0 = i <= 1 ? 0 : Math.sin(clockTime * 38 + (i - 1) * 2.9) * jitterAmp;
        const j1 = i >= ball.trail.length - 1 ? 0 : Math.sin(clockTime * 38 + i * 2.9) * jitterAmp;

        ctx.strokeStyle = `rgba(${skinCfg.palette.trailInnerRgb}, ${fade * (isHighStreak ? 0.92 : 0.78)})`;
        ctx.lineWidth = Math.max(1.3, BALL_RADIUS * p1.scale * 0.58 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x + nx * j0, p0.y + ny * j0);
        ctx.lineTo(p1.x + nx * j1, p1.y + ny * j1);
        ctx.stroke();
      } else if (skinCfg.trailStyle === 'flame') {
        // Outer scorching crimson-orange plume
        ctx.strokeStyle = `rgba(${skinCfg.palette.trailOuterRgb}, ${fade * (isHighStreak ? 0.34 : 0.28)})`;
        ctx.lineWidth = Math.max(2.4, BALL_RADIUS * p1.scale * 2.05 * streakBoost * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Mid amber flame band
        ctx.strokeStyle = `rgba(249, 115, 22, ${fade * 0.48})`;
        ctx.lineWidth = Math.max(1.8, BALL_RADIUS * p1.scale * 1.25 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Incandescent white-gold core
        ctx.strokeStyle = `rgba(${skinCfg.palette.trailInnerRgb}, ${fade * (isHighStreak ? 0.86 : 0.72)})`;
        ctx.lineWidth = Math.max(1.2, BALL_RADIUS * p1.scale * 0.62 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      } else if (skinCfg.trailStyle === 'gold') {
        ctx.strokeStyle = `rgba(${skinCfg.palette.trailOuterRgb}, ${fade * 0.3})`;
        ctx.lineWidth = Math.max(2, BALL_RADIUS * p1.scale * 1.75 * streakBoost * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${skinCfg.palette.trailInnerRgb}, ${fade * 0.78})`;
        ctx.lineWidth = Math.max(1.2, BALL_RADIUS * p1.scale * 0.68 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      } else if (isHighStreak) {
        // Classic Leather high-streak trajectory aura
        ctx.strokeStyle =
          effectiveStreak >= 6 || ball.isMoney
            ? `rgba(245, 158, 11, ${fade * 0.28})`
            : `rgba(249, 99, 28, ${fade * 0.26})`;
        ctx.lineWidth = Math.max(2, BALL_RADIUS * p1.scale * 1.9 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        ctx.strokeStyle =
          effectiveStreak >= 9
            ? `rgba(254, 240, 138, ${fade * 0.72})`
            : effectiveStreak >= 6 || ball.isMoney
              ? `rgba(253, 224, 71, ${fade * 0.62})`
              : `rgba(253, 186, 116, ${fade * 0.56})`;
        ctx.lineWidth = Math.max(1.2, BALL_RADIUS * p1.scale * 0.78 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      } else {
        ctx.strokeStyle = `rgba(245, 158, 11, ${fade * 0.45})`;
        ctx.lineWidth = Math.max(1.5, BALL_RADIUS * p1.scale * 1.1 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  const bp = projectPoint(basis, ball.pos);
  if (bp.visible) {
    const skinGlowBoost = skinCfg.alwaysTrail ? 0.75 : 0;
    const streakGlow =
      effectiveStreak >= 6 ? 1.25 : effectiveStreak >= 3 ? 1 : ball.isMoney ? 0.6 : 0;
    drawBasketballSprite(
      ctx,
      bp.x,
      bp.y,
      BALL_RADIUS * bp.scale,
      ball.isMoney,
      ball.spinAngle,
      Math.max(streakGlow, skinGlowBoost),
      Boolean(ball.isRemote),
      activeSkin,
      clockTime,
      isMobilePerf
    );
  }
}

function getTrajectoryColor(arc: ShotTrajectoryArc): string {
  if (arc.timingQuality === 'PERFECT') {
    return arc.isMoney ? '#FEF08A' : '#00ffaa';
  }
  if (arc.timingQuality === 'GOOD') {
    return '#6EE7B7';
  }
  if (arc.timingQuality === 'EARLY') {
    return '#7DD3FC';
  }
  return '#FECACA';
}

function sampleEquidistantArcPoints(points: Vec3[], spacingFt: number): Vec3[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ ...points[0] }];
  const sampled: Vec3[] = [{ ...points[0] }];
  let carry = 0;

  for (let i = 1; i < points.length; i++) {
    let a = points[i - 1];
    const b = points[i];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dz = b.z - a.z;
    let segLen = Math.hypot(dx, dy, dz);
    if (segLen < 0.0001) continue;

    while (carry + segLen >= spacingFt) {
      const remain = spacingFt - carry;
      const t = remain / segLen;
      const nx = a.x + dx * t;
      const ny = a.y + dy * t;
      const nz = a.z + dz * t;
      const nextPt: Vec3 = { x: nx, y: ny, z: nz };
      sampled.push(nextPt);
      a = nextPt;
      dx = b.x - a.x;
      dy = b.y - a.y;
      dz = b.z - a.z;
      segLen = Math.hypot(dx, dy, dz);
      carry = 0;
      if (sampled.length >= 64) return sampled;
    }
    carry += segLen;
  }

  return sampled;
}

function collectShotTrajectoryDrawables(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  arc: ShotTrajectoryArc,
  drawables: { depth: number; draw: () => void }[]
): void {
  const fadeStart = Math.max(0.2, arc.fadeAfter - 0.75);
  const fadeProgress =
    arc.age <= fadeStart
      ? 1
      : Math.max(0, 1 - (arc.age - fadeStart) / Math.max(0.05, arc.fadeAfter - fadeStart));
  const globalAlpha = fadeProgress * 0.92;
  if (globalAlpha <= 0.03) return;

  const dotColor = getTrajectoryColor(arc);
  const dots = sampleEquidistantArcPoints(arc.points, 0.95);
  const dotCount = dots.length;

  for (let i = 0; i < dotCount; i++) {
    const pt = dots[i];
    const p = projectPoint(basis, pt);
    if (!p.visible) continue;
    const progress = dotCount > 1 ? i / (dotCount - 1) : 1;
    const dotAlpha = globalAlpha * (0.42 + 0.58 * progress);
    const radius = Math.max(1.9, Math.min(4.8, p.scale * (0.125 + 0.03 * progress)));
    drawables.push({
      depth: p.depth + 0.04,
      draw: () => {
        ctx.save();
        ctx.globalAlpha = dotAlpha;
        ctx.fillStyle = dotColor;
        ctx.strokeStyle = 'rgba(3, 5, 9, 0.92)';
        ctx.lineWidth = Math.max(1.4, radius * 0.62);
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      },
    });
  }

  // Show a crisp dotted/ring timing reference where the arc crosses rim height relative to hoop center
  if (arc.rimCrossPoint) {
    const crossProj = projectPoint(basis, arc.rimCrossPoint);
    const hoopProj = projectPoint(basis, arc.hoopPos);
    if (crossProj.visible) {
      const markerR = Math.max(4.5, Math.min(13, crossProj.scale * 0.34));
      drawables.push({
        depth: crossProj.depth - 0.02,
        draw: () => {
          ctx.save();
          ctx.globalAlpha = globalAlpha * 0.95;

          if (hoopProj.visible && arc.outcome !== 'MADE') {
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = dotColor;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(crossProj.x, crossProj.y);
            ctx.lineTo(hoopProj.x, hoopProj.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          ctx.strokeStyle = 'rgba(3, 5, 9, 0.92)';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(crossProj.x, crossProj.y, markerR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = dotColor;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(crossProj.x, crossProj.y, markerR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        },
      });
    }
  }
}

interface AthleteRenderParams {
  pos: Vec3;
  z: number;
  facing?: { x: number; y: number };
  runPhase?: number;
  runBlend?: number;
  isMoving: boolean;
  isDribbling?: boolean;
  dribbleBlend?: number;
  gatherAmount: number;
  followThroughAmount: number;
  landingSquat?: number;
  ballPickupBlend?: number;
  isHoldingShot: boolean;
  meterValue: number;
  streak: number;
  clockTime: number;
  strokeColor: string;
  accentColor: string;
  alpha: number;
  heldBall: { isMoney: boolean } | null;
  ballSkin?: BallSkinId;
  avatarCustomisation?: AvatarCustomisation;
  isGhost?: boolean;
  isMobilePerf?: boolean;
}

function solveTwoBoneLimb(
  root: Vec3,
  target: Vec3,
  len1: number,
  len2: number,
  poleDir: Vec3
): { mid: Vec3; end: Vec3 } {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const dz = target.z - root.z;
  const rawDist = Math.hypot(dx, dy, dz) || 0.001;
  const minDist = Math.abs(len1 - len2) + 0.06;
  const maxDist = len1 + len2 - 0.03;
  const clampedDist = Math.max(minDist, Math.min(maxDist, rawDist));

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const uz = dz / rawDist;

  const end: Vec3 =
    rawDist > maxDist || rawDist < minDist
      ? {
          x: root.x + ux * clampedDist,
          y: root.y + uy * clampedDist,
          z: root.z + uz * clampedDist,
        }
      : target;

  const cosA = Math.max(
    -1,
    Math.min(1, (len1 * len1 + clampedDist * clampedDist - len2 * len2) / (2 * len1 * clampedDist))
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Project poleDir orthogonal to limb direction
  const dotP = poleDir.x * ux + poleDir.y * uy + poleDir.z * uz;
  let px = poleDir.x - ux * dotP;
  let py = poleDir.y - uy * dotP;
  let pz = poleDir.z - uz * dotP;
  const pLen = Math.hypot(px, py, pz);
  if (pLen > 0.0001) {
    px /= pLen;
    py /= pLen;
    pz /= pLen;
  } else {
    px = 0;
    py = 0;
    pz = 1;
  }

  const mid: Vec3 = {
    x: root.x + (ux * cosA + px * sinA) * len1,
    y: root.y + (uy * cosA + py * sinA) * len1,
    z: root.z + (uz * cosA + pz * sinA) * len1,
  };

  return { mid, end };
}

function drawStickLimb(
  ctx: CanvasRenderingContext2D,
  pts: ProjectedPoint[],
  lineWidth: number,
  strokeStyle: string,
  outlineStyle?: string
): void {
  const valid = pts.filter((p) => p.visible);
  if (valid.length < 2) return;

  ctx.beginPath();
  ctx.moveTo(valid[0].x, valid[0].y);
  for (let i = 1; i < valid.length; i++) {
    ctx.lineTo(valid[i].x, valid[i].y);
  }

  if (outlineStyle) {
    ctx.strokeStyle = outlineStyle;
    ctx.lineWidth = lineWidth + Math.max(2, lineWidth * 0.45);
    ctx.stroke();
  }

  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawAthleteModel(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  params: AthleteRenderParams
): void {
  const {
    pos,
    z: sz,
    facing,
    runPhase = 0,
    runBlend,
    isMoving,
    isDribbling = false,
    dribbleBlend,
    gatherAmount,
    followThroughAmount: ft,
    landingSquat = 0,
    ballPickupBlend = 0,
    isHoldingShot,
    meterValue,
    streak,
    clockTime,
    strokeColor,
    accentColor,
    alpha,
    heldBall,
    ballSkin = 'classic_leather',
    avatarCustomisation,
    isGhost = false,
    isMobilePerf = false,
  } = params;

  const sx = pos.x;
  const sy = pos.y;

  const rawFx = facing ? facing.x : -sx;
  const rawFy = facing ? facing.y : -sy;
  const len = Math.hypot(rawFx, rawFy) || 1;
  const fx = rawFx / len;
  const fy = rawFy / len;
  const rx = -fy;
  const ry = fx;

  const dribbleWeight = isDribbling
    ? Math.max(0.28, Math.min(1, dribbleBlend ?? 1))
    : 0;

  const dribbleMotion = computeDribbleMotion(clockTime, streak, isDribbling, dribbleWeight);
  const dribbleTier = dribbleMotion.tier;
  const dribblePhase = dribbleMotion.phase;
  const dribbleBounce = dribbleMotion.bounce;
  const dribbleLat = dribbleMotion.lat;
  const dribbleFwd = dribbleMotion.fwd;
  const dribblePeakZ = dribbleMotion.peakZ;
  const dribbleStartSide = dribbleMotion.startSide;
  const dribbleEndSide = dribbleMotion.endSide;
  const dribbleLatVel = dribbleMotion.latVel;
  const dribbleTweenAmt = dribbleMotion.tweenAmt;
  const dribbleScissorDir = dribbleMotion.scissorDir;
  const dribbleKneeDip = dribbleMotion.kneeDip;
  const dribbleHipGroove = isDribbling ? dribbleMotion.hipGrooveZ : 0;
  const dribbleFootRock = isDribbling ? dribbleMotion.footRock : 0;
  const dribbleWeightShift = dribbleMotion.weightShift;

  const runMix = isMoving
    ? Math.max(0.18, Math.min(1, runBlend ?? 1))
    : Math.max(0, Math.min(1, runBlend ?? 0));
  const isSprinting = runMix > 0.04;

  const activePhase = isSprinting ? runPhase : 0;
  // Contralateral sprint drive: +1 when Left leg strikes forward (Right leg pushes back)
  const contraDrive = isSprinting ? Math.cos(activePhase - 0.12) : 0;
  const strideSin = isSprinting ? Math.sin(activePhase) : 0;
  // Lowest hip height at mid-stance absorption (u ~ 0.18), highest at flight toe-off apex (u ~ 0.44)
  const strideFloat = isSprinting ? Math.cos(activePhase * 2 + 0.6) : 0;
  const runBounce = isSprinting ? runMix * (0.08 + strideFloat * 0.18) : 0;

  // 4-phase jump shot: gather dip (0..0.24) -> leg drive & set-point lift (0.24..0.66) -> pre-release apex -> release/follow-through
  const clampedGather = Math.max(0, Math.min(1, gatherAmount));
  const gatherEase = clampedGather * clampedGather * (3 - 2 * clampedGather);
  const shotDipWave = isHoldingShot
    ? Math.sin(Math.min(1, meterValue / 0.46) * Math.PI)
    : 0;
  const shotRiseProgress = isHoldingShot
    ? 1 - Math.pow(1 - Math.max(0, Math.min(1, (meterValue - 0.18) / 0.56)), 2.15)
    : ft > 0
      ? 1
      : 0;
  const preJumpLift =
    !isSprinting && sz <= 0.06 && isHoldingShot && meterValue > 0.6
      ? Math.min(0.22, ((meterValue - 0.6) / 0.18) * 0.22)
      : 0;
  const landBounce =
    landingSquat > 0 ? Math.sin(Math.min(1, landingSquat) * Math.PI * 0.5) : 0;

  const shootCrouch = isHoldingShot
    ? Math.max(gatherEase * 0.26, shotDipWave * 0.72 * (1 - shotRiseProgress * 0.68))
    : landBounce * 0.66 + ballPickupBlend * 0.28;
  const crouch = isSprinting
    ? (0.24 + Math.max(0, -strideFloat) * 0.08) * runMix + shootCrouch * (1 - runMix)
    : Math.max(shootCrouch, dribbleKneeDip);
  const breath = isSprinting || sz > 0.1 || isDribbling ? 0 : Math.sin(clockTime * 2.8) * 0.04;
  const jumpKick = sz > 0.08 ? Math.min(0.56, sz * 0.42) : 0;
  const heelLift =
    !isSprinting && sz <= 0.06 && isHoldingShot && meterValue > 0.28
      ? Math.min(0.54, ((meterValue - 0.28) / 0.36) * 0.54)
      : 0;
  const shootTorque = isHoldingShot
    ? 0.14 + shotRiseProgress * 0.16
    : ft > 0
      ? 0.24 * Math.min(1, ft * 1.85)
      : isDribbling
        ? (dribbleMotion.isCrossoverBeat || dribbleTier >= 1
            ? dribbleLat * (0.16 + dribbleTweenAmt * 0.08)
            : 0.11 + (1 - dribbleBounce) * 0.07) * dribbleWeight
        : 0;

  // Opponent Ghost aura intensity scales smoothly with streak (0 -> 1 across 0..9+)
  const ghostAuraPower = isGhost ? Math.min(1, streak / 9) : 0;
  const ghostAuraColors =
    streak >= 9
      ? { primary: '253, 224, 71', secondary: '249, 115, 22', hex: '#FDE047' }
      : streak >= 6
        ? { primary: '251, 191, 36', secondary: '245, 158, 11', hex: '#FBBF24' }
        : streak >= 3
          ? { primary: '56, 189, 248', secondary: '245, 158, 11', hex: '#F59E0B' }
          : { primary: '96, 165, 250', secondary: '56, 189, 248', hex: '#60A5FA' };

  // Ground shadow + streak floor ring / opponent growing floor aura
  const shadowP = projectPoint(basis, { x: sx, y: sy, z: 0.02 });
  if (shadowP.visible) {
    const airFactor = Math.max(
      0.45,
      1 - (sz + preJumpLift + Math.max(0, runBounce) * 0.45) * 0.22
    );
    const rad = shadowP.scale * 1.15 * airFactor;
    ctx.save();
    ctx.globalAlpha = isGhost ? Math.max(0.35, alpha) : alpha;
    ctx.fillStyle = `rgba(6, 8, 12, ${(isGhost ? 0.28 : 0.45) * airFactor})`;
    ctx.beginPath();
    ctx.ellipse(shadowP.x, shadowP.y, rad, rad * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();

    if (isGhost) {
      const pulseSpeed = 3.2 + Math.min(streak, 10) * 0.75;
      const pulse = 0.72 + 0.28 * Math.sin(clockTime * pulseSpeed);
      const baseRingScale = 1.18 + ghostAuraPower * 0.72;
      ctx.strokeStyle = `rgba(${ghostAuraColors.primary}, ${(0.22 + ghostAuraPower * 0.62) * pulse})`;
      ctx.lineWidth = Math.max(1.5, shadowP.scale * (0.045 + ghostAuraPower * 0.07));
      ctx.beginPath();
      ctx.ellipse(
        shadowP.x,
        shadowP.y,
        rad * baseRingScale,
        rad * baseRingScale * 0.5,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();

      if (streak >= 2) {
        const wave = (clockTime * (1.1 + ghostAuraPower * 0.9)) % 1;
        const rippleScale = baseRingScale + wave * (0.45 + ghostAuraPower * 0.65);
        ctx.strokeStyle = `rgba(${ghostAuraColors.secondary}, ${(1 - wave) * (0.28 + ghostAuraPower * 0.48)})`;
        ctx.lineWidth = Math.max(1.2, shadowP.scale * 0.05);
        ctx.beginPath();
        ctx.ellipse(
          shadowP.x,
          shadowP.y,
          rad * rippleScale,
          rad * rippleScale * 0.5,
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
    } else if (streak >= 3) {
      const pulse = 0.7 + 0.3 * Math.sin(clockTime * 8);
      ctx.strokeStyle =
        streak >= 6
          ? `rgba(245, 158, 11, ${0.72 * pulse})`
          : `rgba(249, 99, 28, ${0.58 * pulse})`;
      ctx.lineWidth = Math.max(2, shadowP.scale * 0.09);
      ctx.beginPath();
      ctx.ellipse(shadowP.x, shadowP.y, rad * 1.52, rad * 0.76, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // World joint positions with 2-bone biomechanical leg & arm IK
  const hipSway = isSprinting ? -contraDrive * 0.1 * runMix : dribbleWeightShift;
  const bodyZ = sz + preJumpLift + runBounce;
  const hipWorld: Vec3 = {
    x: sx + rx * hipSway + fx * (crouch * 0.06 + runMix * 0.08 - jumpKick * 0.14),
    y: sy + ry * hipSway + fy * (crouch * 0.06 + runMix * 0.08 - jumpKick * 0.14),
    z: bodyZ + 3.22 - crouch * 0.58 + dribbleHipGroove + breath * 0.3 + heelLift * 0.68,
  };
  const hip = projectPoint(basis, hipWorld);

  const THIGH_LEN = 1.66;
  const SHIN_LEN = 1.64;

  const computeRunLeg = (legPhase: number, sideSign: -1 | 1, idleLead: number) => {
    const hipSocket: Vec3 = {
      x: hipWorld.x + rx * (0.28 * sideSign),
      y: hipWorld.y + ry * (0.28 * sideSign),
      z: hipWorld.z - 0.05,
    };
    const kneePole: Vec3 = {
      x: fx + rx * ((isSprinting ? 0.18 : 0.18 + dribbleTweenAmt * 0.22) * sideSign),
      y: fy + ry * ((isSprinting ? 0.18 : 0.18 + dribbleTweenAmt * 0.22) * sideSign),
      z: isSprinting ? 0.52 * runMix + 0.22 * (1 - runMix) : 0.26 + dribbleTweenAmt * 0.08,
    };

    if (!isSprinting) {
      const shooterStagger =
        isHoldingShot || ft > 0 ? (sideSign > 0 ? 0.2 : -0.09) : 0;
      const dribbleStanceLat = isDribbling ? (0.11 + dribbleTweenAmt * 0.22) * dribbleWeight : 0;
      const dribbleFootShift = isDribbling ? dribbleWeightShift * 0.34 * sideSign : 0;
      const tweenScissorTarget = sideSign * dribbleScissorDir * 0.5 - 0.13 * dribbleTweenAmt;
      const baseLead = idleLead * (1 - dribbleTweenAmt) + tweenScissorTarget * dribbleTweenAmt;
      const sideLead =
        baseLead +
        shooterStagger +
        dribbleFootShift +
        jumpKick * (sideSign > 0 ? 1.06 : 0.72);
      const rockBias = isDribbling
        ? dribbleFootRock * sideSign * (0.045 + dribbleTweenAmt * 0.05) * dribbleWeight
        : 0;
      const heelRockLift = Math.max(0, rockBias);
      const toeRockLift = Math.max(0, -rockBias) * 0.65;
      const ankleTarget: Vec3 = {
        x: sx + rx * ((0.48 + dribbleStanceLat) * sideSign) + fx * sideLead,
        y: sy + ry * ((0.48 + dribbleStanceLat) * sideSign) + fy * sideLead,
        z: Math.max(
          0.22,
          sz +
            preJumpLift * 0.85 +
            0.24 +
            heelRockLift +
            heelLift * (sideSign > 0 ? 0.94 : 0.78) -
            sz * 0.14
        ),
      };
      const solved = solveTwoBoneLimb(hipSocket, ankleTarget, THIGH_LEN, SHIN_LEN, kneePole);
      const toeDrop = sz > 0.1 ? Math.min(0.3, sz * 0.28) : 0;
      const toeWorld: Vec3 = {
        x: solved.end.x + fx * 0.52,
        y: solved.end.y + fy * 0.52,
        z: Math.max(
          0.04,
          solved.end.z - 0.18 - heelRockLift * 0.7 + toeRockLift - heelLift * 0.78 - toeDrop
        ),
      };
      return { kneeWorld: solved.mid, ankleWorld: solved.end, toeWorld };
    }

    // Normalized gait phase u in [0, 1):
    // [0.00..0.40] = Ground Stance & Toe-off Push | [0.40..1.00] = Heel-Kick Recovery & High Knee Drive
    const u = (((legPhase / (Math.PI * 2)) % 1) + 1) % 1;
    let footFwd = 0;
    let ankleZ = 0.24;
    let toeOffsetZ = -0.19;
    let toeOffsetFwd = 0.52;

    if (u < 0.4) {
      const st = u / 0.4; // 0 (front strike) -> 1 (rear toe-off)
      footFwd = 1.48 - st * 3.04;
      if (st < 0.15) {
        const strike = 1 - st / 0.15;
        ankleZ = 0.24 + strike * 0.1;
        toeOffsetZ = -0.18 + strike * 0.18;
      } else if (st > 0.56) {
        const push = (st - 0.56) / 0.44;
        ankleZ = 0.24 + push * 0.48;
        toeOffsetZ = -0.19 - push * 0.28;
        toeOffsetFwd = 0.52 - push * 0.18;
      } else {
        ankleZ = 0.24;
        toeOffsetZ = -0.19;
      }
    } else {
      const sw = (u - 0.4) / 0.6; // 0 (toe-off) -> 1 (next strike)
      if (sw < 0.34) {
        // Early recovery: crisp heel tuck behind hips
        const k = sw / 0.34;
        const smoothK = k * k * (3 - 2 * k);
        footFwd = -1.56 + smoothK * 0.68;
        ankleZ = 0.72 + Math.sin(k * Math.PI * 0.5) * 1.16;
        toeOffsetZ = -0.38;
        toeOffsetFwd = 0.36;
      } else if (sw < 0.78) {
        // Mid-swing: high knee drive & shin cycling forward cleanly
        const m = (sw - 0.34) / 0.44;
        const smoothM = m * m * (3 - 2 * m);
        footFwd = -0.88 + smoothM * 1.76;
        ankleZ = 1.88 - smoothM * 0.84;
        toeOffsetZ = -0.18 + smoothM * 0.16;
        toeOffsetFwd = 0.5;
      } else {
        // Terminal swing: dorsiflexed foot descends into active front midfoot strike
        const t = (sw - 0.78) / 0.22;
        const smoothT = 1 - Math.pow(1 - t, 2);
        footFwd = 0.88 + smoothT * 0.6;
        ankleZ = 1.04 - smoothT * 0.7;
        toeOffsetZ = -0.02 + smoothT * 0.02;
        toeOffsetFwd = 0.52;
      }
    }

    const blendedFwd = footFwd * runMix + idleLead * (1 - runMix);
    const blendedAnkleZ = sz + ankleZ * runMix + 0.24 * (1 - runMix);
    const ankleTarget: Vec3 = {
      x: sx + rx * ((0.36 - 0.06 * runMix) * sideSign + hipSway * 0.45) + fx * blendedFwd,
      y: sy + ry * ((0.36 - 0.06 * runMix) * sideSign + hipSway * 0.45) + fy * blendedFwd,
      z: blendedAnkleZ,
    };

    const solved = solveTwoBoneLimb(hipSocket, ankleTarget, THIGH_LEN, SHIN_LEN, kneePole);
    const toeWorld: Vec3 = {
      x: solved.end.x + fx * (toeOffsetFwd * runMix + 0.5 * (1 - runMix)),
      y: solved.end.y + fy * (toeOffsetFwd * runMix + 0.5 * (1 - runMix)),
      z: Math.max(0.04, solved.end.z + toeOffsetZ * runMix - 0.19 * (1 - runMix)),
    };
    return { kneeWorld: solved.mid, ankleWorld: solved.end, toeWorld };
  };

  const legL = computeRunLeg(activePhase, -1, -0.14);
  const legR = computeRunLeg(activePhase + Math.PI, 1, 0.26);

  const kneeL = projectPoint(basis, legL.kneeWorld);
  const kneeR = projectPoint(basis, legR.kneeWorld);
  const ankleL = projectPoint(basis, legL.ankleWorld);
  const ankleR = projectPoint(basis, legR.ankleWorld);
  const toeL = projectPoint(basis, legL.toeWorld);
  const toeR = projectPoint(basis, legR.toeWorld);

  const torsoLean = isSprinting
    ? (0.74 + Math.max(0, strideFloat) * 0.1) * runMix + crouch * 0.22 * (1 - runMix)
    : isDribbling
      ? (0.28 + (1 - dribbleBounce) * 0.12 + dribbleTweenAmt * 0.34) * dribbleWeight +
        crouch * 0.16
      : crouch * 0.24 - ft * 0.18 - Math.min(0.16, sz * 0.14);
  const torsoTwist = isSprinting
    ? -contraDrive * 0.34 * runMix + shootTorque * (1 - runMix)
    : shootTorque;
  const shoulderRollZ = isSprinting
    ? -contraDrive * 0.11 * runMix
    : isDribbling
      ? (-dribbleLat * 0.1 * (1 - dribbleBounce * 0.35) + dribbleFootRock * 0.03) * dribbleWeight
      : 0;
  const shoulderZ =
    bodyZ +
    5.18 -
    crouch * 0.64 +
    dribbleHipGroove * 1.05 +
    breath +
    heelLift * 0.74 +
    (isSprinting ? -0.1 * runMix : 0);
  const shoulderCenterWorld: Vec3 = {
    x: sx + rx * (hipSway * 0.45) + fx * torsoLean,
    y: sy + ry * (hipSway * 0.45) + fy * torsoLean,
    z: shoulderZ,
  };
  const releaseShoulderLift = ft > 0 ? Math.min(1, ft * 2.15) * 0.28 : 0;
  const shoulderRWorld: Vec3 = {
    x: sx + rx * (0.72 + hipSway * 0.45) + fx * (torsoLean + torsoTwist),
    y: sy + ry * (0.72 + hipSway * 0.45) + fy * (torsoLean + torsoTwist),
    z: shoulderZ - 0.06 + shoulderRollZ + (isHoldingShot ? 0.14 : 0) + releaseShoulderLift,
  };
  const shoulderLWorld: Vec3 = {
    x: sx + rx * (-0.72 + hipSway * 0.45) + fx * (torsoLean - torsoTwist),
    y: sy + ry * (-0.72 + hipSway * 0.45) + fy * (torsoLean - torsoTwist),
    z: shoulderZ - 0.06 - shoulderRollZ,
  };

  const shoulderCenter = projectPoint(basis, shoulderCenterWorld);
  const shoulderL = projectPoint(basis, shoulderLWorld);
  const shoulderR = projectPoint(basis, shoulderRWorld);
  const dribbleHeadBob = isDribbling
    ? (dribbleBounce - 0.5) * 0.08 * dribbleWeight + dribbleHipGroove * 0.85
    : 0;
  const head = projectPoint(basis, {
    x: sx + rx * (hipSway * 0.22) + fx * (torsoLean + 0.28 * runMix + 0.08 * (1 - runMix)),
    y: sy + ry * (hipSway * 0.22) + fy * (torsoLean + 0.28 * runMix + 0.08 * (1 - runMix)),
    z:
      bodyZ +
      6.12 -
      crouch * 0.62 +
      breath * 1.1 +
      dribbleHeadBob +
      heelLift * 0.76 -
      (isSprinting ? strideFloat * 0.05 * runMix : 0),
  });

  const UPPER_ARM_LEN = 1.24;
  const FOREARM_LEN = 1.18;

  let handRWorld: Vec3;
  let wristRWorld: Vec3;
  let elbowRWorld: Vec3;
  let handLWorld: Vec3;
  let wristLWorld: Vec3;
  let elbowLWorld: Vec3;

  if (isSprinting) {
    // True contralateral ~90-degree bent-arm cheek-to-hip sprint pump with 2-bone arm IK
    const armDriveR = contraDrive; // right arm swings forward as left leg drives forward
    const armDriveL = -contraDrive;

    const buildSprintArm = (
      shoulderPos: Vec3,
      drive: number,
      sideSign: -1 | 1
    ): { elbow: Vec3; wrist: Vec3; hand: Vec3 } => {
      const fwdSwing = Math.max(0, drive);
      const backSwing = Math.max(0, -drive);
      const wristTarget: Vec3 = {
        x:
          shoulderPos.x -
          rx * sideSign * (0.06 + fwdSwing * 0.24) +
          fx * (0.46 + fwdSwing * 0.76 - backSwing * 0.58) * runMix,
        y:
          shoulderPos.y -
          ry * sideSign * (0.06 + fwdSwing * 0.24) +
          fy * (0.46 + fwdSwing * 0.76 - backSwing * 0.58) * runMix,
        z: shoulderPos.z - 0.4 + fwdSwing * 0.98 - backSwing * 0.36,
      };
      const armPole: Vec3 = {
        x: -fx * 0.85 + rx * sideSign * 0.28,
        y: -fy * 0.85 + ry * sideSign * 0.28,
        z: -0.78,
      };
      const solved = solveTwoBoneLimb(
        shoulderPos,
        wristTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        armPole
      );
      const hand: Vec3 = {
        x: solved.end.x - rx * sideSign * 0.05 + fx * 0.14,
        y: solved.end.y - ry * sideSign * 0.05 + fy * 0.14,
        z: solved.end.z + 0.14 + fwdSwing * 0.1,
      };
      return { elbow: solved.mid, wrist: solved.end, hand };
    };

    const armR = buildSprintArm(shoulderRWorld, armDriveR, 1);
    const armL = buildSprintArm(shoulderLWorld, armDriveL, -1);
    elbowRWorld = armR.elbow;
    wristRWorld = armR.wrist;
    handRWorld = armR.hand;
    elbowLWorld = armL.elbow;
    wristLWorld = armL.wrist;
    handLWorld = armL.hand;
  } else if (isDribbling) {
    // Fluid ball-coupled 2-bone IK dribbling with continuous crossover/tween-cross hand transitions
    const ballZ = BALL_RADIUS + dribbleBounce * dribblePeakZ;
    const contactBlend = Math.pow(dribbleBounce, 1.15);
    const waitPalmZ = sz + 3.05 - crouch * 0.44 - dribbleTweenAmt * 0.2 + breath;
    const ballTopPalmZ = ballZ + BALL_RADIUS * 0.96;
    const activePalmZ = waitPalmZ * (1 - contactBlend) + ballTopPalmZ * contactBlend;

    const isCrossoverBeat = dribbleMotion.isCrossoverBeat;
    const isTweenBeat = dribbleMotion.isTweenBeat;
    const pickupDip = ballPickupBlend * 0.44;
    const ballTrackX = sx + rx * dribbleLat + fx * dribbleFwd;
    const ballTrackY = sy + ry * dribbleLat + fy * dribbleFwd;

    const relCrossU = smoothstep01(0.5 - 0.5 * Math.cos(0.48 * Math.PI));
    const relSweepAmp = isTweenBeat ? 0.96 : 1.04;
    const relLat = (dribbleStartSide + (dribbleEndSide - dribbleStartSide) * relCrossU) * relSweepAmp;
    const relUnderCurve = Math.sin(0.48 * Math.PI);
    const relFwd = isTweenBeat
      ? 0.92 - relUnderCurve * relUnderCurve * 0.88
      : 0.98 + relUnderCurve * 0.18;
    const relBounce = Math.max(0, 1 - Math.pow(0.48 * 2, 1.8));
    const relContact = Math.pow(relBounce, 1.15);
    const relPalmZ =
      waitPalmZ * (1 - relContact) + (BALL_RADIUS + relBounce * dribblePeakZ + BALL_RADIUS * 0.96) * relContact;
    const relLowZ = isTweenBeat ? Math.sin(0.48 * Math.PI) * 0.2 : 0;

    const dribblePoleR: Vec3 = {
      x: -fx * (0.45 + dribbleTweenAmt * 0.22) + rx * 0.85,
      y: -fy * (0.45 + dribbleTweenAmt * 0.22) + ry * 0.85,
      z: -0.35,
    };
    const dribblePoleL: Vec3 = {
      x: -fx * (0.45 + dribbleTweenAmt * 0.22) - rx * 0.85,
      y: -fy * (0.45 + dribbleTweenAmt * 0.22) - ry * 0.85,
      z: -0.35,
    };

    const compute2DDribbleArm = (sideSign: -1 | 1, shoulderPos: Vec3, pole: Vec3) => {
      const shieldX =
        sx + rx * (sideSign * (0.48 + dribbleTier * 0.08)) + fx * (0.68 - dribbleTweenAmt * 0.16);
      const shieldY =
        sy + ry * (sideSign * (0.48 + dribbleTier * 0.08)) + fy * (0.68 - dribbleTweenAmt * 0.16);
      const shieldZ =
        sz + 3.96 - crouch * 0.48 + dribbleHipGroove * 0.65 - pickupDip * 0.6 + breath;

      const trackFwdOffset = isTweenBeat ? (dribblePhase < 0.5 ? -0.04 : -0.08) : -0.1;
      const tweenLowZ = isTweenBeat ? Math.sin(dribblePhase * Math.PI) * 0.2 : 0;
      const trackTarget: Vec3 = {
        x: ballTrackX + fx * trackFwdOffset,
        y: ballTrackY + fy * trackFwdOffset,
        z: Math.max(sz + 1.4, activePalmZ + 0.12 - pickupDip * 0.5 - tweenLowZ),
      };

      let wristTarget: Vec3;
      let ballHandBlend = 0;

      if (!isCrossoverBeat) {
        if (sideSign === dribbleStartSide) {
          wristTarget = trackTarget;
          ballHandBlend = 1;
        } else {
          wristTarget = { x: shieldX, y: shieldY, z: shieldZ };
          ballHandBlend = 0;
        }
      } else if (sideSign === dribbleStartSide) {
        if (dribblePhase <= 0.48) {
          wristTarget = trackTarget;
          ballHandBlend = 1;
        } else {
          const retractU = smoothstep01((dribblePhase - 0.48) / 0.46);
          const relX = sx + rx * relLat + fx * (relFwd + (isTweenBeat ? -0.04 : -0.1));
          const relY = sy + ry * relLat + fy * (relFwd + (isTweenBeat ? -0.04 : -0.1));
          const relZ = Math.max(sz + 1.4, relPalmZ + 0.12 - pickupDip * 0.5 - relLowZ);
          wristTarget = {
            x: relX + (shieldX - relX) * retractU,
            y: relY + (shieldY - relY) * retractU,
            z: relZ + (shieldZ - relZ) * retractU,
          };
          ballHandBlend = 1 - retractU;
        }
      } else {
        const readyCatchFwd = isTweenBeat ? 0.34 : 0.86;
        const readyCatchLat = sideSign * (isTweenBeat ? 0.84 : 0.9);
        const readyCatchZ = isTweenBeat ? Math.max(sz + 1.56, waitPalmZ - 0.28) : waitPalmZ + 0.04;
        const readyCatchX = sx + rx * readyCatchLat + fx * readyCatchFwd;
        const readyCatchY = sy + ry * readyCatchLat + fy * readyCatchFwd;

        if (dribblePhase < 0.5) {
          const anticipateU = smoothstep01(dribblePhase / 0.48);
          wristTarget = {
            x: shieldX + (readyCatchX - shieldX) * anticipateU,
            y: shieldY + (readyCatchY - shieldY) * anticipateU,
            z: shieldZ + (readyCatchZ - shieldZ) * anticipateU,
          };
          ballHandBlend = anticipateU * 0.82;
        } else {
          const catchU = smoothstep01((dribblePhase - 0.5) / 0.38);
          wristTarget = {
            x: readyCatchX + (trackTarget.x - readyCatchX) * catchU,
            y: readyCatchY + (trackTarget.y - readyCatchY) * catchU,
            z: readyCatchZ + (trackTarget.z - readyCatchZ) * catchU,
          };
          ballHandBlend = 0.82 + 0.18 * catchU;
        }
      }

      const solved = solveTwoBoneLimb(
        shoulderPos,
        wristTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        pole
      );
      const hand: Vec3 = {
        x:
          solved.end.x +
          fx * (isTweenBeat ? 0.08 : 0.1 + ballHandBlend * 0.03) +
          rx * (dribbleLatVel * 0.02 * ballHandBlend),
        y:
          solved.end.y +
          fy * (isTweenBeat ? 0.08 : 0.1 + ballHandBlend * 0.03) +
          ry * (dribbleLatVel * 0.02 * ballHandBlend),
        z:
          solved.end.z +
          (1 - ballHandBlend) * ((1 - dribbleBounce) * (0.1 + dribbleTier * 0.04)) -
          ballHandBlend * 0.14 * contactBlend,
      };
      return { elbow: solved.mid, wrist: solved.end, hand };
    };

    const armR = compute2DDribbleArm(1, shoulderRWorld, dribblePoleR);
    const armL = compute2DDribbleArm(-1, shoulderLWorld, dribblePoleL);
    elbowRWorld = armR.elbow;
    wristRWorld = armR.wrist;
    handRWorld = armR.hand;
    elbowLWorld = armL.elbow;
    wristLWorld = armL.wrist;
    handLWorld = armL.hand;
  } else {
    // Fluid 2-bone IK jump-shot stroke: rack pickup -> shot-pocket dip -> forehead set point -> high release & gooseneck snap
    const pocketLift = isHoldingShot
      ? 0.12 + shotRiseProgress * 0.94
      : ft > 0
        ? 1.28
        : 0.12;
    const dipDrop = isHoldingShot
      ? Math.sin(Math.min(1, meterValue / 0.42) * Math.PI) * 0.36
      : 0;
    const releaseExt = ft > 0 ? Math.min(1, ft * 2.15) : 0;
    const pickupDrop = !isHoldingShot && ft <= 0 ? ballPickupBlend * 0.65 : 0;
    const pickupSide = !isHoldingShot && ft <= 0 ? ballPickupBlend * 0.55 : 0;

    // Right shooting wrist sweeps smoothly upward along vertical shot line above shoulder
    const wristRTarget: Vec3 = {
      x:
        sx +
        rx * (0.34 - pocketLift * 0.15 + pickupSide) +
        fx * (0.56 + pocketLift * 0.46 + releaseExt * 0.24),
      y:
        sy +
        ry * (0.34 - pocketLift * 0.15 + pickupSide) +
        fy * (0.56 + pocketLift * 0.46 + releaseExt * 0.24),
      z:
        sz +
        preJumpLift +
        4.32 +
        pocketLift * 2.7 +
        releaseExt * 0.72 -
        dipDrop -
        pickupDrop -
        crouch * 0.44 +
        breath +
        heelLift * 0.78,
    };
    // Shooting elbow stays tucked under the ball pointing forward toward the rim
    const elbowRPole: Vec3 = {
      x: fx * 0.94 + rx * 0.16,
      y: fy * 0.94 + ry * 0.16,
      z: -0.46,
    };
    const solvedR = solveTwoBoneLimb(
      shoulderRWorld,
      wristRTarget,
      UPPER_ARM_LEN,
      FOREARM_LEN,
      elbowRPole
    );
    elbowRWorld = solvedR.mid;
    wristRWorld = solvedR.end;
    handRWorld = {
      x: wristRWorld.x + fx * (0.1 + releaseExt * 0.22),
      y: wristRWorld.y + fy * (0.1 + releaseExt * 0.22),
      z: wristRWorld.z + (0.16 - releaseExt * 0.3),
    };

    // Guide hand (left) cradles side of ball in pocket & peels off cleanly upon release
    const guidePeel = ft > 0 ? 0.28 + Math.min(1, ft * 1.55) * 0.28 : 0;
    const guideHeight = Math.min(0.9, pocketLift);
    const wristLTarget: Vec3 = {
      x: sx - rx * (0.24 + guidePeel) + fx * (0.56 + guideHeight * 0.44),
      y: sy - ry * (0.24 + guidePeel) + fy * (0.56 + guideHeight * 0.44),
      z:
        sz +
        preJumpLift +
        4.28 +
        guideHeight * 2.52 -
        dipDrop -
        pickupDrop * 0.65 -
        crouch * 0.44 +
        breath +
        heelLift * 0.78,
    };
    const elbowLPole: Vec3 = {
      x: fx * 0.42 - rx * 0.84,
      y: fy * 0.42 - ry * 0.84,
      z: -0.52,
    };
    const solvedL = solveTwoBoneLimb(
      shoulderLWorld,
      wristLTarget,
      UPPER_ARM_LEN,
      FOREARM_LEN,
      elbowLPole
    );
    elbowLWorld = solvedL.mid;
    wristLWorld = solvedL.end;
    handLWorld = {
      x: wristLWorld.x + fx * (0.1 - guidePeel * 0.14),
      y: wristLWorld.y + fy * (0.1 - guidePeel * 0.14),
      z: wristLWorld.z + (0.15 + guidePeel * 0.08),
    };
  }

  const elbowR = projectPoint(basis, elbowRWorld);
  const wristR = projectPoint(basis, wristRWorld);
  const handR = projectPoint(basis, handRWorld);
  const elbowL = projectPoint(basis, elbowLWorld);
  const wristL = projectPoint(basis, wristLWorld);
  const handL = projectPoint(basis, handLWorld);

  if (!hip.visible || !shoulderCenter.visible || !head.visible) return;

  const s = shoulderCenter.scale;
  const lineW = Math.max(2.6, s * 0.145);
  const headR = Math.max(5.0, s * 0.38);
  const outlineStyle = isGhost ? undefined : 'rgba(9, 13, 22, 0.72)';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Growing body aura envelope & rising energy wisps for streaking opponent ghost
  if (isGhost && streak >= 1) {
    const bodyMidX = (shoulderCenter.x + hip.x) * 0.5;
    const bodyMidY = (shoulderCenter.y + hip.y) * 0.5;
    const auraPulse = 0.86 + 0.14 * Math.sin(clockTime * (4 + Math.min(streak, 10) * 0.7));
    const auraRadius = s * (1.25 + ghostAuraPower * 1.65) * auraPulse;

    ctx.save();
    const auraGrad = ctx.createRadialGradient(
      bodyMidX,
      bodyMidY,
      s * 0.15,
      bodyMidX,
      bodyMidY,
      auraRadius
    );
    auraGrad.addColorStop(
      0,
      `rgba(${ghostAuraColors.primary}, ${0.22 + ghostAuraPower * 0.42})`
    );
    auraGrad.addColorStop(
      0.48,
      `rgba(${ghostAuraColors.secondary}, ${0.12 + ghostAuraPower * 0.28})`
    );
    auraGrad.addColorStop(1, `rgba(${ghostAuraColors.secondary}, 0)`);
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.ellipse(bodyMidX, bodyMidY, auraRadius * 0.78, auraRadius * 1.18, 0, 0, Math.PI * 2);
    ctx.fill();

    // Animated rising aura wisps scaling in count & height with streak
    if (streak >= 2) {
      const wispCount = 3 + Math.min(9, streak);
      for (let i = 0; i < wispCount; i++) {
        const phase = (clockTime * (0.9 + ghostAuraPower * 1.1) + i / wispCount) % 1;
        const angle = i * 2.39996 + clockTime * 1.8;
        const spread = s * (0.42 + ghostAuraPower * 0.62) * (1 - phase * 0.35);
        const wx = bodyMidX + Math.cos(angle) * spread;
        const wy = hip.y + s * 0.4 - phase * s * (1.8 + ghostAuraPower * 1.5);
        const wr = Math.max(1.4, s * (0.065 + ghostAuraPower * 0.055) * (1 - phase));
        ctx.fillStyle = `rgba(${i % 2 === 0 ? ghostAuraColors.primary : ghostAuraColors.secondary}, ${(1 - phase) * (0.45 + ghostAuraPower * 0.45)})`;
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Dynamic heat signature shimmer on shooter (faint orange -> amber -> yellow -> brilliant white at max streak)
  let heatHex = '#F97316';
  let heatPower2D = 0;
  if (!isGhost && streak >= 1) {
    heatPower2D = Math.min(1, streak / 12);
    const lerpRgb = (a: [number, number, number], b: [number, number, number], u: number): [number, number, number] => [
      Math.round(a[0] + (b[0] - a[0]) * u),
      Math.round(a[1] + (b[1] - a[1]) * u),
      Math.round(a[2] + (b[2] - a[2]) * u),
    ];
    let rgb: [number, number, number];
    if (heatPower2D < 0.25) {
      rgb = lerpRgb([234, 88, 12], [249, 115, 22], heatPower2D / 0.25);
    } else if (heatPower2D < 0.55) {
      rgb = lerpRgb([249, 115, 22], [251, 191, 36], (heatPower2D - 0.25) / 0.3);
    } else if (heatPower2D < 0.82) {
      rgb = lerpRgb([251, 191, 36], [254, 240, 138], (heatPower2D - 0.55) / 0.27);
    } else {
      rgb = lerpRgb([254, 240, 138], [255, 255, 255], (heatPower2D - 0.82) / 0.18);
    }
    heatHex = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    const coreRgb = lerpRgb(rgb, [255, 255, 255], Math.min(1, heatPower2D * 0.65));

    const bodyMidX = (shoulderCenter.x + hip.x) * 0.5;
    const bodyMidY = (shoulderCenter.y + hip.y) * 0.5;
    const shimmerPulse =
      0.84 + 0.16 * Math.sin(clockTime * (6.0 + heatPower2D * 10.0)) * Math.cos(clockTime * 3.5);
    const heatRadius = s * (1.05 + heatPower2D * 1.35) * shimmerPulse;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const heatGrad = ctx.createRadialGradient(
      bodyMidX,
      bodyMidY,
      s * 0.1,
      bodyMidX,
      bodyMidY,
      heatRadius
    );
    heatGrad.addColorStop(
      0,
      `rgba(${coreRgb[0]}, ${coreRgb[1]}, ${coreRgb[2]}, ${(0.1 + heatPower2D * 0.44) * shimmerPulse})`
    );
    heatGrad.addColorStop(
      0.52,
      `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(0.06 + heatPower2D * 0.28) * shimmerPulse})`
    );
    heatGrad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
    ctx.fillStyle = heatGrad;
    ctx.beginPath();
    ctx.ellipse(bodyMidX, bodyMidY, heatRadius * 0.72, heatRadius * 1.24, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rising shimmering thermal convection ribbons
    const ribbonCount = 2 + Math.min(6, Math.floor(streak * 0.6));
    ctx.lineCap = 'round';
    for (let rIdx = 0; rIdx < ribbonCount; rIdx++) {
      const rPhase = (clockTime * (1.0 + heatPower2D * 1.25) + rIdx / ribbonCount) % 1;
      const lateral = Math.sin(rIdx * 2.1 + clockTime * 2.4) * s * (0.42 + heatPower2D * 0.32);
      const xBase = bodyMidX + lateral;
      const yBottom = hip.y + s * 0.25 - rPhase * s * (1.85 + heatPower2D * 1.1);
      const segH = s * (0.42 + heatPower2D * 0.35);
      const swayX = Math.sin(clockTime * 8.5 + rPhase * 8.0 + rIdx) * s * 0.14;
      ctx.strokeStyle = `rgba(${coreRgb[0]}, ${coreRgb[1]}, ${coreRgb[2]}, ${(1 - rPhase) * (0.14 + heatPower2D * 0.42)})`;
      ctx.lineWidth = Math.max(1.2, s * (0.045 + heatPower2D * 0.055) * (1 - rPhase * 0.5));
      ctx.beginPath();
      ctx.moveTo(xBase, yBottom);
      ctx.quadraticCurveTo(xBase + swayX, yBottom - segH * 0.5, xBase - swayX * 0.6, yBottom - segH);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.globalAlpha = isGhost ? Math.min(0.92, alpha + ghostAuraPower * 0.34) : alpha;

  const activeStroke = isGhost && streak >= 3 ? ghostAuraColors.hex : strokeColor;
  if (!isMobilePerf) {
    if (isGhost && streak >= 2) {
      ctx.shadowColor = ghostAuraColors.hex;
      ctx.shadowBlur = Math.min(24, s * (0.28 + ghostAuraPower * 0.75));
    } else if (!isGhost && streak >= 1) {
      ctx.shadowColor = heatHex;
      ctx.shadowBlur = Math.min(26, s * (0.14 + heatPower2D * 0.68));
    }
  }

  // Subtle speed streaks trailing behind runner while sprinting
  if (isSprinting && runMix > 0.35 && !isGhost) {
    ctx.save();
    ctx.lineCap = 'round';
    const streakSpecs = [
      { z: bodyZ + 5.1, lat: 0.45, len: 1.55 },
      { z: bodyZ + 3.6, lat: -0.5, len: 1.95 },
      { z: bodyZ + 2.0, lat: 0.35, len: 1.35 },
    ];
    for (let i = 0; i < streakSpecs.length; i++) {
      const sp = streakSpecs[i];
      const pStart = projectPoint(basis, {
        x: sx + rx * sp.lat - fx * 0.45,
        y: sy + ry * sp.lat - fy * 0.45,
        z: sp.z,
      });
      const pEnd = projectPoint(basis, {
        x: sx + rx * sp.lat - fx * (0.45 + sp.len * runMix),
        y: sy + ry * sp.lat - fy * (0.45 + sp.len * runMix),
        z: sp.z,
      });
      if (!pStart.visible || !pEnd.visible) continue;
      ctx.strokeStyle = i === 1 ? accentColor : 'rgba(244, 239, 230, 0.72)';
      ctx.globalAlpha = alpha * runMix * (i === 1 ? 0.34 : 0.22);
      ctx.lineWidth = Math.max(1.2, lineW * 0.38);
      ctx.beginPath();
      ctx.moveTo(pStart.x, pStart.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Compute 5+ streak orbiting particle flares (back-half behind body, front-half in front)
  const flareFront: Array<{
    hx: number;
    hy: number;
    tx: number;
    ty: number;
    r: number;
    alpha: number;
    coreHex: string;
    tailHex: string;
  }> = [];
  if (!isGhost && streak >= 5) {
    const flareIntensity = Math.min(1, (streak - 5) / 6);
    const coreHex = streak >= 9 ? '#FFFBEB' : '#FEF08A';
    const tailHex = streak >= 9 ? '#FBBF24' : streak >= 7 ? '#F59E0B' : '#FB923C';
    const orbitZ = sz + 3.45;

    const drawFlareParticle = (
      hx: number,
      hy: number,
      tx: number,
      ty: number,
      r: number,
      pAlpha: number
    ) => {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.globalAlpha = pAlpha * 0.72;
      ctx.strokeStyle = tailHex;
      ctx.lineWidth = r * 1.45;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();

      ctx.globalAlpha = pAlpha * 0.95;
      ctx.fillStyle = coreHex;
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    for (let i = 0; i < 10; i++) {
      const ring = i % 2;
      const slot = Math.floor(i / 2);
      const slotFrac = (slot / 5) * Math.PI * 2;
      const dirSign = ring === 0 ? 1 : -1;
      const omega = dirSign * ((ring === 0 ? 3.8 : 3.2) + flareIntensity * 1.65);
      const angle = slotFrac + clockTime * omega;
      const baseRad = (ring === 0 ? 1.56 : 1.82) + 0.14 * Math.sin(clockTime * 3.6 + i * 1.3);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const tiltHeight = ring === 0 ? 0.68 * sinA : -0.78 * cosA;
      const bob = Math.sin(clockTime * 4.5 + i * 1.7) * 0.22;

      const wx = sx + cosA * baseRad;
      const wy = sy + sinA * baseRad;
      const wz = orbitZ + (ring === 0 ? 0.18 : -0.15) + tiltHeight + bob;

      const tanX = -sinA * baseRad * omega;
      const tanY = cosA * baseRad * omega;
      const tanZ = (ring === 0 ? 0.68 * cosA : 0.78 * sinA) * omega;
      const tLen = Math.hypot(tanX, tanY, tanZ) || 1;

      const pHead = projectPoint(basis, { x: wx, y: wy, z: wz });
      const pTail = projectPoint(basis, {
        x: wx - (tanX / tLen) * (0.48 + flareIntensity * 0.24),
        y: wy - (tanY / tLen) * (0.48 + flareIntensity * 0.24),
        z: wz - (tanZ / tLen) * (0.48 + flareIntensity * 0.24),
      });
      if (!pHead.visible || !pTail.visible) continue;

      const pulseScale = 0.78 + 0.36 * Math.sin(clockTime * 9.5 + i * 2.1) + flareIntensity * 0.24;
      const radius = Math.max(2.1, pHead.scale * 0.088 * pulseScale);
      const pAlpha = alpha * (0.75 + flareIntensity * 0.25);

      if (pHead.depth >= hip.depth) {
        drawFlareParticle(pHead.x, pHead.y, pTail.x, pTail.y, radius, pAlpha);
      } else {
        flareFront.push({
          hx: pHead.x,
          hy: pHead.y,
          tx: pTail.x,
          ty: pTail.y,
          r: radius,
          alpha: pAlpha,
          coreHex,
          tailHex,
        });
      }
    }
  }

  // 1. Stick Legs (hip -> knee -> ankle -> toe) + athletic sneaker accents
  drawStickLimb(ctx, [hip, kneeL, ankleL, toeL], lineW, activeStroke, outlineStyle);
  drawStickLimb(ctx, [hip, kneeR, ankleR, toeR], lineW, activeStroke, outlineStyle);
  if (ankleL.visible && toeL.visible) {
    drawStickLimb(ctx, [ankleL, toeL], Math.max(2.4, lineW * 1.15), accentColor);
  }
  if (ankleR.visible && toeR.visible) {
    drawStickLimb(ctx, [ankleR, toeR], Math.max(2.4, lineW * 1.15), accentColor);
  }

  // 2. Stick Spine, Neck & Shoulder Bar
  drawStickLimb(ctx, [hip, shoulderCenter, head], lineW * 1.08, activeStroke, outlineStyle);
  drawStickLimb(ctx, [shoulderL, shoulderCenter, shoulderR], lineW, activeStroke, outlineStyle);

  // 3. Guide Arm (left) & Shooting Arm (right)
  drawStickLimb(
    ctx,
    [shoulderL, elbowL, wristL, handL],
    lineW * 0.9,
    activeStroke,
    outlineStyle
  );
  drawStickLimb(
    ctx,
    [shoulderR, elbowR, wristR, handR],
    lineW * 0.92,
    activeStroke,
    outlineStyle
  );

  // Crisp gooseneck follow-through snap tip on release (wrist flexion toward hoop)
  if (ft > 0.08 && handR.visible && wristR.visible) {
    const snapAmount = Math.min(1, ft * 1.9);
    const snapWorld: Vec3 = {
      x: handRWorld.x + fx * (0.3 * snapAmount),
      y: handRWorld.y + fy * (0.3 * snapAmount),
      z: handRWorld.z - 0.36 * snapAmount,
    };
    const snapPt = projectPoint(basis, snapWorld);
    if (snapPt.visible) {
      drawStickLimb(ctx, [handR, snapPt], Math.max(1.9, lineW * 0.68), activeStroke, outlineStyle);
    }
  }

  // 3b. Shooting Arm Compression Sleeve & Wristbands (2D fallback rendering)
  if (!isGhost) {
    const sleeveMode = avatarCustomisation?.shootingSleeve ?? 'FULL';
    if (sleeveMode === 'FULL') {
      drawStickLimb(ctx, [shoulderR, elbowR, wristR], lineW * 1.02, '#0D131F');
    } else if (sleeveMode === 'FOREARM') {
      drawStickLimb(ctx, [elbowR, wristR], lineW * 0.98, '#0D131F');
    }

    const wbMode = avatarCustomisation?.wristbands ?? 'BOTH';
    ctx.fillStyle = accentColor;
    if (wbMode !== 'NONE' && wristR.visible) {
      ctx.beginPath();
      ctx.arc(wristR.x, wristR.y, Math.max(2.2, lineW * 0.65), 0, Math.PI * 2);
      ctx.fill();
    }
    if (wbMode === 'BOTH' && wristL.visible) {
      ctx.beginPath();
      ctx.arc(wristL.x, wristL.y, Math.max(2.2, lineW * 0.65), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle joint dots at knees/elbows/shoulders for clean articulation
  const kneeMode = isGhost ? 'NONE' : (avatarCustomisation?.kneeSleeves ?? 'BOTH');
  ctx.fillStyle = accentColor;
  for (const jt of [hip, shoulderL, shoulderR, elbowL, elbowR]) {
    if (!jt.visible) continue;
    ctx.beginPath();
    ctx.arc(jt.x, jt.y, Math.max(1.8, lineW * 0.58), 0, Math.PI * 2);
    ctx.fill();
  }
  if (kneeL.visible) {
    ctx.fillStyle = kneeMode === 'BOTH' ? '#0D131F' : accentColor;
    ctx.beginPath();
    ctx.arc(kneeL.x, kneeL.y, Math.max(2.0, lineW * (kneeMode === 'BOTH' ? 0.72 : 0.58)), 0, Math.PI * 2);
    ctx.fill();
  }
  if (kneeR.visible) {
    ctx.fillStyle = kneeMode !== 'NONE' ? '#0D131F' : accentColor;
    ctx.beginPath();
    ctx.arc(kneeR.x, kneeR.y, Math.max(2.0, lineW * (kneeMode !== 'NONE' ? 0.72 : 0.58)), 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Stick Figure Head (clean circle + custom headband + eyewear)
  ctx.fillStyle = isGhost ? 'rgba(15, 23, 42, 0.55)' : '#141B29';
  ctx.beginPath();
  ctx.arc(head.x, head.y, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = activeStroke;
  ctx.lineWidth = Math.max(2.2, lineW * 0.92);
  ctx.stroke();

  if (!isGhost) {
    const hbStyle = avatarCustomisation?.headbandStyle ?? 'CLASSIC';
    if (hbStyle !== 'NONE') {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(1.8, headR * (hbStyle === 'WIDE' ? 0.38 : 0.24));
      ctx.beginPath();
      ctx.moveTo(head.x - headR * 0.92, head.y - headR * 0.22);
      ctx.lineTo(head.x + headR * 0.92, head.y - headR * 0.22);
      ctx.stroke();
    }

    const eyeStyle = avatarCustomisation?.eyewear ?? 'NONE';
    if (eyeStyle === 'VISOR') {
      ctx.fillStyle = 'rgba(11, 18, 32, 0.85)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(1.2, headR * 0.12);
      ctx.beginPath();
      ctx.roundRect(head.x - headR * 0.72, head.y - headR * 0.06, headR * 1.44, headR * 0.36, 3);
      ctx.fill();
      ctx.stroke();
    } else if (eyeStyle === 'GOGGLES') {
      ctx.fillStyle = 'rgba(11, 18, 32, 0.85)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(1.2, headR * 0.12);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(head.x + side * headR * 0.34, head.y + headR * 0.08, headR * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // 5. Held or Procedural Dribbling Basketball
  if (heldBall && ft <= 0.01 && (isHoldingShot || sz < 0.35)) {
    if (isDribbling) {
      const dribbleBallPos: Vec3 = {
        x: sx + rx * dribbleLat + fx * dribbleFwd,
        y: sy + ry * dribbleLat + fy * dribbleFwd,
        z: BALL_RADIUS + dribbleBounce * dribblePeakZ,
      };
      const dbShadow = projectPoint(basis, {
        x: dribbleBallPos.x,
        y: dribbleBallPos.y,
        z: 0.02,
      });
      if (dbShadow.visible) {
        const proximity = 1 - dribbleBounce * 0.55;
        const sr = BALL_RADIUS * dbShadow.scale * (0.78 + 0.32 * (1 - dribbleBounce));
        ctx.save();
        ctx.fillStyle = `rgba(6, 8, 12, ${(0.52 * proximity).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(dbShadow.x, dbShadow.y, sr * 1.12, sr * 0.52, 0, 0, Math.PI * 2);
        ctx.fill();
        if (dribbleBounce < 0.18) {
          ctx.strokeStyle =
            dribbleTier >= 3
              ? 'rgba(245, 158, 11, 0.55)'
              : dribbleTier >= 2
                ? 'rgba(249, 99, 28, 0.45)'
                : 'rgba(255, 255, 255, 0.24)';
          ctx.lineWidth = Math.max(1.1, dbShadow.scale * 0.055);
          ctx.beginPath();
          ctx.ellipse(
            dbShadow.x,
            dbShadow.y,
            sr * (1.35 + (0.18 - dribbleBounce) * 2.1),
            sr * (0.65 + (0.18 - dribbleBounce) * 1.05),
            0,
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
        ctx.restore();
      }
      const db = projectPoint(basis, dribbleBallPos);
      if (db.visible) {
        const squash = dribbleBounce < 0.09 ? 1 - (0.09 - dribbleBounce) * 1.15 : 1;
        ctx.save();
        if (squash < 0.995) {
          ctx.translate(db.x, db.y);
          ctx.scale(2 - squash, squash);
          ctx.translate(-db.x, -db.y);
        }
        drawBasketballSprite(
          ctx,
          db.x,
          db.y,
          BALL_RADIUS * db.scale,
          heldBall.isMoney,
          clockTime * (4.8 + dribbleTier * 2.4),
          streak >= 6 ? 1.15 : streak >= 3 ? 0.85 : 0,
          isGhost,
          isGhost ? 'classic_leather' : ballSkin,
          clockTime,
          isMobilePerf
        );
        ctx.restore();
      }
    } else {
      // Ball sits snugly between the shooting palm and cradling guide hand
      const heldBallPos: Vec3 = {
        x: handRWorld.x * 0.64 + handLWorld.x * 0.36 + fx * 0.14,
        y: handRWorld.y * 0.64 + handLWorld.y * 0.36 + fy * 0.14,
        z: handRWorld.z + BALL_RADIUS * 0.72,
      };
      const hb = projectPoint(basis, heldBallPos);
      if (hb.visible) {
        drawBasketballSprite(
          ctx,
          hb.x,
          hb.y,
          BALL_RADIUS * hb.scale,
          heldBall.isMoney,
          0.35 + (isHoldingShot ? shotRiseProgress * 0.45 : 0),
          streak >= 3 ? 0.8 : 0,
          isGhost,
          isGhost ? 'classic_leather' : ballSkin,
          clockTime,
          isMobilePerf
        );
      }
    }
  }

  // Front-half orbiting streak flare particles (depth < hip.depth)
  if (flareFront.length > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const fp of flareFront) {
      ctx.globalAlpha = fp.alpha * 0.72;
      ctx.strokeStyle = fp.tailHex;
      ctx.lineWidth = fp.r * 1.45;
      ctx.beginPath();
      ctx.moveTo(fp.tx, fp.ty);
      ctx.lineTo(fp.hx, fp.hy);
      ctx.stroke();

      ctx.globalAlpha = fp.alpha * 0.95;
      ctx.fillStyle = fp.coreHex;
      ctx.beginPath();
      ctx.arc(fp.hx, fp.hy, fp.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawShooter(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  state: RenderState
): void {
  let heldBall: { isMoney: boolean } | null = null;
  if (state.phase === 'TITLE') {
    heldBall = { isMoney: false };
  } else if (
    (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN') &&
    !state.isMovingToRack &&
    state.currentRack < RACK_CONFIGS.length &&
    state.currentBall < getRackBallCount(state.currentRack)
  ) {
    const slotIndex = getSlotIndex(state.currentRack, state.currentBall);
    const slot = state.ballsRecord[slotIndex];
    if (slot && slot.status === 'PENDING') {
      heldBall = { isMoney: slot.isMoney };
    }
  }

  const isDribbling =
    Boolean(heldBall) &&
    (state.shooterAnimState === 'DRIBBLING' ||
      (!state.isMovingToRack &&
        (state.runBlend ?? 0) < 0.1 &&
        !state.isHoldingShot &&
        state.followThroughAmount <= 0.05 &&
        state.shooterZ <= 0.08 &&
        (state.ballPickupBlend ?? 0) <= 0.05));

  drawAthleteModel(ctx, basis, {
    pos: state.shooterPos,
    z: state.shooterZ,
    facing: state.shooterFacing,
    runPhase: state.runPhase,
    runBlend: state.runBlend,
    isMoving: state.isMovingToRack,
    isDribbling,
    dribbleBlend: state.dribbleBlend ?? (isDribbling ? 1 : 0),
    gatherAmount: state.gatherAmount,
    followThroughAmount: state.followThroughAmount,
    landingSquat: state.landingSquat ?? 0,
    ballPickupBlend: state.ballPickupBlend ?? 0,
    isHoldingShot: state.isHoldingShot,
    meterValue: state.meterValue,
    streak: state.streak,
    clockTime: state.clockTime,
    strokeColor: '#F4EFE6',
    accentColor: state.avatarCustomisation?.accentColor ?? '#00ffaa',
    alpha: 1.0,
    heldBall,
    ballSkin: state.ballSkin ?? 'classic_leather',
    avatarCustomisation: state.avatarCustomisation,
    isMobilePerf: Boolean(state.isMobilePerf),
  });
}

function drawOpponentGhost(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  ghost: OpponentGhostState,
  clockTime: number,
  isMobilePerf = false
): void {
  const ghostMoving = Boolean(ghost.isMoving);
  const ghostDribbling = !ghostMoving && ghost.z <= 0.08 && ghost.followThrough <= 0.05;
  drawAthleteModel(ctx, basis, {
    pos: ghost.pos,
    z: ghost.z,
    facing: ghost.facing,
    runPhase: ghost.runPhase ?? 0,
    runBlend: ghost.runBlend ?? (ghostMoving ? 1 : 0),
    isMoving: ghostMoving,
    isDribbling: ghostDribbling,
    dribbleBlend: ghostDribbling ? 1 : 0,
    gatherAmount: 0,
    followThroughAmount: ghost.followThrough,
    isHoldingShot: false,
    meterValue: 0,
    streak: ghost.streak,
    clockTime,
    strokeColor: '#93C5FD',
    accentColor: ghost.streak >= 6 ? '#FBBF24' : '#38BDF8',
    alpha: 0.56,
    heldBall: ghostDribbling ? { isMoney: false } : null,
    isGhost: true,
    isMobilePerf,
  });
}

function drawShotMeter(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  viewportWidth: number,
  viewportHeight: number,
  state: RenderState
): void {
  const isPracticeGuide =
    state.mode === 'PRACTICE' && (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN');
  const showActiveMeter = state.isHoldingShot || state.meterFeedbackTimer > 0 || isPracticeGuide;
  const hasRackBallReady =
    state.phase === 'PLAYING' &&
    !state.isMovingToRack &&
    state.currentRack < RACK_CONFIGS.length &&
    state.currentBall < getRackBallCount(state.currentRack);

  const anchorProj = projectPoint(basis, {
    x: state.shooterPos.x,
    y: state.shooterPos.y,
    z: state.shooterZ + 4.9,
  });
  if (!anchorProj.visible) return;

  const isCompact = viewportWidth < 560;
  const radius = isCompact ? 48 : 60;
  const placeLeft = anchorProj.x > viewportWidth * 0.52;
  const offsetX = (placeLeft ? -1 : 1) * Math.max(isCompact ? 46 : 58, anchorProj.scale * 2.7);
  const rawMx = anchorProj.x + offsetX;
  const rawMy = anchorProj.y - 12;

  const mx = Math.max(radius + 22, Math.min(viewportWidth - radius - 22, rawMx));
  const my = Math.max(radius + 108, Math.min(viewportHeight - 54, rawMy));

  if (!showActiveMeter && !hasRackBallReady) {
    if (state.isMovingToRack && state.phase === 'PLAYING') {
      ctx.save();
      const moveText = 'MOVING TO NEXT RACK';
      ctx.font = `800 ${isCompact ? 10 : 11}px "Space Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const promptW = ctx.measureText(moveText).width + 16;
      const promptH = 22;
      const px = Math.max(10, Math.min(viewportWidth - promptW - 10, mx - promptW * 0.5));
      const py = my - 10 - promptH * 0.5;
      ctx.fillStyle = 'rgba(3, 5, 9, 0.96)';
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      roundedRectPath(ctx, px, py, promptW, promptH, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FEF08A';
      ctx.fillText(moveText, px + promptW * 0.5, py + promptH * 0.5 + 0.5);
      ctx.restore();
    }
    return;
  }

  const startAngle = Math.PI * 0.78;
  const endAngle = Math.PI * 1.44;
  const span = endAngle - startAngle;

  const hasLiveOrFeedback = state.isHoldingShot || state.meterFeedbackTimer > 0;
  const activeVal = state.isHoldingShot
    ? state.meterValue
    : state.meterFeedbackTimer > 0
      ? state.lastReleaseMeter
      : 0;
  const clampedVal = Math.max(0, Math.min(1.06, activeVal));

  const diff = state.difficulty;
  const makeStart = Math.max(0, METER_PERFECT_CENTER - diff.makeHalfWindow);
  const makeEnd = Math.min(1, METER_PERFECT_CENTER + diff.makeHalfWindow);
  const perfStart = Math.max(0, METER_PERFECT_CENTER - diff.perfectHalfWindow);
  const perfEnd = Math.min(1, METER_PERFECT_CENTER + diff.perfectHalfWindow);

  const perfStartAngle = startAngle + perfStart * span;
  const perfEndAngle = startAngle + perfEnd * span;
  const perfCenterAngle = startAngle + METER_PERFECT_CENTER * span;

  const inPerf = hasLiveOrFeedback && clampedVal >= perfStart && clampedVal <= perfEnd;
  const inMake = hasLiveOrFeedback && clampedVal >= makeStart && clampedVal <= makeEnd;
  const approachingPerf =
    state.isHoldingShot && clampedVal >= perfStart - 0.14 && clampedVal < perfStart;

  const isLowStamina = state.phase === 'PLAYING' && state.stamina < STAMINA_LOW_THRESHOLD;

  ctx.save();
  ctx.lineCap = 'round';
  if (!showActiveMeter) {
    ctx.globalAlpha = isLowStamina ? 0.94 : 0.76;
  }

  // Practice mode golden outer halo behind the Perfect Release Window
  if (isPracticeGuide) {
    const pulse = 0.5 + 0.5 * Math.sin(state.clockTime * (inPerf ? 18 : 5.5));
    ctx.strokeStyle = inPerf
      ? `rgba(253, 224, 71, ${0.65 + pulse * 0.3})`
      : approachingPerf
        ? `rgba(245, 158, 11, ${0.42 + pulse * 0.25})`
        : `rgba(245, 158, 11, ${0.24 + pulse * 0.14})`;
    ctx.lineWidth = (isCompact ? 18 : 22) + (inPerf ? 4 : 0);
    ctx.beginPath();
    ctx.arc(mx, my, radius, perfStartAngle, perfEndAngle);
    ctx.stroke();
  }

  if (isLowStamina) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = isCompact ? 19 : 22;
    ctx.beginPath();
    ctx.arc(mx, my, radius, startAngle, endAngle);
    ctx.stroke();
  }

  ctx.strokeStyle = isLowStamina ? '#020305' : 'rgba(3, 5, 9, 0.96)';
  ctx.lineWidth = isLowStamina ? (isCompact ? 16 : 19) : isCompact ? 15 : 17;
  ctx.beginPath();
  ctx.arc(mx, my, radius, startAngle, endAngle);
  ctx.stroke();

  ctx.strokeStyle = isLowStamina ? 'rgba(255, 255, 255, 0.44)' : 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = isCompact ? 9 : 11;
  ctx.beginPath();
  ctx.arc(mx, my, radius, startAngle, endAngle);
  ctx.stroke();

  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = isCompact ? 9 : 11;
  ctx.beginPath();
  ctx.arc(mx, my, radius, startAngle + makeStart * span, startAngle + makeEnd * span);
  ctx.stroke();

  ctx.strokeStyle = isPracticeGuide && inPerf ? '#FDE047' : '#F59E0B';
  ctx.lineWidth = isPracticeGuide ? (isCompact ? 12 : 14) : isCompact ? 10 : 12;
  ctx.beginPath();
  ctx.arc(mx, my, radius, perfStartAngle, perfEndAngle);
  ctx.stroke();

  // Practice mode crisp Perfect Window bracket boundaries & center sweet-spot tick
  if (isPracticeGuide) {
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#FEF08A';
    ctx.lineWidth = 2;
    for (const boundaryAngle of [perfStartAngle, perfEndAngle]) {
      ctx.beginPath();
      ctx.moveTo(
        mx + Math.cos(boundaryAngle) * (radius - 9),
        my + Math.sin(boundaryAngle) * (radius - 9)
      );
      ctx.lineTo(
        mx + Math.cos(boundaryAngle) * (radius + 9),
        my + Math.sin(boundaryAngle) * (radius + 9)
      );
      ctx.stroke();
    }

    // Sweet-spot diamond/tick at METER_PERFECT_CENTER
    const spotX = mx + Math.cos(perfCenterAngle) * (radius + 13);
    const spotY = my + Math.sin(perfCenterAngle) * (radius + 13);
    ctx.fillStyle = inPerf ? '#FDE047' : '#F59E0B';
    ctx.beginPath();
    ctx.arc(spotX, spotY, inPerf ? 4.5 : 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = 'round';
  }

  if (hasLiveOrFeedback) {
    const fillAngle = startAngle + Math.min(1.03, clampedVal) * span;
    const tipColor = inPerf ? '#FDE047' : inMake ? '#34D399' : '#FFFFFF';
    ctx.strokeStyle = tipColor;
    ctx.lineWidth = isCompact ? 5 : 5.5;
    ctx.beginPath();
    ctx.arc(mx, my, radius, startAngle, fillAngle);
    ctx.stroke();

    const nx1 = mx + Math.cos(fillAngle) * (radius - 10);
    const ny1 = my + Math.sin(fillAngle) * (radius - 10);
    const nx2 = mx + Math.cos(fillAngle) * (radius + 10);
    const ny2 = my + Math.sin(fillAngle) * (radius + 10);
    ctx.strokeStyle = '#030508';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(nx1, ny1);
    ctx.lineTo(nx2, ny2);
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(nx1, ny1);
    ctx.lineTo(nx2, ny2);
    ctx.stroke();

    const tipX = mx + Math.cos(fillAngle) * radius;
    const tipY = my + Math.sin(fillAngle) * radius;
    ctx.fillStyle = tipColor;
    ctx.beginPath();
    ctx.arc(tipX, tipY, isCompact ? 3.8 : 4.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Practice mode callout badge pointing to the Perfect Release Window
  if (isPracticeGuide) {
    const labelText = state.isHoldingShot
      ? inPerf
        ? 'NOW! RELEASE!'
        : clampedVal > perfEnd
          ? 'PAST GOLD · RELEASE'
          : approachingPerf
            ? 'ALMOST THERE...'
            : 'HOLD TO GOLD'
      : 'PERFECT WINDOW';
    const badgeColor =
      state.isHoldingShot && inPerf
        ? '#FEF08A'
        : state.isHoldingShot && clampedVal > perfEnd
          ? '#FECACA'
          : '#FDE047';

    ctx.font = `800 ${isCompact ? 10 : 11}px "Space Mono", "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW = ctx.measureText(labelText).width;

    const pointerTargetX = mx + Math.cos(perfCenterAngle) * (radius + 17);
    const pointerTargetY = my + Math.sin(perfCenterAngle) * (radius + 17);
    const badgeW = Math.max(isCompact ? 96 : 112, Math.ceil(textW) + 20);
    const badgeH = 22;
    const rawBadgeX = mx - badgeW * 0.5;
    const badgeX = Math.max(10, Math.min(viewportWidth - badgeW - 10, rawBadgeX));
    const badgeY = Math.max(82, my - radius - 36);

    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(badgeX + badgeW * 0.5, badgeY + badgeH);
    ctx.lineTo(pointerTargetX, pointerTargetY);
    ctx.stroke();

    ctx.fillStyle =
      state.isHoldingShot && inPerf ? '#FEF08A' : 'rgba(3, 5, 9, 0.97)';
    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    roundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = state.isHoldingShot && inPerf ? '#030508' : badgeColor;
    ctx.fillText(labelText, badgeX + badgeW * 0.5, badgeY + badgeH * 0.5 + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  if (!state.isHoldingShot && state.meterFeedbackTimer > 0 && state.lastReleaseLabel) {
    ctx.font = `800 ${isCompact ? 12 : 13}px "Syne", "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fbW = ctx.measureText(state.lastReleaseLabel).width + 18;
    const fbH = 24;
    const fbX = Math.max(10, Math.min(viewportWidth - fbW - 10, mx - fbW * 0.5));
    const fbY = my + 12;
    ctx.fillStyle = 'rgba(3, 5, 9, 0.95)';
    ctx.strokeStyle = state.lastReleaseColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    roundedRectPath(ctx, fbX, fbY, fbW, fbH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = state.lastReleaseColor;
    ctx.fillText(state.lastReleaseLabel, fbX + fbW * 0.5, fbY + fbH * 0.5 + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  ctx.restore();
}

function drawTrailParticle(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  scale: number,
  pt: Particle
): void {
  const t = Math.max(0, Math.min(1, pt.life / pt.maxLife));
  const fade = t * t;
  const r = Math.max(1.4, pt.size * scale * 0.14 * (0.4 + 0.6 * t));

  ctx.save();
  if (pt.shape === 'spark') {
    const angle = pt.rot ?? Math.atan2(-pt.vz, pt.vx || 0.01);
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.globalAlpha = fade * 0.34;
    ctx.fillStyle = pt.glowColor ?? pt.color;
    ctx.fillRect(-r * 2.8, -r * 0.7, r * 5.6, r * 1.4);

    ctx.globalAlpha = fade * 0.94;
    ctx.fillStyle = pt.color;
    ctx.fillRect(-r * 2.1, -r * 0.34, r * 4.2, r * 0.68);
  } else if (pt.shape === 'confetti') {
    const w = Math.max(2.6, r * 2.1);
    const h = Math.max(1.2, w * 0.55 * Math.abs(Math.cos((pt.rot ?? 0) * 1.5)));
    ctx.translate(px, py);
    ctx.rotate(pt.rot ?? 0);
    ctx.globalAlpha = fade * 0.3;
    ctx.fillStyle = pt.glowColor ?? pt.color;
    ctx.fillRect(-w * 0.7, -h * 0.7, w * 1.4, h * 1.4);

    ctx.globalAlpha = fade * 0.92;
    ctx.fillStyle = pt.color;
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
  } else {
    ctx.globalAlpha = fade * 0.28;
    ctx.fillStyle = pt.glowColor ?? pt.color;
    ctx.beginPath();
    ctx.arc(px, py, r * 2.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = fade * 0.88;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  particles: Particle[]
): void {
  if (particles.length === 0) return;
  ctx.save();
  for (const pt of particles) {
    if (pt.isTrail) continue;
    const p = projectPoint(basis, { x: pt.x, y: pt.y, z: pt.z });
    if (!p.visible) continue;
    const alpha = Math.max(0, Math.min(1, pt.life / pt.maxLife));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pt.color;

    if (pt.shape === 'confetti') {
      const w = Math.max(3, pt.size * p.scale * 0.34);
      const tumble = Math.cos((pt.rot ?? 0) * 1.6);
      const h = Math.max(1.2, w * (pt.aspect ?? 0.55) * Math.abs(tumble));
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(pt.rot ?? 0);
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    } else if (pt.shape === 'spark') {
      const r = Math.max(1.6, pt.size * p.scale * 0.16);
      const angle = Math.atan2(-pt.vz, pt.vx || 0.01);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(angle);
      if (pt.glowColor) {
        ctx.globalAlpha = alpha * 0.34;
        ctx.fillStyle = pt.glowColor;
        ctx.fillRect(-r * 2.8, -r * 0.85, r * 5.6, r * 1.7);
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.fillRect(-r * 2.2, -r * 0.55, r * 4.4, r * 1.1);
      ctx.restore();
    } else {
      const r = Math.max(1.5, pt.size * p.scale * 0.14);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBackgroundCallout(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  viewportWidth: number,
  viewportHeight: number,
  hoopPos: Vec3,
  c: FloatingCallout,
  isMobilePerf = false
): void {
  const progress = Math.max(0, Math.min(1, 1 - c.life / c.maxLife));
  const fadeAlpha = c.life < 0.24 ? c.life / 0.24 : 1;
  const alpha = Math.max(0, Math.min(0.84, fadeAlpha * 0.84));
  const p = projectPoint(basis, {
    x: c.worldPos.x,
    y: c.worldPos.y,
    z: c.worldPos.z + progress * 0.65,
  });
  if (!p.visible) return;

  const isCompact = viewportWidth < 560;
  const distScale = Math.max(0.84, Math.min(1.12, p.scale / 13.5));
  const mainSize = Math.round((isCompact ? 13 : 15) * distScale);
  const subSize = Math.round((isCompact ? 9 : 10) * distScale);
  const subOffset = Math.round(mainSize * 0.95);

  // Guarantee alerts sit strictly above the top edge of the backboard across all racks & replay heights
  const oz = hoopPos.z - HOOP_POS.z;
  const backboardTopProj = projectPoint(basis, {
    x: hoopPos.x,
    y: hoopPos.y + (BACKBOARD_Y - HOOP_POS.y),
    z: BACKBOARD_TOP_Z + oz,
  });
  const clearanceAboveBoard = c.subText ? subOffset + 20 : 20;
  const maxAllowedCy = backboardTopProj.visible
    ? backboardTopProj.y - clearanceAboveBoard
    : viewportHeight - 36;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  if (!isMobilePerf) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 4 * distScale;
  }

  ctx.font = `700 ${mainSize}px "Syne", "Inter", system-ui, sans-serif`;
  const maxTextWidth = Math.max(120, viewportWidth - 28);
  const measuredW = Math.min(maxTextWidth, ctx.measureText(c.text).width);
  const padX = Math.max(28, measuredW * 0.5 + 14);
  const cx = Math.max(padX, Math.min(viewportWidth - padX, p.x));
  const cy = Math.max(22, Math.min(maxAllowedCy, p.y));

  ctx.strokeStyle = 'rgba(3, 5, 8, 0.92)';
  ctx.lineWidth = isCompact ? 3.5 : 4;
  ctx.strokeText(c.text, cx, cy, maxTextWidth);
  ctx.fillStyle = c.color;
  ctx.fillText(c.text, cx, cy, maxTextWidth);

  if (c.subText) {
    const subY = cy + subOffset;
    if (!isMobilePerf) {
      ctx.shadowBlur = 3;
    }
    ctx.font = `600 ${subSize}px "Space Mono", ui-monospace, monospace`;
    ctx.strokeStyle = 'rgba(3, 5, 8, 0.9)';
    ctx.lineWidth = isCompact ? 3 : 3.5;
    ctx.strokeText(c.subText, cx, subY, maxTextWidth);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.fillText(c.subText, cx, subY, maxTextWidth);
  }
  ctx.restore();
}

function drawCallouts(
  ctx: CanvasRenderingContext2D,
  basis: ReturnType<typeof buildCameraBasis>,
  viewportWidth: number,
  viewportHeight: number,
  callouts: FloatingCallout[],
  isMobilePerf = false
): void {
  if (callouts.length === 0) return;
  const isCompact = viewportWidth < 560;
  const minTopY = Math.min(96, Math.round(viewportHeight * 0.2));
  const maxTextWidth = Math.max(120, viewportWidth - 28);
  ctx.save();
  for (const c of callouts) {
    const progress = 1 - c.life / c.maxLife;
    const fadeAlpha = c.life < 0.24 ? c.life / 0.24 : 1;
    const p = projectPoint(basis, {
      x: c.worldPos.x,
      y: c.worldPos.y,
      z: c.worldPos.z + progress * 1.1,
    });
    if (!p.visible) continue;

    ctx.globalAlpha = Math.max(0, Math.min(0.84, fadeAlpha * 0.84));
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    if (!isMobilePerf) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
      ctx.shadowBlur = 4;
    }
    ctx.font = `700 ${isCompact ? 13 : 15}px "Syne", "Inter", system-ui, sans-serif`;
    const measuredW = Math.min(maxTextWidth, ctx.measureText(c.text).width);
    const padX = Math.max(28, measuredW * 0.5 + 14);
    const cx = Math.max(padX, Math.min(viewportWidth - padX, p.x));
    const cy = Math.max(minTopY, p.y);

    ctx.strokeStyle = 'rgba(3, 5, 8, 0.92)';
    ctx.lineWidth = isCompact ? 3.5 : 4;
    ctx.strokeText(c.text, cx, cy, maxTextWidth);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, cx, cy, maxTextWidth);

    if (c.subText) {
      const subY = cy + (isCompact ? 13 : 15);
      ctx.font = `600 ${isCompact ? 9 : 10}px "Space Mono", ui-monospace, monospace`;
      ctx.strokeStyle = 'rgba(3, 5, 8, 0.9)';
      ctx.lineWidth = isCompact ? 3 : 3.5;
      ctx.strokeText(c.subText, cx, subY, maxTextWidth);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.fillText(c.subText, cx, subY, maxTextWidth);
    }
  }
  ctx.restore();
}
