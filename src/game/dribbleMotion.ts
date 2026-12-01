export interface DribbleBeatSpec {
  startSide: -1 | 1;
  endSide: -1 | 1;
  isTween: boolean;
  isInOut?: boolean;
}

export interface DribbleMotionState {
  tier: 0 | 1 | 2 | 3;
  hz: number;
  beatIdx: number;
  phase: number; // 0..1 within beat (0.5 = exact floor bounce)
  bounce: number; // 0 (floor) .. 1 (apex in hand)
  lat: number; // lateral offset along shooter's right vector (ft)
  fwd: number; // forward offset along shooter's facing vector (ft)
  peakZ: number; // bounce apex height above BALL_RADIUS (ft)
  startSide: -1 | 1;
  endSide: -1 | 1;
  activeSide: -1 | 1;
  latVel: number;
  isCrossoverBeat: boolean;
  isTweenBeat: boolean;
  tweenAmt: number; // C1-continuous 0..1 crouch & scissor depth
  scissorDir: number; // C1-continuous -1..+1 (-1 = L leg forward, +1 = R leg forward)
  kneeDip: number;
  hipGrooveZ: number; // rhythmic body-lag bounce for fluid upper-body flow
  footRock: number; // -1..+1 heel-to-toe weight transfer
  weightShift: number;
}

const TIER_0_BEATS: readonly DribbleBeatSpec[] = [
  { startSide: 1, endSide: 1, isTween: false },
  { startSide: 1, endSide: -1, isTween: true },
  { startSide: -1, endSide: -1, isTween: false },
  { startSide: -1, endSide: 1, isTween: true },
];

const TIER_1_BEATS: readonly DribbleBeatSpec[] = [
  { startSide: 1, endSide: 1, isTween: false, isInOut: true },
  { startSide: 1, endSide: -1, isTween: true },
  { startSide: -1, endSide: 1, isTween: false },
  { startSide: 1, endSide: -1, isTween: true },
  { startSide: -1, endSide: -1, isTween: false },
  { startSide: -1, endSide: 1, isTween: false },
];

const TIER_2_BEATS: readonly DribbleBeatSpec[] = [
  { startSide: 1, endSide: 1, isTween: false, isInOut: true },
  { startSide: 1, endSide: -1, isTween: true },
  { startSide: -1, endSide: 1, isTween: true },
  { startSide: 1, endSide: 1, isTween: false },
];

const TIER_3_BEATS: readonly DribbleBeatSpec[] = [
  { startSide: 1, endSide: -1, isTween: true },
  { startSide: -1, endSide: 1, isTween: true },
  { startSide: 1, endSide: -1, isTween: false },
  { startSide: -1, endSide: 1, isTween: true },
];

function getBeatSpec(tier: 0 | 1 | 2 | 3, beatIdx: number): DribbleBeatSpec {
  const list =
    tier === 3
      ? TIER_3_BEATS
      : tier === 2
        ? TIER_2_BEATS
        : tier === 1
          ? TIER_1_BEATS
          : TIER_0_BEATS;
  const wrapped = ((beatIdx % list.length) + list.length) % list.length;
  return list[wrapped];
}

export function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Pure, zero-allocation procedural dribble kinematics shared between Three.js and 2D fallback renderers.
 * Uses subtle pocket hang-time warping, C1-continuous crouch/scissor flow, and fluid hip groove.
 */
export function computeDribbleMotion(
  clockTime: number,
  streak: number,
  active: boolean,
  dribbleWeight: number
): DribbleMotionState {
  const tier: 0 | 1 | 2 | 3 = streak >= 9 ? 3 : streak >= 6 ? 2 : streak >= 3 ? 1 : 0;
  const hz = tier === 3 ? 3.1 : tier === 2 ? 2.62 : tier === 1 ? 2.16 : 1.72;

  if (!active || dribbleWeight <= 0.001) {
    return {
      tier,
      hz,
      beatIdx: 0,
      phase: 0,
      bounce: 1,
      lat: 1.02,
      fwd: 0.94,
      peakZ: 2.35,
      startSide: 1,
      endSide: 1,
      activeSide: 1,
      latVel: 0,
      isCrossoverBeat: false,
      isTweenBeat: false,
      tweenAmt: 0,
      scissorDir: 0,
      kneeDip: 0,
      hipGrooveZ: 0,
      footRock: 0,
      weightShift: 0,
    };
  }

  const rawClock = clockTime * hz;
  const beatIdx = Math.floor(rawClock);
  const linearPhase = rawClock - beatIdx;

  // Pocket hang-time warp: lingers softly at the hand apex (0 / 1) and accelerates smoothly into floor snap (0.5)
  const phase = Math.max(
    0,
    Math.min(1, linearPhase - 0.055 * Math.sin(linearPhase * Math.PI * 2))
  );

  // Parabolic floor-bounce-locked vertical curve (0.5 = exact floor impact)
  let bounce: number;
  if (phase <= 0.5) {
    const downT = phase * 2;
    bounce = Math.max(0, 1 - Math.pow(downT, 1.8));
  } else {
    const upT = (phase - 0.5) * 2;
    bounce = Math.max(0, 1 - Math.pow(1 - upT, 2.1));
  }

  const prevBeat = getBeatSpec(tier, beatIdx - 1);
  const currBeat = getBeatSpec(tier, beatIdx);
  const nextBeat = getBeatSpec(tier, beatIdx + 1);

  // C1-continuous crouch & split-scissor leg stance with early anticipation before the tween beat
  const prevTween = prevBeat.isTween ? 1 : 0;
  const currTween = currBeat.isTween ? 1 : 0;
  const nextTween = nextBeat.isTween ? 1 : 0;

  const prevScissor = prevBeat.isTween ? prevBeat.endSide : 0;
  const currScissor = currBeat.isTween ? currBeat.endSide : 0;
  const nextScissor = nextBeat.isTween ? nextBeat.endSide : 0;

  let tweenAmt: number;
  let scissorDir: number;
  if (linearPhase < 0.34) {
    const u = smoothstep01(linearPhase / 0.34);
    const startTween = 0.5 * (prevTween + currTween);
    const startScissor = 0.5 * (prevScissor + currScissor);
    tweenAmt = startTween + (currTween - startTween) * u;
    scissorDir = startScissor + (currScissor - startScissor) * u;
  } else if (linearPhase > 0.68) {
    const u = smoothstep01((linearPhase - 0.68) / 0.32);
    const endTween = 0.5 * (currTween + nextTween);
    const endScissor = 0.5 * (currScissor + nextScissor);
    tweenAmt = currTween + (endTween - currTween) * u;
    scissorDir = currScissor + (endScissor - currScissor) * u;
  } else {
    tweenAmt = currTween;
    scissorDir = currScissor;
  }

  const startSide = currBeat.startSide;
  const endSide = currBeat.endSide;
  const isCrossoverBeat = startSide !== endSide;
  const isTweenBeat = currBeat.isTween;
  const activeSide: -1 | 1 = phase < 0.5 ? startSide : endSide;

  // Smooth S-curve lateral path slightly delayed at launch and cushioned on catch
  const crossU = smoothstep01(0.5 - 0.5 * Math.cos(phase * Math.PI));
  const basePeakZ = tier === 3 ? 1.88 : tier === 2 ? 2.08 : tier === 1 ? 2.26 : 2.4;
  const peakZ = isTweenBeat ? Math.min(basePeakZ, 1.86) : basePeakZ;

  let lat: number;
  let fwd: number;
  let latVel = 0;

  if (isTweenBeat) {
    // Fluid S-curved between-the-legs pocket arc sweeping cleanly under the raised thigh
    const sweepAmp = 0.96;
    lat = (startSide + (endSide - startSide) * crossU) * sweepAmp;
    latVel = (endSide - startSide) * Math.sin(phase * Math.PI) * (2.35 + tier * 0.28);
    const underLegCurve = Math.sin(phase * Math.PI);
    fwd = 0.92 - underLegCurve * underLegCurve * 0.88;
  } else if (currBeat.isInOut) {
    // Flowing in-and-out hesitation fake
    lat = startSide * (1.02 - Math.sin(phase * Math.PI) * 0.54);
    latVel = -startSide * Math.cos(phase * Math.PI) * 1.45;
    fwd = 0.95 + Math.sin(phase * Math.PI) * 0.14;
  } else if (isCrossoverBeat) {
    // Whip front V-crossover
    lat = (startSide + (endSide - startSide) * crossU) * 1.04;
    latVel = (endSide - startSide) * Math.sin(phase * Math.PI) * (2.4 + tier * 0.28);
    fwd = 0.98 + Math.sin(phase * Math.PI) * 0.18;
  } else {
    // Elastic side pound with subtle figure-8 pocket float
    lat = startSide * (1.0 + Math.cos(phase * Math.PI * 2) * 0.06);
    latVel = -startSide * Math.sin(phase * Math.PI * 2) * 0.45;
    fwd = 0.92 + Math.sin(phase * Math.PI) * 0.09;
  }

  // Lagged rhythmic groove wave (~40ms behind ball) for organic full-body bounce
  const grooveWave = Math.sin((linearPhase - 0.12) * Math.PI * 2);
  const hipGrooveZ = (-grooveWave * 0.085 - (1 - bounce) * 0.09) * dribbleWeight;
  const footRock = Math.sin(linearPhase * Math.PI * 2) * 0.55 * dribbleWeight;

  const kneeBase = tier === 3 ? 0.34 : tier === 2 ? 0.28 : tier === 1 ? 0.24 : 0.2;
  const kneeDip =
    ((1 - bounce) * kneeBase + 0.16 + tier * 0.05 + tweenAmt * 0.48) * dribbleWeight;
  const weightShift =
    (isCrossoverBeat || tier >= 1
      ? lat * (0.16 + tweenAmt * 0.06)
      : Math.cos((linearPhase - 0.08) * Math.PI * 2) * 0.085) * dribbleWeight;

  return {
    tier,
    hz,
    beatIdx,
    phase,
    bounce,
    lat,
    fwd,
    peakZ,
    startSide,
    endSide,
    activeSide,
    latVel,
    isCrossoverBeat,
    isTweenBeat,
    tweenAmt,
    scissorDir,
    kneeDip,
    hipGrooveZ,
    footRock,
    weightShift,
  };
}
