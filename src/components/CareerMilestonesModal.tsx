import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import * as d3 from 'd3';
import { Award, CheckCircle2, Flame, Lock, Target, TrendingUp, Trophy, X } from 'lucide-react';
import {
  CAREER_MILESTONES,
  EvaluatedMilestone,
  MilestoneCategory,
  MilestoneTier,
  evaluateMilestones,
} from '../game/milestones';
import { CareerStats, ContestScoreEntry, GameMode } from '../game/types';

interface CareerMilestonesModalProps {
  career: CareerStats;
  onClose: () => void;
}

type FilterTab = 'ALL' | MilestoneCategory;

const FILTER_TABS: { id: FilterTab; label: string }[] = [
  { id: 'ALL', label: 'All Badges' },
  { id: 'SHOTS', label: 'Shots Made' },
  { id: 'SWISHES', label: 'Swishes' },
  { id: 'CONTESTS', label: 'Contests' },
  { id: 'SCORING', label: 'Scoring & Streaks' },
];

const TIER_STYLES: Record<
  MilestoneTier,
  {
    label: string;
    ringColor: string;
    iconBg: string;
    iconText: string;
    accentText: string;
    barColor: string;
  }
> = {
  BRONZE: {
    label: 'Bronze',
    ringColor: 'border-[#F59E0B]/65',
    iconBg: 'bg-[#291708]',
    iconText: 'text-[#FDBA74]',
    accentText: 'text-[#FDBA74]',
    barColor: 'bg-[#F59E0B]',
  },
  SILVER: {
    label: 'Silver',
    ringColor: 'border-[#CBD5E1]/75',
    iconBg: 'bg-[#171E2E]',
    iconText: 'text-[#E2E8F0]',
    accentText: 'text-[#E2E8F0]',
    barColor: 'bg-[#CBD5E1]',
  },
  GOLD: {
    label: 'Gold',
    ringColor: 'border-[#FDE047]/85',
    iconBg: 'bg-[#2A2106]',
    iconText: 'text-[#FEF08A]',
    accentText: 'text-[#FEF08A]',
    barColor: 'bg-[#FDE047]',
  },
  EMERALD: {
    label: 'Emerald',
    ringColor: 'border-[#00ffaa]/85',
    iconBg: 'bg-[#04241B]',
    iconText: 'text-[#00ffaa]',
    accentText: 'text-[#00ffaa]',
    barColor: 'bg-[#00ffaa]',
  },
};

const renderCategoryIcon = (category: MilestoneCategory, className: string) => {
  if (category === 'SHOTS') return <Target className={className} />;
  if (category === 'SWISHES') return <Award className={className} />;
  if (category === 'CONTESTS') return <Trophy className={className} />;
  return <Flame className={className} />;
};

const MODE_SHORT_LABEL: Record<GameMode, string> = {
  SOLO: 'SOLO',
  FAST_BREAK: 'FAST BREAK',
  HEAT_CHECK: 'HEAT CHECK',
  PRACTICE: 'PRACTICE',
  PVP: '1V1 PVP',
};

const ScoreProgressionChart: React.FC<{ recentScores: ContestScoreEntry[] }> = ({
  recentScores,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState(520);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const scores = useMemo(() => recentScores.slice(-10), [recentScores]);
  const avgScore = useMemo(() => {
    if (scores.length === 0) return 0;
    return Math.round(scores.reduce((acc, s) => acc + s.score, 0) / scores.length);
  }, [scores]);

  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < scores.length
      ? hoveredIdx
      : scores.length > 0
        ? scores.length - 1
        : null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) setChartWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || scores.length === 0) return;

    const width = Math.max(260, chartWidth);
    const height = 186;
    const margin = { top: 16, right: 16, bottom: 26, left: 36 };
    const innerW = Math.max(120, width - margin.left - margin.right);
    const innerH = Math.max(80, height - margin.top - margin.bottom);

    const svg = d3
      .select(svgEl)
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', width)
      .attr('height', height);
    svg.selectAll('*').remove();

    const defs = svg.append('defs');
    const areaGrad = defs
      .append('linearGradient')
      .attr('id', 'career-score-area-grad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    areaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#00ffaa').attr('stop-opacity', 0.32);
    areaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#00ffaa').attr('stop-opacity', 0.02);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const labels = scores.map((_, idx) => `G${idx + 1}`);
    const xScale = d3
      .scalePoint<string>()
      .domain(labels)
      .range([0, innerW])
      .padding(scores.length === 1 ? 0.5 : 0.2);

    const maxScore = d3.max(scores, (d) => d.score) ?? 10;
    const yMax = Math.max(10, Math.ceil((maxScore * 1.16) / 5) * 5);
    const yScale = d3.scaleLinear().domain([0, yMax]).range([innerH, 0]).nice();

    // Horizontal grid lines & Y axis labels
    const yTicks = yScale.ticks(4);
    g.selectAll('line.grid-y')
      .data(yTicks)
      .enter()
      .append('line')
      .attr('class', 'grid-y')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', 'rgba(255,255,255,0.12)')
      .attr('stroke-width', 1);

    g.selectAll('text.y-tick')
      .data(yTicks)
      .enter()
      .append('text')
      .attr('class', 'y-tick')
      .attr('x', -8)
      .attr('y', (d) => yScale(d) + 3.5)
      .attr('text-anchor', 'end')
      .attr('fill', '#CBD5E1')
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '10px')
      .text((d) => String(d));

    // Average reference dashed line
    if (scores.length >= 2) {
      const avgY = yScale(avgScore);
      g.append('line')
        .attr('x1', 0)
        .attr('x2', innerW)
        .attr('y1', avgY)
        .attr('y2', avgY)
        .attr('stroke', '#FDE047')
        .attr('stroke-opacity', 0.65)
        .attr('stroke-width', 1.2)
        .attr('stroke-dasharray', '4,4');
    }

    // Area + Line
    const areaGen = d3
      .area<ContestScoreEntry>()
      .x((_, i) => xScale(labels[i]) ?? 0)
      .y0(innerH)
      .y1((d) => yScale(d.score))
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<ContestScoreEntry>()
      .x((_, i) => xScale(labels[i]) ?? 0)
      .y((d) => yScale(d.score))
      .curve(d3.curveMonotoneX);

    if (scores.length >= 2) {
      g.append('path').datum(scores).attr('d', areaGen).attr('fill', 'url(#career-score-area-grad)');
      g.append('path')
        .datum(scores)
        .attr('d', lineGen)
        .attr('fill', 'none')
        .attr('stroke', '#00ffaa')
        .attr('stroke-width', 2.4)
        .attr('stroke-linecap', 'round');
    }

    // X-axis game labels
    g.selectAll('text.x-tick')
      .data(labels)
      .enter()
      .append('text')
      .attr('class', 'x-tick')
      .attr('x', (d) => xScale(d) ?? 0)
      .attr('y', innerH + 17)
      .attr('text-anchor', 'middle')
      .attr('fill', (_, i) => (activeIdx === i ? '#00ffaa' : '#CBD5E1'))
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '10px')
      .style('font-weight', (_, i) => (activeIdx === i ? '700' : '500'))
      .text((d) => d);

    // Interactive vertical marker for active point
    if (activeIdx !== null && scores[activeIdx]) {
      const ax = xScale(labels[activeIdx]) ?? 0;
      g.append('line')
        .attr('x1', ax)
        .attr('x2', ax)
        .attr('y1', 0)
        .attr('y2', innerH)
        .attr('stroke', 'rgba(0,255,170,0.35)')
        .attr('stroke-width', 1);
    }

    // Interactive data point nodes + generous invisible touch hit targets
    const pts = g
      .selectAll<SVGGElement, ContestScoreEntry>('g.score-pt')
      .data(scores)
      .enter()
      .append('g')
      .attr('class', 'score-pt')
      .style('cursor', 'pointer')
      .on('mouseenter', (_ev, d) => setHoveredIdx(scores.indexOf(d)))
      .on('click', (_ev, d) => setHoveredIdx(scores.indexOf(d)));

    pts
      .append('circle')
      .attr('cx', (_, i) => xScale(labels[i]) ?? 0)
      .attr('cy', (d) => yScale(d.score))
      .attr('r', 14)
      .attr('fill', 'transparent');

    pts
      .append('circle')
      .attr('cx', (_, i) => xScale(labels[i]) ?? 0)
      .attr('cy', (d) => yScale(d.score))
      .attr('r', (_, i) => (activeIdx === i ? 5.5 : 3.8))
      .attr('fill', (_, i) => (activeIdx === i ? '#FFFFFF' : '#05070B'))
      .attr('stroke', '#00ffaa')
      .attr('stroke-width', (_, i) => (activeIdx === i ? 2.5 : 2));
  }, [chartWidth, scores, avgScore, activeIdx]);

  const activeEntry = activeIdx !== null ? scores[activeIdx] : null;
  const activeDelta = activeEntry ? activeEntry.score - avgScore : 0;

  return (
    <div className="bg-[#05070B] border border-white/25 rounded-[4px] p-3.5 mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#00ffaa] shrink-0" />
          <div>
            <h3 className="font-mono text-xs font-bold uppercase tracking-[0.12em] text-[#FFFFFF] leading-none">
              Last 10 Contests Trend
            </h3>
            <span className="font-mono text-[10px] text-[#CBD5E1] block mt-0.5 tabular-nums">
              {scores.length > 0
                ? `${scores.length} tracked · 10-game avg ${avgScore} pts`
                : 'Complete any timed or PVP contest to plot score progression'}
            </span>
          </div>
        </div>

        {activeEntry && activeIdx !== null && (
          <div className="flex items-center gap-2 font-mono text-[11px] font-bold tabular-nums bg-[#0A0D14] border border-white/25 rounded-[2px] px-2.5 py-1">
            <span className="text-[#00ffaa]">G{activeIdx + 1}</span>
            <span className="text-[#CBD5E1]">{MODE_SHORT_LABEL[activeEntry.mode]}</span>
            <span className="text-[#FFFFFF]">{activeEntry.score} PTS</span>
            {scores.length >= 2 && (
              <span className={activeDelta >= 0 ? 'text-[#A7F3D0]' : 'text-[#FCA5A5]'}>
                {activeDelta >= 0 ? `+${activeDelta}` : activeDelta} vs avg
              </span>
            )}
          </div>
        )}
      </div>

      {scores.length === 0 ? (
        <div className="h-[130px] flex items-center justify-center text-center px-4 border border-dashed border-white/20 rounded-[2px]">
          <p className="font-mono text-xs text-[#CBD5E1]">
            No completed contests recorded yet. Finish Solo, Fast-Break, Heat Check, or PVP to unlock your D3.js trend line.
          </p>
        </div>
      ) : (
        <div ref={containerRef} className="w-full overflow-hidden">
          <svg
            ref={svgRef}
            className="block w-full h-auto select-none"
            aria-label="Line chart of score progression over the last 10 contests"
          />
        </div>
      )}
    </div>
  );
};

const MilestoneBadgeCard: React.FC<{ item: EvaluatedMilestone }> = ({ item }) => {
  const tier = TIER_STYLES[item.tier];

  return (
    <div
      className={`flex flex-col justify-between p-4 rounded-[4px] border transition-colors ${
        item.unlocked
          ? `bg-[#05070B] ${tier.ringColor}`
          : 'bg-[#101520] border-white/20'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-10 h-10 rounded-[4px] border flex items-center justify-center shrink-0 ${
            item.unlocked
              ? `${tier.iconBg} ${tier.ringColor} ${tier.iconText}`
              : 'bg-[#141824] border-white/20 text-[#94A3B8]'
          }`}
          aria-hidden="true"
        >
          {item.unlocked ? (
            renderCategoryIcon(item.category, 'w-5 h-5')
          ) : (
            <Lock className="w-4 h-4" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#FFFFFF] leading-snug truncate">
              {item.title}
            </h3>
            <span
              className={`inline-flex items-center gap-1 font-mono text-[11px] font-bold shrink-0 ${
                item.unlocked ? tier.accentText : 'text-[#CBD5E1]'
              }`}
            >
              {item.unlocked ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Unlocked</span>
                </>
              ) : (
                <span>Locked</span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#CBD5E1] mt-0.5">
            <span>{tier.label}</span>
            <span aria-hidden="true">·</span>
            <span>{item.categoryLabel}</span>
          </div>

          <p className="text-xs text-[#E2E8F0] leading-relaxed mt-2">
            {item.description}
          </p>
        </div>
      </div>

      <div className="mt-3.5 pt-2.5 border-t border-white/15">
        <div className="flex items-center justify-between gap-2 text-xs font-mono mb-1.5 tabular-nums">
          <span className="text-[#CBD5E1]">
            {item.unlocked
              ? `Completed (${item.target.toLocaleString()} ${item.unit})`
              : `${item.remaining.toLocaleString()} ${item.unit} to unlock`}
          </span>
          <span
            className={`font-bold ${
              item.unlocked ? tier.accentText : 'text-[#FFFFFF]'
            }`}
          >
            {item.current.toLocaleString()} / {item.target.toLocaleString()}
          </span>
        </div>
        <div className="w-full h-1.5 bg-white/15 rounded-[2px] overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              item.unlocked ? tier.barColor : 'bg-[#64748B]'
            }`}
            style={{ width: `${item.progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
};

export const CareerMilestonesModal: React.FC<CareerMilestonesModalProps> = ({
  career,
  onClose,
}) => {
  const [filter, setFilter] = useState<FilterTab>('ALL');

  const evaluated = useMemo(() => evaluateMilestones(career), [career]);
  const unlockedCount = useMemo(
    () => evaluated.filter((m) => m.unlocked).length,
    [evaluated]
  );
  const totalCount = CAREER_MILESTONES.length;
  const overallPct = Math.round((unlockedCount / totalCount) * 100);

  const nextClosest = useMemo(() => {
    const locked = evaluated.filter((m) => !m.unlocked);
    if (locked.length === 0) return null;
    return [...locked].sort((a, b) => b.progressPct - a.progressPct)[0];
  }, [evaluated]);

  const filteredMilestones = useMemo(() => {
    const subset =
      filter === 'ALL'
        ? evaluated
        : evaluated.filter((m) => m.category === filter);
    return [...subset].sort((a, b) => {
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      if (!a.unlocked && !b.unlocked) return b.progressPct - a.progressPct;
      return 0;
    });
  }, [evaluated, filter]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-[#05070B]/94 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:p-6 overflow-y-auto overscroll-contain"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="career-milestones-title"
        className="w-full max-w-3xl max-h-[92dvh] overflow-y-auto overscroll-contain bg-[#0A0D14] border border-white/35 rounded-[4px] p-5 sm:p-7 my-auto shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/20">
          <div>
            <h2
              id="career-milestones-title"
              className="font-sans text-xl sm:text-2xl font-extrabold uppercase tracking-wide text-[#FFFFFF]"
            >
              Career Milestones
            </h2>
            <p className="text-xs sm:text-sm text-[#E2E8F0] mt-1">
              Cumulative shooting achievements across shots made, clean swishes, contests, and hot streaks.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Career Milestones"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[4px] bg-[#141824] hover:bg-[#1E2434] border border-white/30 text-[#FFFFFF] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cumulative Totals Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-4 border-b border-white/20">
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#CBD5E1] block">
              Badges Earned
            </span>
            <span className="font-mono text-lg sm:text-xl font-bold text-[#00ffaa] tabular-nums">
              {unlockedCount} / {totalCount}
            </span>
          </div>
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#CBD5E1] block">
              Shots Made
            </span>
            <span className="font-mono text-lg sm:text-xl font-bold text-[#FFFFFF] tabular-nums">
              {career.totalShotsMade.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#CBD5E1] block">
              Total Swishes
            </span>
            <span className="font-mono text-lg sm:text-xl font-bold text-[#FEF08A] tabular-nums">
              {career.totalSwishes.toLocaleString()}
            </span>
          </div>
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#CBD5E1] block">
              Contests Played
            </span>
            <span className="font-mono text-lg sm:text-xl font-bold text-[#FFFFFF] tabular-nums">
              {career.contestsPlayed.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Overall Progress & Next Milestone Spotlight */}
        <div className="py-4 border-b border-white/20 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
            <span className="text-[#E2E8F0]">
              {nextClosest
                ? `Next up: ${nextClosest.title} · ${nextClosest.remaining.toLocaleString()} ${nextClosest.unit} away`
                : 'All career milestones unlocked'}
            </span>
            <span className="font-bold text-[#00ffaa]">{overallPct}% Complete</span>
          </div>
          <div className="w-full h-2 bg-white/15 rounded-[2px] overflow-hidden">
            <div
              className="h-full bg-[#00ffaa] transition-all duration-300"
              style={{ width: `${overallPct}%` }}
            />
          </div>
        </div>

        {/* Last 10 Contests Score Progression Chart (D3.js) */}
        <ScoreProgressionChart recentScores={career.recentScores ?? []} />

        {/* Category Filter Segmented Bar */}
        <div
          role="tablist"
          aria-label="Filter career milestones"
          className="flex flex-wrap items-center gap-1.5 py-4"
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-[2px] font-mono text-xs font-bold uppercase tracking-wider whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00ffaa] text-[#05070B] border-[#00ffaa]'
                    : 'bg-[#141824] text-[#FFFFFF] border-white/25 hover:border-white/60 hover:bg-[#1E2434]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Milestones Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredMilestones.map((item) => (
            <MilestoneBadgeCard key={item.id} item={item} />
          ))}
        </div>

        {/* Footer */}
        <div className="mt-6 pt-4 border-t border-white/20 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/35 font-mono text-xs font-bold uppercase tracking-wider text-[#FFFFFF] transition-colors cursor-pointer whitespace-nowrap"
          >
            Done
          </button>
        </div>
      </motion.div>
    </div>
  );
};
