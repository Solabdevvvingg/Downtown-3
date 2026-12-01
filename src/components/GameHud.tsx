import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Flame,
  GraduationCap,
  Infinity as InfinityIcon,
  Pause,
  Sparkles,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
  Zap,
} from 'lucide-react';
import {
  getRackBallCount,
  getSlotIndex,
  getStreakScoringBonus,
  RACK_CONFIGS,
  RACKS_COUNT,
  STAMINA_EXHAUSTED_THRESHOLD,
  STAMINA_LOW_THRESHOLD,
} from '../game/constants';
import { formatFastBreakMs, formatSplitDeltaMs } from '../game/timeFormat';
import { HudSnapshot } from '../game/types';

interface WindDisplayMeta {
  tierLabel: string;
  driftLabel: string;
  accentHex: string;
  textClass: string;
  barClass: string;
  borderClass: string;
  barsLit: number;
}

const WIND_DIR_DESCRIPTIONS: Record<string, string> = {
  CALM: 'No Drift',
  RIGHT: 'Push Right',
  'IN-R': 'In & Right',
  HEAD: 'Headwind',
  'IN-L': 'In & Left',
  LEFT: 'Push Left',
  'OUT-L': 'Out & Left',
  TAIL: 'Tailwind',
  'OUT-R': 'Out & Right',
};

function getWindDisplayMeta(mph: number, dirLabel: string): WindDisplayMeta {
  const driftLabel = WIND_DIR_DESCRIPTIONS[dirLabel] ?? dirLabel;
  if (mph < 0.6 || dirLabel === 'CALM') {
    return {
      tierLabel: 'Calm',
      driftLabel: 'No Drift',
      accentHex: '#E2E8F0',
      textClass: 'text-[#FFFFFF]',
      barClass: 'bg-white/80',
      borderClass: 'border-white/40',
      barsLit: mph >= 0.35 ? 1 : 0,
    };
  }
  if (mph < 2.8) {
    return {
      tierLabel: 'Light',
      driftLabel,
      accentHex: '#00ffaa',
      textClass: 'text-[#00ffaa]',
      barClass: 'bg-[#00ffaa]',
      borderClass: 'border-[#00ffaa]/75',
      barsLit: 2,
    };
  }
  if (mph < 4.8) {
    return {
      tierLabel: 'Breeze',
      driftLabel,
      accentHex: '#FDE047',
      textClass: 'text-[#FEF08A]',
      barClass: 'bg-[#FDE047]',
      borderClass: 'border-[#FDE047]/80',
      barsLit: 3,
    };
  }
  if (mph < 6.8) {
    return {
      tierLabel: 'Gust',
      driftLabel,
      accentHex: '#FB923C',
      textClass: 'text-[#FED7AA]',
      barClass: 'bg-[#FB923C]',
      borderClass: 'border-[#FB923C]/90',
      barsLit: 4,
    };
  }
  return {
    tierLabel: 'Strong',
    driftLabel,
    accentHex: '#F87171',
    textClass: 'text-[#FCA5A5]',
    barClass: 'bg-[#F87171]',
    borderClass: 'border-[#F87171]',
    barsLit: 5,
  };
}

function formatContestClock(seconds: number): string {
  const clamped = Math.max(0, seconds);
  if (clamped >= 60) {
    const mins = Math.floor(clamped / 60);
    const rem = clamped - mins * 60;
    return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
  }
  return clamped.toFixed(1);
}

type StreakBadgeId = 'HEATING_UP' | 'LOCKED_IN' | 'ON_FIRE' | 'HEAT_WAVE';

interface StreakBadgeMeta {
  id: StreakBadgeId;
  label: string;
  subLabel: string;
  borderClass: string;
  bgClass: string;
  textClass: string;
  accentClass: string;
  glowShadow: string;
  Icon: React.ComponentType<{ className?: string }>;
}

function getStreakBadgeMeta(streak: number): StreakBadgeMeta | null {
  if (streak >= 12) {
    return {
      id: 'HEAT_WAVE',
      label: 'Heat Wave',
      subLabel: 'Scorching',
      borderClass: 'border-[#FDE047]',
      bgClass: 'bg-[#1D1202]',
      textClass: 'text-[#FEF08A]',
      accentClass: 'bg-[#FDE047] text-[#05070B]',
      glowShadow: 'shadow-[0_0_18px_rgba(253,224,71,0.34)]',
      Icon: Sparkles,
    };
  }
  if (streak >= 9) {
    return {
      id: 'ON_FIRE',
      label: 'On Fire',
      subLabel: 'Unstoppable',
      borderClass: 'border-[#FB923C]',
      bgClass: 'bg-[#1E0B04]',
      textClass: 'text-[#FED7AA]',
      accentClass: 'bg-[#FB923C] text-[#05070B]',
      glowShadow: 'shadow-[0_0_16px_rgba(251,146,60,0.3)]',
      Icon: Flame,
    };
  }
  if (streak >= 6) {
    return {
      id: 'LOCKED_IN',
      label: 'Locked In',
      subLabel: 'Pure Rhythm',
      borderClass: 'border-[#00ffaa]',
      bgClass: 'bg-[#031C15]',
      textClass: 'text-[#00ffaa]',
      accentClass: 'bg-[#00ffaa] text-[#05070B]',
      glowShadow: 'shadow-[0_0_14px_rgba(0,255,170,0.25)]',
      Icon: Target,
    };
  }
  if (streak >= 3) {
    return {
      id: 'HEATING_UP',
      label: 'Heating Up',
      subLabel: 'Hot Hand',
      borderClass: 'border-[#38BDF8]',
      bgClass: 'bg-[#061826]',
      textClass: 'text-[#7DD3FC]',
      accentClass: 'bg-[#38BDF8] text-[#05070B]',
      glowShadow: 'shadow-[0_0_12px_rgba(56,189,248,0.22)]',
      Icon: TrendingUp,
    };
  }
  return null;
}

interface GameHudProps {
  hud: HudSnapshot;
  onToggleMute: () => void;
  onPause: () => void;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  onToggleMute,
  onPause,
}) => {
  const isHeatCheck = hud.mode === 'HEAT_CHECK';
  const isPractice = hud.mode === 'PRACTICE';
  const isFastBreak = hud.mode === 'FAST_BREAK';
  const isNoClock = isHeatCheck || isPractice || isFastBreak;
  const isUrgent = !isNoClock && hud.timeLeft <= 10.0 && hud.phase === 'PLAYING';
  const activeRack = RACK_CONFIGS[Math.min(hud.currentRack, RACK_CONFIGS.length - 1)];
  const staminaPct = Math.max(0, Math.min(100, Math.round(hud.stamina)));
  const isLowStamina = staminaPct < STAMINA_LOW_THRESHOLD;
  const isCriticalStamina = staminaPct < STAMINA_EXHAUSTED_THRESHOLD;
  const isFatigueBlurActive = hud.phase === 'PLAYING' && isLowStamina;
  const streakBadge = hud.phase === 'PLAYING' ? getStreakBadgeMeta(hud.streak) : null;
  const activeStreakBonus = getStreakScoringBonus(hud.streak);
  const nextStreakBonus = getStreakScoringBonus(hud.streak + 1);
  const windMeta = getWindDisplayMeta(hud.wind.mph, hud.wind.dirLabel);
  const windAngleDeg = (hud.wind.relativeAngleRad * 180) / Math.PI;
  const windGaugeRatio = Math.max(0, Math.min(1, hud.wind.mph / 8.5));
  const compassCircumference = 2 * Math.PI * 14;

  const panelSurfaceClass = isFatigueBlurActive
    ? 'bg-[#020305] border-white/85 ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.96),0_12px_32px_rgba(0,0,0,0.98)]'
    : 'bg-[#04060A] border-white/45 shadow-[0_8px_22px_rgba(0,0,0,0.88)]';

  const heroPanelClass = isFatigueBlurActive
    ? 'bg-[#020305] border-[#FFFFFF] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_14px_34px_rgba(0,0,0,1)]'
    : 'bg-[#04060A] border-white/45 shadow-[0_8px_22px_rgba(0,0,0,0.88)]';

  const hudTextShadow = isFatigueBlurActive ? '[text-shadow:0_2px_8px_rgba(0,0,0,1)]' : '';
  const hudSubLabelClass = isFatigueBlurActive
    ? 'text-[#FFFFFF] font-bold [text-shadow:0_1px_4px_rgba(0,0,0,1)]'
    : 'text-[#F8FAFC] font-semibold';
  const hudDividerClass = isFatigueBlurActive ? 'w-[1.5px] bg-white/75' : 'w-px bg-white/35';

  const opponent =
    hud.mode === 'PVP' && hud.pvpMatch
      ? hud.pvpMatch.players.find((p) => p.id !== hud.myPlayerId) ?? null
      : null;

  const prevScoreRef = useRef<number>(hud.score);
  const scorePopNonceRef = useRef<number>(0);
  const [scorePopKey, setScorePopKey] = useState<number>(0);
  const [scoreDeltaBurst, setScoreDeltaBurst] = useState<{ key: number; pts: number } | null>(null);

  useEffect(() => {
    const prev = prevScoreRef.current;
    if (hud.score > prev) {
      const gained = hud.score - prev;
      const nextKey = scorePopNonceRef.current + 1;
      scorePopNonceRef.current = nextKey;
      setScorePopKey(nextKey);
      setScoreDeltaBurst({ key: nextKey, pts: gained });
      prevScoreRef.current = hud.score;
      const timer = window.setTimeout(() => {
        setScoreDeltaBurst((cur) => (cur && cur.key === nextKey ? null : cur));
      }, 950);
      return () => window.clearTimeout(timer);
    }
    if (hud.score < prev) {
      setScoreDeltaBurst(null);
    }
    prevScoreRef.current = hud.score;
  }, [hud.score]);

  const prevOppScoreRef = useRef<number>(opponent?.score ?? 0);
  const [oppDeltaBurst, setOppDeltaBurst] = useState<{ key: number; pts: number } | null>(null);

  useEffect(() => {
    if (hud.mode !== 'PVP' || !opponent) {
      prevOppScoreRef.current = 0;
      setOppDeltaBurst(null);
      return;
    }
    const prev = prevOppScoreRef.current;
    if (opponent.score > prev) {
      const gained = opponent.score - prev;
      setOppDeltaBurst({ key: Date.now(), pts: gained });
      prevOppScoreRef.current = opponent.score;
      const timer = window.setTimeout(() => {
        setOppDeltaBurst((cur) => (cur && cur.pts === gained ? null : cur));
      }, 1350);
      return () => window.clearTimeout(timer);
    }
    prevOppScoreRef.current = opponent.score;
  }, [hud.mode, opponent?.score, opponent]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      className="absolute inset-0 z-10 pointer-events-none flex flex-col justify-between pt-[max(0.625rem,env(safe-area-inset-top))] pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] sm:p-4 md:p-5"
    >
      {/* Top Broadcast Scoreboard Bar: Left Score/Stamina & Top-Right Wind/Audio/Pause + Timer directly under */}
      <div className="flex items-start justify-between gap-1.5 sm:gap-2">
        {/* Top-Left Column: Opponent Points Tally (PVP) + Score / Multiplier / Streak + Streak Badge + Stamina + Spot Ball Tracker */}
        <motion.div
          initial={{ opacity: 0, y: -16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          className="flex flex-col items-start gap-1 sm:gap-1.5 min-w-0 max-w-full"
        >
          {hud.mode === 'PVP' && hud.phase === 'PLAYING' && opponent && (
            <div
              className={`flex items-center justify-between gap-2.5 bg-[#020305] border rounded-[4px] px-2.5 sm:px-3.5 py-1.5 ${
                isFatigueBlurActive
                  ? 'border-[#FDE047] ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_30px_rgba(0,0,0,1)]'
                  : 'border-[#FDE047]/80 shadow-lg'
              }`}
              aria-label={`Opponent ${opponent.name} points tally ${opponent.score}`}
            >
              <div className="min-w-0 flex items-center gap-1.5">
                <span className="font-mono text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.1em] text-[#FEF08A] shrink-0">
                  Opp
                </span>
                <span className={`font-mono text-[10px] sm:text-xs font-bold text-[#FFFFFF] truncate max-w-[82px] sm:max-w-[130px] ${hudTextShadow}`}>
                  {opponent.name}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 shrink-0">
                <AnimatePresence>
                  {oppDeltaBurst && (
                    <motion.span
                      key={oppDeltaBurst.key}
                      initial={{ opacity: 0, y: 4, scale: 0.85 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.2 }}
                      className="font-mono text-[10px] sm:text-xs font-bold text-[#00ffaa] tabular-nums"
                    >
                      +{oppDeltaBurst.pts}
                    </motion.span>
                  )}
                </AnimatePresence>
                <motion.span
                  key={opponent.score}
                  initial={{ scale: opponent.score > 0 ? 1.2 : 1 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 22 }}
                  className={`font-mono text-base sm:text-xl font-bold leading-none text-[#FEF08A] tabular-nums ${hudTextShadow}`}
                >
                  {opponent.score}
                </motion.span>
                <span className={`font-mono text-[9px] uppercase tracking-[0.1em] ${hudSubLabelClass}`}>
                  pts
                </span>
              </div>
            </div>
          )}
          <div
            className={`flex items-stretch max-w-full border rounded-[4px] transition-colors ${
              scoreDeltaBurst
                ? isFatigueBlurActive
                  ? 'bg-[#020305] border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_0_24px_rgba(0,255,170,0.35)]'
                  : 'bg-[#04060A] border-[#00ffaa] shadow-[0_0_20px_rgba(0,255,170,0.28)]'
                : heroPanelClass
            }`}
          >
            <div className="px-1.5 sm:px-3.5 py-1 sm:py-2 flex flex-col justify-center min-w-0">
              <div className="flex items-center justify-between gap-1 min-w-[34px] sm:min-w-[58px]">
                <span className={`font-mono text-[8px] sm:text-[10px] uppercase tracking-[0.08em] sm:tracking-[0.12em] ${hudSubLabelClass}`}>
                  {hud.mode === 'PVP' ? 'You' : 'Score'}
                </span>
                <AnimatePresence>
                  {scoreDeltaBurst && (
                    <motion.span
                      key={`score-gain-${scoreDeltaBurst.key}`}
                      initial={{ opacity: 0, y: 4, scale: 0.75 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -5, scale: 0.9 }}
                      transition={{ duration: 0.18 }}
                      className={`font-mono text-[8px] sm:text-[10px] font-extrabold leading-none tabular-nums ${
                        scoreDeltaBurst.pts >= 2 ? 'text-[#FEF08A]' : 'text-[#00ffaa]'
                      }`}
                    >
                      +{scoreDeltaBurst.pts}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <motion.span
                key={`score-num-${scorePopKey}`}
                initial={{ scale: 1, y: 0 }}
                animate={
                  scorePopKey > 0
                    ? { scale: [1, 1.38, 1], y: [0, -3, 0] }
                    : { scale: 1, y: 0 }
                }
                transition={{
                  duration: 0.36,
                  times: [0, 0.3, 1],
                  ease: [0.22, 1, 0.36, 1],
                }}
                className={`origin-left font-mono text-base sm:text-2xl md:text-3xl font-bold leading-none tabular-nums inline-block mt-0.5 transition-colors duration-200 ${hudTextShadow} ${
                  scoreDeltaBurst
                    ? scoreDeltaBurst.pts >= 2
                      ? 'text-[#FEF08A]'
                      : 'text-[#00ffaa]'
                    : 'text-[#FFFFFF]'
                }`}
              >
                {hud.score}
              </motion.span>
            </div>

            <div className={hudDividerClass} />

            <div className="px-1.5 sm:px-3.5 py-1 sm:py-2 flex flex-col justify-center">
              <span className={`font-mono text-[8px] sm:text-[10px] uppercase tracking-[0.08em] sm:tracking-[0.12em] ${hudSubLabelClass}`}>
                Mult
              </span>
              <motion.span
                key={hud.multiplier}
                initial={{ scale: hud.multiplier > 1 ? 1.24 : 1 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 480, damping: 22 }}
                className={`font-mono text-base sm:text-2xl md:text-3xl font-bold leading-none tabular-nums inline-block mt-0.5 ${hudTextShadow} ${
                  hud.multiplier >= 4
                    ? 'text-[#00ffaa]'
                    : hud.multiplier >= 2
                      ? 'text-[#FEF08A]'
                      : 'text-[#FFFFFF]'
                }`}
              >
                {hud.multiplier}x
              </motion.span>
            </div>

            <div className={hudDividerClass} />

            <div className="px-1.5 sm:px-3.5 py-1 sm:py-2 flex flex-col justify-center min-w-0">
              <span className={`font-mono text-[8px] sm:text-[10px] uppercase tracking-[0.06em] sm:tracking-[0.1em] whitespace-nowrap ${hudSubLabelClass}`}>
                <span className="sm:hidden">Streak</span>
                <span className="hidden sm:inline">{hud.difficulty.label}</span>
              </span>
              <div className="flex items-baseline gap-0.5 sm:gap-1 mt-0.5">
                <motion.span
                  key={hud.streak}
                  initial={{ scale: hud.streak > 0 ? 1.22 : 1 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 22 }}
                  className={`font-mono text-sm sm:text-xl md:text-2xl font-bold leading-none text-[#FFFFFF] tabular-nums inline-block ${hudTextShadow}`}
                >
                  {hud.streak}
                </motion.span>
                <span className="font-mono text-[8px] sm:text-[11px] font-bold text-[#00ffaa] tabular-nums">
                  Lv.{hud.difficulty.level}
                </span>
                {activeStreakBonus > 0 ? (
                  <span className="font-mono text-[8px] sm:text-[10px] font-extrabold text-[#FEF08A] tabular-nums ml-0.5">
                    +{activeStreakBonus}
                  </span>
                ) : (
                  hud.streak === 1 && (
                    <span className="hidden sm:inline font-mono text-[9px] font-bold text-[#CBD5E1] tabular-nums ml-0.5">
                      Next +{nextStreakBonus}
                    </span>
                  )
                )}
              </div>
            </div>
          </div>

          {/* Dynamic Shot Streak Badge */}
          <AnimatePresence mode="wait">
            {streakBadge && (
              <motion.div
                key={streakBadge.id}
                initial={{ opacity: 0, y: -6, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: [0.92, 1.05, 1] }}
                exit={{ opacity: 0, y: -4, scale: 0.92 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                aria-label={`Shot streak badge: ${streakBadge.label}, ${hud.streak} straight`}
                className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border rounded-[4px] px-2 sm:px-3 py-1 max-w-full ${streakBadge.bgClass} ${streakBadge.borderClass} ${streakBadge.glowShadow} ${
                  isFatigueBlurActive
                    ? 'ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_28px_rgba(0,0,0,1)]'
                    : ''
                }`}
              >
                <div className="flex items-center gap-1.5 shrink-0">
                  <streakBadge.Icon className={`w-3.5 h-3.5 shrink-0 ${streakBadge.textClass}`} />
                  <span
                    className={`font-sans text-[10px] sm:text-xs font-extrabold uppercase tracking-wider leading-none whitespace-nowrap ${streakBadge.textClass} ${hudTextShadow}`}
                  >
                    {streakBadge.label}
                  </span>
                  <span className="hidden sm:inline font-mono text-[9px] font-semibold uppercase tracking-wider text-[#FFFFFF]/85 whitespace-nowrap">
                    · {streakBadge.subLabel}
                  </span>
                </div>
                <span
                  className={`font-mono text-[9px] sm:text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-[2px] leading-none tabular-nums whitespace-nowrap shrink-0 ${streakBadge.accentClass}`}
                >
                  <span className="sm:hidden">
                    {hud.streak}×{activeStreakBonus > 0 ? ` · +${activeStreakBonus}` : ''}
                  </span>
                  <span className="hidden sm:inline">
                    {hud.streak} STREAK{activeStreakBonus > 0 ? ` · +${activeStreakBonus} BONUS` : ''}
                  </span>
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Stamina Bar + Second Wind / Clutch Recovery Indicator */}
          <div
            className={`w-full border rounded-[4px] px-2 sm:px-3 py-1.5 transition-colors ${
              hud.clutchRecoveryActive
                ? 'bg-[#020305] border-[#38BDF8] ring-2 ring-[#020305] shadow-[0_0_16px_rgba(56,189,248,0.42)]'
                : hud.secondWindActive
                  ? 'bg-[#020305] border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_14px_rgba(0,255,170,0.34)]'
                  : isCriticalStamina
                    ? 'bg-[#020305] border-[#FCA5A5] ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_30px_rgba(0,0,0,1)]'
                    : isLowStamina
                      ? 'bg-[#020305] border-[#FDE047] ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_30px_rgba(0,0,0,1)]'
                      : 'bg-[#04060A] border-white/45 shadow-[0_8px_22px_rgba(0,0,0,0.88)]'
            }`}
            aria-label={`Stamina ${staminaPct} percent${
              hud.clutchRecoveryActive
                ? `, clutch recovery plus ${hud.clutchRecoveryAmount} percent`
                : isLowStamina
                  ? ', low stamina faster meter'
                  : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[9px] sm:text-[10px] leading-none mb-1.5">
              <span className={`flex items-center gap-1 font-mono uppercase tracking-[0.1em] ${hudSubLabelClass}`}>
                <Zap
                  className={`w-3 h-3 ${
                    hud.clutchRecoveryActive
                      ? 'text-[#38BDF8]'
                      : hud.secondWindActive
                        ? 'text-[#00ffaa]'
                        : isCriticalStamina
                          ? 'text-[#FCA5A5]'
                          : isLowStamina
                            ? 'text-[#FDE047]'
                            : staminaPct < 70
                              ? 'text-[#FEF08A]'
                              : 'text-[#00ffaa]'
                  }`}
                />
                <span>Stamina</span>
                {hud.consecutivePerfectShots > 0 && !hud.secondWindActive && !hud.clutchRecoveryActive && (
                  <span
                    className="inline-flex items-center gap-0.5 ml-1"
                    title={`Second Wind: ${hud.consecutivePerfectShots}/3 consecutive perfect shots`}
                  >
                    {[0, 1, 2].map((idx) => (
                      <span
                        key={idx}
                        className={`w-1.5 h-1.5 rounded-full ${
                          idx < hud.consecutivePerfectShots
                            ? 'bg-[#00ffaa]'
                            : 'bg-white/40'
                        }`}
                      />
                    ))}
                  </span>
                )}
                {isLowStamina && hud.lowStaminaMakeStreak === 1 && !hud.clutchRecoveryActive && (
                  <span
                    className="inline-flex items-center gap-1 ml-1 px-1 py-0.5 rounded-[2px] bg-[#0C2D48] border border-[#38BDF8]/70 text-[#7DD3FC] text-[8px] font-bold tracking-tight"
                    title="Make 1 more consecutive shot while fatigued to restore stamina"
                  >
                    1/2 Clutch
                  </span>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                {hud.clutchRecoveryActive ? (
                  <span className="font-mono text-[9px] font-bold text-[#7DD3FC] tracking-tight uppercase">
                    Clutch +{hud.clutchRecoveryAmount}%
                  </span>
                ) : hud.secondWindActive ? (
                  <span className="font-mono text-[9px] font-bold text-[#00ffaa] tracking-tight uppercase">
                    Second Wind +10%
                  </span>
                ) : (
                  isLowStamina && (
                    <span
                      className={`font-mono text-[9px] font-bold tracking-tight uppercase px-1 py-0.5 rounded-[2px] ${
                        isCriticalStamina
                          ? 'bg-[#7F1D1D] text-[#FFFFFF]'
                          : 'bg-[#422006] text-[#FEF08A]'
                      }`}
                    >
                      {isCriticalStamina ? 'Critical' : 'Low · Fast'}
                    </span>
                  )
                )}
                <span
                  className={`font-mono font-bold tabular-nums ${
                    hud.clutchRecoveryActive
                      ? 'text-[#7DD3FC]'
                      : hud.secondWindActive
                        ? 'text-[#00ffaa]'
                        : isLowStamina
                          ? 'text-[#FFFFFF]'
                          : staminaPct < 70
                            ? 'text-[#FEF08A]'
                            : 'text-[#00ffaa]'
                  }`}
                >
                  {staminaPct}%
                </span>
              </div>
            </div>
            <div
              className={`relative w-full rounded-[1px] overflow-hidden ${
                isLowStamina ? 'h-2 bg-white/25' : 'h-1.5 bg-white/20'
              }`}
            >
              <div
                className={`h-full transition-all duration-100 ${
                  hud.clutchRecoveryActive
                    ? 'bg-[#38BDF8]'
                    : hud.secondWindActive
                      ? 'bg-[#00ffaa]'
                      : isCriticalStamina
                        ? 'bg-[#F87171]'
                        : isLowStamina
                          ? 'bg-[#FDE047]'
                          : staminaPct < 70
                            ? 'bg-[#FDE047]'
                            : 'bg-[#00ffaa]'
                }`}
                style={{ width: `${staminaPct}%` }}
              />
              <span
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-[1.5px] bg-[#FFFFFF]"
                style={{ left: `${STAMINA_LOW_THRESHOLD}%` }}
              />
            </div>
          </div>

          {/* Ball Rack Progress Tracker tucked under Left Column so center hoop sightline stays clear */}
          {hud.mode !== 'PVP' && (
            <>
              <div
                className={`flex lg:hidden items-center gap-1.5 border rounded-[4px] px-2.5 py-1.5 shrink-0 ${panelSurfaceClass}`}
                aria-label={`${activeRack.label} shot tracker`}
              >
                {Array.from({ length: getRackBallCount(hud.currentRack) }).map((_, bIdx) => {
                  const slot = hud.balls[getSlotIndex(hud.currentRack, bIdx)];
                  if (!slot) return null;
                  const isActiveBall = hud.phase === 'PLAYING' && bIdx === hud.currentBall;
                  let fillClass = isFatigueBlurActive ? 'bg-white/45' : 'bg-white/30';
                  if (slot.status === 'MADE') {
                    fillClass = slot.isMoney ? 'bg-[#FDE047]' : 'bg-[#00ffaa]';
                  } else if (slot.status === 'MISSED') {
                    fillClass = 'bg-[#F87171]';
                  } else if (slot.status === 'IN_AIR') {
                    fillClass = 'bg-[#FFFFFF]';
                  } else if (isActiveBall) {
                    fillClass = 'bg-white';
                  }
                  return (
                    <span
                      key={bIdx}
                      className={`w-2 h-2 rounded-full transition-colors ${fillClass} ${
                        slot.isMoney ? 'ring-1 ring-[#FDE047] ring-offset-1 ring-offset-[#020305]' : ''
                      }`}
                    />
                  );
                })}
              </div>

              <div className={`hidden lg:flex items-center gap-1 border rounded-[4px] px-2.5 py-1.5 ${panelSurfaceClass}`}>
                {RACK_CONFIGS.map((rack) => {
                  const isCurrent = rack.id === hud.currentRack && hud.phase === 'PLAYING';
                  const startIdx = getSlotIndex(rack.id, 0);
                  const rackCount = getRackBallCount(rack.id);
                  return (
                    <div
                      key={rack.id}
                      className={`flex items-center gap-0.5 px-1 py-0.5 rounded-[2px] transition-colors ${
                        isCurrent ? 'bg-white/20 ring-1 ring-white/30' : ''
                      }`}
                      title={rack.label}
                    >
                      {Array.from({ length: rackCount }).map((_, bIdx) => {
                        const slot = hud.balls[startIdx + bIdx];
                        if (!slot) return null;
                        const isActiveBall = isCurrent && bIdx === hud.currentBall;
                        let fillClass = isFatigueBlurActive ? 'bg-white/45' : 'bg-white/30';
                        if (slot.status === 'MADE') {
                          fillClass = slot.isMoney ? 'bg-[#FDE047]' : 'bg-[#00ffaa]';
                        } else if (slot.status === 'MISSED') {
                          fillClass = 'bg-[#F87171]';
                        } else if (slot.status === 'IN_AIR') {
                          fillClass = 'bg-[#FFFFFF]';
                        } else if (isActiveBall) {
                          fillClass = 'bg-white';
                        }
                        return (
                          <span
                            key={bIdx}
                            className={`w-2 h-2 rounded-full transition-colors ${fillClass} ${
                              slot.isMoney ? 'ring-1 ring-[#FDE047] ring-offset-1 ring-offset-[#020305]' : ''
                            }`}
                          />
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </motion.div>

        {/* Top-Right Corner Column: Row 1 = Wind + Audio + Pause, Row 2 = Timer right under them */}
        <motion.div
          initial={{ opacity: 0, y: -16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 360, damping: 28, delay: 0.06 }}
          className="flex flex-col items-end gap-1.5 shrink-0"
        >
          {/* Row 1: Prominent Wind Indicator + Audio + Pause */}
          <div className="flex items-center justify-end gap-1 sm:gap-2">
            {/* Real-Time Wind Speed & Direction Indicator */}
            <div
              className={`flex items-center gap-1 sm:gap-2.5 border rounded-[4px] px-1.5 sm:px-3 py-1 sm:py-1.5 min-w-0 sm:min-w-[152px] shrink-0 transition-colors ${
                isFatigueBlurActive
                  ? `bg-[#020305] ${windMeta.borderClass} ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_32px_rgba(0,0,0,1)]`
                  : `bg-[#04060A] ${windMeta.borderClass} shadow-[0_8px_22px_rgba(0,0,0,0.88)]`
              }`}
              aria-label={`Arena draft wind ${hud.wind.mph.toFixed(1)} miles per hour, ${hud.wind.dirLabel} (${windMeta.driftLabel})`}
            >
              {/* Live Rotating Wind Compass Dial */}
              <div className="relative w-6 h-6 sm:w-9 sm:h-9 shrink-0 flex items-center justify-center">
                <svg viewBox="0 0 36 36" className="w-full h-full" aria-hidden="true">
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="#0B0F17"
                    stroke="rgba(255,255,255,0.18)"
                    strokeWidth="2.2"
                  />
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke={windMeta.accentHex}
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeDasharray={compassCircumference}
                    strokeDashoffset={compassCircumference * (1 - windGaugeRatio)}
                    transform="rotate(-90 18 18)"
                    style={{ transition: 'stroke-dashoffset 140ms ease-out, stroke 180ms ease' }}
                  />
                  <line x1="18" y1="2.5" x2="18" y2="5.2" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
                  <line x1="18" y1="30.8" x2="18" y2="33.5" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
                  <line x1="2.5" y1="18" x2="5.2" y2="18" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
                  <line x1="30.8" y1="18" x2="33.5" y2="18" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
                </svg>

                <span
                  className="absolute inset-0 flex items-center justify-center transition-transform duration-150 ease-out"
                  style={{
                    transform: `rotate(${windAngleDeg}deg)`,
                    opacity: hud.wind.dirLabel === 'CALM' ? 0.45 : 1,
                  }}
                >
                  <ArrowRight
                    className="w-3 h-3 sm:w-4 sm:h-4 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
                    style={{ color: windMeta.accentHex }}
                  />
                </span>
              </div>

              {/* Real-time Speed, Direction Label & Intensity Bars */}
              <div className="min-w-0 flex-1 flex flex-col justify-center">
                <div className={`flex items-center justify-between gap-1 font-mono text-[8px] sm:text-[9px] uppercase tracking-[0.04em] sm:tracking-[0.08em] leading-none ${hudSubLabelClass}`}>
                  <span className="inline-flex items-center gap-0.5">
                    <Wind className="w-2.5 h-2.5 shrink-0" style={{ color: windMeta.accentHex }} />
                    <span className="font-bold text-[#FFFFFF]">
                      {hud.wind.dirLabel === 'CALM' ? 'WIND' : hud.wind.dirLabel}
                    </span>
                  </span>
                  <span className={`font-bold ${windMeta.textClass}`}>{windMeta.tierLabel}</span>
                </div>

                <div className="flex items-baseline justify-between gap-1.5 mt-0.5 sm:mt-1">
                  <span
                    className={`font-mono text-[11px] sm:text-sm font-extrabold leading-none tabular-nums ${hudTextShadow} ${windMeta.textClass}`}
                  >
                    {hud.wind.mph.toFixed(1)}
                    <span className="text-[8px] sm:text-[9px] font-semibold text-[#E2E8F0] ml-0.5">MPH</span>
                  </span>
                  <span className="hidden sm:inline font-mono text-[9px] font-semibold text-[#E2E8F0] whitespace-nowrap">
                    {windMeta.driftLabel}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-0.5 mt-1" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((step) => (
                    <span
                      key={step}
                      className={`h-1 rounded-[1px] transition-colors duration-150 ${
                        step <= windMeta.barsLit ? windMeta.barClass : 'bg-white/20'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <motion.button
              whileTap={{ scale: 0.94 }}
              type="button"
              onClick={onToggleMute}
              aria-pressed={!hud.muted}
              aria-label={
                hud.muted
                  ? 'Toggle audio: arena is muted, tap to unmute'
                  : 'Toggle audio: arena audio is on, tap to silence'
              }
              title="Toggle arena audio (Shortcut: M)"
              className={`pointer-events-auto flex items-center justify-center gap-1.5 w-10 h-11 sm:w-auto sm:min-w-[44px] sm:h-10 px-1.5 sm:px-2.5 rounded-[2px] border font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0 ${
                hud.muted
                  ? `bg-[#020305] border-[#FCA5A5] text-[#FFFFFF] hover:border-[#00ffaa] ${
                      isFatigueBlurActive
                        ? 'ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.96),0_10px_28px_rgba(0,0,0,1)]'
                        : 'shadow-lg'
                    }`
                  : `${panelSurfaceClass} text-[#FFFFFF] hover:border-[#00ffaa]`
              }`}
            >
              {hud.muted ? (
                <VolumeX className="w-4 h-4 text-[#FCA5A5] shrink-0" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#00ffaa] shrink-0" />
              )}
              <span className="hidden sm:inline whitespace-nowrap">Audio</span>
              <span
                className={`hidden sm:inline px-1 py-0.5 rounded-[2px] text-[9px] leading-none font-bold ${
                  hud.muted
                    ? 'bg-[#7F1D1D] text-[#FFFFFF]'
                    : 'bg-[#00ffaa] text-[#05070B]'
                }`}
              >
                {hud.muted ? 'OFF' : 'ON'}
              </span>
            </motion.button>

            {hud.mode !== 'PVP' && (
              <motion.button
                whileTap={{ scale: 0.92 }}
                type="button"
                onClick={onPause}
                aria-label="Pause contest"
                className={`pointer-events-auto flex items-center justify-center w-10 h-11 sm:w-10 sm:h-10 rounded-[2px] border text-[#FFFFFF] hover:border-[#00ffaa] transition-colors cursor-pointer shrink-0 ${panelSurfaceClass}`}
              >
                <Pause className="w-4 h-4 sm:w-5 sm:h-5" />
              </motion.button>
            )}
          </div>

          {/* Row 2: Timer / Mode Clock right under Wind & Pause in Top-Right */}
          {isHeatCheck ? (
            <div
              className={`w-full flex flex-col items-end justify-center bg-[#020305] border rounded-[4px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 ${
                isFatigueBlurActive
                  ? 'border-[#FEF08A] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_14px_34px_rgba(0,0,0,1)]'
                  : 'border-[#FDE047]/80 shadow-lg'
              }`}
            >
              <div className={`flex items-center gap-1.5 font-sans text-sm sm:text-base md:text-lg font-extrabold uppercase tracking-wide leading-none text-[#FEF08A] whitespace-nowrap ${hudTextShadow}`}>
                <Flame className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#FEF08A] shrink-0" />
                <span>Heat Check</span>
                <InfinityIcon className="w-3.5 h-3.5 text-[#00ffaa] shrink-0" />
              </div>
              <div className={`font-mono text-[9px] sm:text-[10px] mt-1 whitespace-nowrap tabular-nums ${hudSubLabelClass}`}>
                R{Math.min(hud.currentRack + 1, RACKS_COUNT)}/{RACKS_COUNT} · {activeRack.shortLabel} · Shift{' '}
                <span className="text-[#00ffaa]">{hud.heatCheckShiftIn.toFixed(1)}s</span>
              </div>
            </div>
          ) : isPractice ? (
            <div
              className={`w-full flex flex-col items-end justify-center bg-[#020305] border rounded-[4px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 ${
                isFatigueBlurActive
                  ? 'border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_14px_34px_rgba(0,0,0,1)]'
                  : 'border-[#00ffaa]/80 shadow-lg'
              }`}
            >
              <div className={`flex items-center gap-1.5 font-sans text-sm sm:text-base md:text-lg font-extrabold uppercase tracking-wide leading-none text-[#00ffaa] whitespace-nowrap ${hudTextShadow}`}>
                <GraduationCap className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#00ffaa] shrink-0" />
                <span>Practice</span>
                <InfinityIcon className="w-3.5 h-3.5 text-[#FFFFFF] shrink-0" />
              </div>
              <div className={`font-mono text-[9px] sm:text-[10px] mt-1 whitespace-nowrap tabular-nums ${hudSubLabelClass}`}>
                No Clock · R{Math.min(hud.currentRack + 1, RACKS_COUNT)}/{RACKS_COUNT} · {activeRack.shortLabel}
                {hud.currentRack === hud.moneyRack
                  ? ' · 2x Rack'
                  : getRackBallCount(hud.currentRack) === 1
                    ? ' · 2x Bonus'
                    : ''}
              </div>
            </div>
          ) : isFastBreak ? (
            <div
              className={`w-full flex flex-col items-end justify-center bg-[#020305] border rounded-[4px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 ${
                isFatigueBlurActive
                  ? 'border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_14px_34px_rgba(0,0,0,1)]'
                  : 'border-[#00ffaa]/80 shadow-lg'
              }`}
            >
              <div className={`flex items-center gap-1.5 font-mono text-lg sm:text-2xl md:text-3xl font-bold leading-none tracking-tight tabular-nums text-[#00ffaa] ${hudTextShadow}`}>
                <Timer className="w-4 h-4 sm:w-5 sm:h-5 text-[#00ffaa] shrink-0" />
                <span>
                  {formatFastBreakMs(hud.fastBreakFinishMs ?? hud.fastBreakElapsedMs)}
                </span>
              </div>
              <div className={`font-mono text-[9px] sm:text-[10px] uppercase tracking-wider mt-0.5 whitespace-nowrap tabular-nums ${hudSubLabelClass}`}>
                {hud.fastBreakFinishMs !== null
                  ? hud.fastBreakIsNewBest
                    ? 'All 6 Spots · New Record!'
                    : 'All 6 Spots Complete'
                  : `Fast-Break · R${Math.min(hud.currentRack + 1, RACKS_COUNT)}/${RACKS_COUNT} · ${activeRack.shortLabel}`}
              </div>
            </div>
          ) : (
            <div
              className={`w-full flex flex-col items-end justify-center border rounded-[4px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 transition-colors ${
                isUrgent
                  ? isFatigueBlurActive
                    ? 'bg-[#020305] border-[#FCA5A5] ring-2 ring-[#020305] shadow-[0_0_0_3px_rgba(2,3,5,0.98),0_14px_34px_rgba(0,0,0,1)]'
                    : 'bg-[#04060A] border-[#FCA5A5] shadow-[0_8px_24px_rgba(0,0,0,0.92)]'
                  : heroPanelClass
              }`}
            >
              <div
                className={`font-mono text-lg sm:text-2xl md:text-3xl font-bold leading-none tracking-tight tabular-nums ${hudTextShadow} ${
                  isUrgent ? 'text-[#FEF08A]' : 'text-[#FFFFFF]'
                }`}
              >
                {formatContestClock(hud.timeLeft)}
              </div>
              <div
                className={`font-mono text-[9px] sm:text-[10px] uppercase tracking-wider mt-1 whitespace-nowrap flex items-center gap-1 ${
                  isUrgent ? 'text-[#FECACA] font-bold' : hudSubLabelClass
                }`}
              >
                {isUrgent && (
                  <span className="px-1 py-0.5 rounded-[2px] bg-[#7F1D1D] text-[#FFFFFF] text-[8px] font-bold leading-none">
                    FINAL
                  </span>
                )}
                {hud.mode === 'PVP' && hud.pvpMatch?.leagueName && (
                  <span className="inline-flex items-center gap-0.5 text-[#00ffaa] font-bold">
                    <Trophy className="w-2.5 h-2.5" />
                    <span className="max-w-[82px] truncate">{hud.pvpMatch.leagueName}</span>
                    <span>·</span>
                  </span>
                )}
                <span>
                  R{Math.min(hud.currentRack + 1, RACKS_COUNT)}/{RACKS_COUNT} · {activeRack.shortLabel}
                  {hud.currentRack === hud.moneyRack || getRackBallCount(hud.currentRack) === 1
                    ? ' · 2x'
                    : ''}
                </span>
              </div>
            </div>
          )}
        </motion.div>
      </div>

      {/* Post-game-only replay: mid-game interruptions intentionally omitted */}

      {/* Countdown Overlay Numeral (Non-PVP; PVP uses 15s side-by-side PvpIntroOverlay) */}
      <AnimatePresence mode="wait">
        {hud.phase === 'COUNTDOWN' && hud.mode !== 'PVP' && (
          <motion.div
            key={`cd-${hud.countdownValue}`}
            initial={{ opacity: 0, scale: 0.65, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.25 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            className="my-auto mx-auto flex flex-col items-center text-center px-4"
          >
            <div className="font-display text-7xl sm:text-8xl md:text-9xl font-extrabold uppercase tracking-tight text-[#00ffaa] leading-none drop-shadow-[0_6px_24px_rgba(0,0,0,1)] tabular-nums">
              {hud.countdownValue > 0 ? hud.countdownValue : 'SHOOT!'}
            </div>
            <div className="font-mono text-xs sm:text-sm font-bold uppercase tracking-wider text-[#FFFFFF] mt-3 bg-[#05070B]/98 border border-white/35 px-4 py-2 rounded-[2px] shadow-lg">
              {isFastBreak
                ? 'Fast-Break Time Attack · Clear 5 racks + Half Court fast!'
                : isHeatCheck
                  ? 'No Shot Clock · Moving Hoop · Don’t Miss'
                  : isPractice
                    ? 'Practice Mode · No Clock · Aim for Gold Perfect Zone'
                    : 'Hold & Release in the green/gold zone'}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fast-Break Live 6-Spot Split-Timer Strip & Status Bar */}
      <div className="flex flex-col gap-1.5">
        {isFastBreak && hud.phase === 'PLAYING' && (
          <div
            className={`mx-auto max-w-2xl w-full bg-[#020305] border rounded-[4px] p-1.5 sm:p-2 ${
              isFatigueBlurActive
                ? 'border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_30px_rgba(0,0,0,1)]'
                : 'border-[#00ffaa]/80 shadow-lg'
            }`}
            aria-label="Fast-Break Live Spot Split Timers"
          >
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 sm:gap-1.5">
              {hud.fastBreakSplits.map((split) => {
                const isCompleted = split.cumulativeMs !== null;
                const isActiveRack =
                  hud.fastBreakFinishMs === null && split.rackIndex === hud.currentRack;
                const prevCumulative =
                  split.rackIndex > 0
                    ? hud.fastBreakSplits[split.rackIndex - 1]?.cumulativeMs ?? 0
                    : 0;
                const liveLapMs = isActiveRack
                  ? Math.max(0, hud.fastBreakElapsedMs - prevCumulative)
                  : null;
                const pbCumulative = hud.careerBaseline.bestFastBreakMs > 0
                  ? hud.career.bestFastBreakSplitsMs[split.rackIndex] || 0
                  : 0;

                return (
                  <div
                    key={split.rackIndex}
                    className={`min-w-0 rounded-[2px] px-1 sm:px-1.5 py-1 border text-center transition-colors ${
                      isCompleted
                        ? 'bg-[#04241B] border-[#00ffaa]'
                        : isActiveRack
                          ? 'bg-[#1F1804] border-[#FDE047]'
                          : 'bg-[#05070B] border-white/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-0.5 font-mono text-[8px] sm:text-[10px] font-bold">
                      <span className={`shrink-0 ${isActiveRack ? 'text-[#FEF08A]' : 'text-[#FFFFFF]'}`}>
                        R{split.rackIndex + 1}
                      </span>
                      {isCompleted && split.deltaMs !== null ? (
                        <span
                          className={`tabular-nums truncate ${
                            split.deltaMs <= 0 ? 'text-[#00ffaa]' : 'text-[#FEE2E2]'
                          }`}
                        >
                          {formatSplitDeltaMs(split.deltaMs)}
                        </span>
                      ) : isActiveRack ? (
                        <span className="text-[#FEF08A] truncate">PACE</span>
                      ) : pbCumulative > 0 ? (
                        <span className="text-[#F8FAFC] tabular-nums truncate">
                          {formatFastBreakMs(pbCumulative)}
                        </span>
                      ) : (
                        <span className="text-[#F8FAFC]">—</span>
                      )}
                    </div>
                    <div
                      className={`font-mono text-[10px] sm:text-xs font-bold tabular-nums mt-0.5 truncate ${
                        isCompleted
                          ? 'text-[#FFFFFF]'
                          : isActiveRack
                            ? 'text-[#00ffaa]'
                            : 'text-[#F8FAFC]'
                      }`}
                    >
                      {isCompleted && split.cumulativeMs !== null
                        ? formatFastBreakMs(split.cumulativeMs)
                        : isActiveRack && liveLapMs !== null
                          ? formatFastBreakMs(liveLapMs)
                          : '--.--'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {isPractice && hud.phase === 'PLAYING' && (
          <div
            className={`mx-auto max-w-md w-full bg-[#020305] border rounded-[4px] px-3 py-2 flex items-center justify-between gap-2.5 text-xs ${
              isFatigueBlurActive
                ? 'border-[#00ffaa] ring-2 ring-[#020305] shadow-[0_0_0_2px_rgba(2,3,5,0.98),0_12px_30px_rgba(0,0,0,1)]'
                : 'border-[#00ffaa]/80 shadow-lg'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-[#FDE047] ring-2 ring-[#FEF08A]/70 shrink-0" />
              <span className="text-[#FFFFFF] font-medium truncate">
                {hud.lastTimingQuality === 'PERFECT'
                  ? 'Perfect release! Right inside the gold sweet spot.'
                  : hud.lastTimingQuality === 'GOOD'
                    ? 'Good make! Hold a fraction closer to the gold center for Perfect.'
                    : hud.lastTimingQuality === 'EARLY'
                      ? 'Released Early — hold slightly longer until the bar enters Gold.'
                      : hud.lastTimingQuality === 'LATE'
                        ? 'Released Late — let go sooner right inside the Gold bracket.'
                        : 'Hold Space or Touch Court · Release inside the highlighted Gold zone'}
              </span>
            </div>
            <span className="font-mono text-[10px] font-bold text-[#00ffaa] whitespace-nowrap shrink-0">
              {hud.lastTimingQuality ?? 'GUIDE ON'}
            </span>
          </div>
        )}

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 10 }}
          transition={{ duration: 0.22, delay: 0.1 }}
          className="flex items-center justify-between gap-2"
        >
          <span
            className={`border px-2.5 py-1 rounded-[2px] font-mono text-[10px] sm:text-[11px] uppercase tracking-wider font-bold text-[#FFFFFF] tabular-nums ${panelSurfaceClass} ${hudTextShadow}`}
          >
            Made {hud.madeCount}/{hud.attemptsCount} · Swishes {hud.swishCount}
            {hud.isMovingToRack ? ' · Sprinting to next rack' : ''}
          </span>
          <span
            className={`sm:hidden border px-2.5 py-1 rounded-[2px] font-mono text-[10px] uppercase tracking-wider font-bold text-[#FFFFFF] ${panelSurfaceClass} ${hudTextShadow}`}
          >
            Touch &amp; hold court
          </span>
          <span
            className={`hidden sm:inline border px-2.5 py-1 rounded-[2px] font-mono text-[11px] uppercase tracking-wider font-bold text-[#FFFFFF] ${panelSurfaceClass} ${hudTextShadow}`}
          >
            Hold Space or Touch/Click to shoot · M Audio{hud.mode !== 'PVP' ? ' · Esc Pause' : ''}
          </span>
        </motion.div>
      </div>
    </motion.div>
  );
};
