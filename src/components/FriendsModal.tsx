import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { motion } from 'motion/react';
import {
  BarChart3,
  Check,
  Clock,
  Flame,
  Swords,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { fetchRankingEntriesByUids } from '../lib/cloud';
import { normalizeOpponentKey } from '../game/storage';
import {
  CareerStats,
  FriendPresence,
  FriendshipRecord,
  GlobalRankingEntry,
  MatchInvitePayload,
  PvpLeague,
  RivalryRecord,
  UserProfile,
} from '../game/types';
import { findRivalryForUsername, RivalBadgeIcon } from './RivalBadgeIcon';

interface FriendsModalProps {
  userProfile: UserProfile | null;
  career?: CareerStats;
  wsConnected: boolean;
  friendships: FriendshipRecord[];
  friendStatuses: Record<string, FriendPresence>;
  rivalries?: RivalryRecord[];
  activeLeague: PvpLeague | null;
  outgoingInvite: MatchInvitePayload | null;
  onAddFriendByUsername: (username: string) => Promise<{
    outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_PENDING' | 'ALREADY_FRIENDS';
    targetUsername: string;
  }>;
  onAcceptFriendRequest: (pairId: string) => Promise<void>;
  onRemoveFriendship: (pairId: string) => Promise<void>;
  onSendMatchInvite: (targetUid: string, targetName: string, isRematch: boolean) => void;
  onCancelMatchInvite: (inviteId: string) => void;
  onCreatePrivateRoom: () => void;
  onOpenAuth: () => void;
  onClose: () => void;
}

type ModalView = 'ROSTER' | 'SUMMARY';
type SummaryGraphMode = 'H2H_POINTS' | 'H2H_RECORD' | 'CAREER';
type H2HPointsMetric = 'AVG' | 'TOTAL' | 'LAST';
type CareerMetric = 'BEST_SCORE' | 'PVP_WINS' | 'BEST_STREAK' | 'SWISHES';

interface ChartBarDatum {
  key: string;
  label: string;
  color: string;
  value: number;
  detail: string;
}

interface ChartGroupDatum {
  id: string;
  groupLabel: string;
  subLabel: string;
  bars: ChartBarDatum[];
}

const PRESENCE_META: Record<
  FriendPresence,
  { label: string; dotClass: string; textClass: string }
> = {
  ONLINE: {
    label: 'Online',
    dotClass: 'bg-[#00ffaa] shadow-[0_0_8px_rgba(0,255,170,0.85)]',
    textClass: 'text-[#00ffaa]',
  },
  QUEUED: {
    label: 'In Queue',
    dotClass: 'bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.75)]',
    textClass: 'text-[#7DD3FC]',
  },
  IN_MATCH: {
    label: 'In Match',
    dotClass: 'bg-[#FDE047] shadow-[0_0_8px_rgba(253,224,71,0.75)]',
    textClass: 'text-[#FEF08A]',
  },
  OFFLINE: {
    label: 'Offline',
    dotClass: 'bg-[#E2E8F0]',
    textClass: 'text-[#F1F5F9]',
  },
};

const FRIEND_PALETTE = ['#FDE047', '#38BDF8', '#FB923C', '#C084FC'];

interface HeadToHeadD3ChartProps {
  groups: ChartGroupDatum[];
  unitLabel: string;
  valueFormatter: (value: number) => string;
  ariaLabel: string;
}

const HeadToHeadD3Chart: React.FC<HeadToHeadD3ChartProps> = ({
  groups,
  unitLabel,
  valueFormatter,
  ariaLabel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(560);
  const [hoveredBar, setHoveredBar] = useState<{
    groupLabel: string;
    label: string;
    color: string;
    value: number;
    detail: string;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(300, Math.round(el.clientWidth));
      setChartWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const width = chartWidth;
    const height = width < 420 ? 236 : 264;
    const margin = {
      top: 26,
      right: 14,
      bottom: 48,
      left: 44,
    };
    const innerWidth = Math.max(120, width - margin.left - margin.right);
    const innerHeight = Math.max(100, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', width).attr('height', height);

    if (groups.length === 0) return;

    const maxVal = d3.max(groups, (g) => d3.max(g.bars, (b) => b.value) ?? 0) ?? 0;
    const yMax = maxVal <= 0 ? 10 : Math.ceil(maxVal * 1.18);

    const x0 = d3
      .scaleBand<string>()
      .domain(groups.map((g) => g.id))
      .range([0, innerWidth])
      .paddingInner(groups.length === 1 ? 0.36 : 0.24)
      .paddingOuter(groups.length === 1 ? 0.22 : 0.12);

    const barKeys = Array.from(new Set(groups.flatMap((g) => g.bars.map((b) => b.key))));
    const x1 = d3
      .scaleBand<string>()
      .domain(barKeys)
      .range([0, x0.bandwidth()])
      .padding(0.14);

    const y = d3.scaleLinear().domain([0, yMax]).nice(4).range([innerHeight, 0]);

    const root = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    // Horizontal grid lines
    const yTicks = y.ticks(4);
    root
      .append('g')
      .attr('class', 'd3-grid')
      .selectAll('line')
      .data(yTicks)
      .join('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', (d) => y(d))
      .attr('y2', (d) => y(d))
      .attr('stroke', 'rgba(255,255,255,0.12)')
      .attr('stroke-dasharray', (d) => (d === 0 ? 'none' : '3,3'));

    // Y Axis
    const yAxisG = root
      .append('g')
      .call(
        d3
          .axisLeft(y)
          .ticks(4)
          .tickSize(0)
          .tickPadding(8)
          .tickFormat((d) => {
            const num = Number(d);
            if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
            return String(Math.round(num));
          })
      );
    yAxisG.select('.domain').remove();
    yAxisG
      .selectAll('text')
      .attr('fill', '#CBD5E1')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('font-size', '10px')
      .attr('font-weight', '600');

    // Unit label above Y axis
    root
      .append('text')
      .attr('x', -margin.left + 2)
      .attr('y', -11)
      .attr('fill', '#94A3B8')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('font-size', '9px')
      .attr('font-weight', '700')
      .attr('letter-spacing', '0.08em')
      .text(unitLabel.toUpperCase());

    // X Axis
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const xAxisG = root
      .append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(
        d3
          .axisBottom(x0)
          .tickSize(0)
          .tickPadding(9)
          .tickFormat((id) => groupById.get(id)?.groupLabel ?? id)
      );
    xAxisG.select('.domain').attr('stroke', 'rgba(255,255,255,0.28)');
    xAxisG
      .selectAll('text')
      .attr('fill', '#FFFFFF')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('font-size', width < 420 ? '10px' : '11px')
      .attr('font-weight', '700');

    // Sublabels under X ticks (e.g., W-L-D or status)
    root
      .append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .selectAll('text.d3-sublabel')
      .data(groups)
      .join('text')
      .attr('class', 'd3-sublabel')
      .attr('x', (g) => (x0(g.id) ?? 0) + x0.bandwidth() / 2)
      .attr('y', 36)
      .attr('text-anchor', 'middle')
      .attr('fill', '#94A3B8')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('font-size', '9px')
      .attr('font-weight', '600')
      .text((g) => g.subLabel);

    // Grouped Bars
    const groupNodes = root
      .selectAll('g.d3-group')
      .data(groups, (d) => (d as ChartGroupDatum).id)
      .join('g')
      .attr('class', 'd3-group')
      .attr('transform', (g) => `translate(${x0(g.id) ?? 0},0)`);

    groupNodes.each(function (group) {
      const groupSel = d3.select(this);
      const localKeys = group.bars.map((b) => b.key);
      const localX1 =
        barKeys.length === localKeys.length
          ? x1
          : d3.scaleBand<string>().domain(localKeys).range([0, x0.bandwidth()]).padding(0.14);

      const barW = Math.min(44, Math.max(12, localX1.bandwidth()));
      const centerOffset = (localX1.bandwidth() - barW) / 2;

      const bars = groupSel
        .selectAll('rect.d3-bar')
        .data(group.bars)
        .join('rect')
        .attr('class', 'd3-bar')
        .attr('x', (b) => (localX1(b.key) ?? 0) + centerOffset)
        .attr('width', barW)
        .attr('rx', 2)
        .attr('ry', 2)
        .attr('y', innerHeight)
        .attr('height', 0)
        .attr('fill', (b) => b.color)
        .attr('fill-opacity', (b) => (b.value > 0 ? 0.92 : 0.25))
        .attr('stroke', (b) => (b.value > 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.12)'))
        .attr('stroke-width', 1)
        .style('cursor', 'pointer')
        .on('mouseenter', function (_event, b) {
          d3.select(this).attr('fill-opacity', 1).attr('stroke', '#FFFFFF').attr('stroke-width', 1.5);
          setHoveredBar({
            groupLabel: group.groupLabel,
            label: b.label,
            color: b.color,
            value: b.value,
            detail: b.detail,
          });
        })
        .on('mouseleave', function (_event, b) {
          d3.select(this)
            .attr('fill-opacity', b.value > 0 ? 0.92 : 0.25)
            .attr('stroke', b.value > 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.12)')
            .attr('stroke-width', 1);
          setHoveredBar(null);
        })
        .on('click', (_event, b) => {
          setHoveredBar({
            groupLabel: group.groupLabel,
            label: b.label,
            color: b.color,
            value: b.value,
            detail: b.detail,
          });
        });

      bars
        .transition()
        .duration(420)
        .ease(d3.easeCubicOut)
        .attr('y', (b) => (b.value > 0 ? Math.min(innerHeight - 3, y(b.value)) : innerHeight - 2))
        .attr('height', (b) =>
          b.value > 0 ? Math.max(3, innerHeight - Math.min(innerHeight - 3, y(b.value))) : 2
        );

      // Value labels above each bar
      groupSel
        .selectAll('text.d3-bar-val')
        .data(group.bars)
        .join('text')
        .attr('class', 'd3-bar-val')
        .attr('x', (b) => (localX1(b.key) ?? 0) + localX1.bandwidth() / 2)
        .attr('y', (b) =>
          b.value > 0 ? Math.max(10, Math.min(innerHeight - 3, y(b.value)) - 6) : innerHeight - 7
        )
        .attr('text-anchor', 'middle')
        .attr('fill', (b) => (b.value > 0 ? '#FFFFFF' : '#94A3B8'))
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .attr('font-size', barW < 22 ? '9px' : '10px')
        .attr('font-weight', '700')
        .attr('opacity', 0)
        .text((b) => valueFormatter(b.value))
        .transition()
        .delay(140)
        .duration(260)
        .attr('opacity', 1);
    });
  }, [chartWidth, groups, unitLabel, valueFormatter]);

  return (
    <div ref={containerRef} className="relative w-full">
      <svg
        ref={svgRef}
        role="img"
        aria-label={ariaLabel}
        className="w-full h-auto block select-none overflow-visible"
      />
      <div className="min-h-[24px] mt-1.5 flex items-center justify-between gap-2 px-2 py-1 rounded-[2px] bg-[#0B0F17] border border-white/15 font-mono text-[10px]">
        {hoveredBar ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-[#FFFFFF] font-bold truncate">
              <span
                className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                style={{ backgroundColor: hoveredBar.color }}
              />
              <span className="truncate">
                {hoveredBar.groupLabel} · {hoveredBar.label}
              </span>
            </span>
            <span className="text-[#00ffaa] font-bold tabular-nums whitespace-nowrap">
              {hoveredBar.detail}
            </span>
          </>
        ) : (
          <span className="text-[#CBD5E1]">
            Hover or tap any bar to inspect exact matchup details.
          </span>
        )}
      </div>
    </div>
  );
};

export const FriendsModal: React.FC<FriendsModalProps> = ({
  userProfile,
  career,
  wsConnected,
  friendships,
  friendStatuses,
  rivalries = [],
  activeLeague,
  outgoingInvite,
  onAddFriendByUsername,
  onAcceptFriendRequest,
  onRemoveFriendship,
  onSendMatchInvite,
  onCancelMatchInvite,
  onCreatePrivateRoom,
  onOpenAuth,
  onClose,
}) => {
  const [view, setView] = useState<ModalView>('ROSTER');
  const [graphMode, setGraphMode] = useState<SummaryGraphMode>('H2H_POINTS');
  const [h2hPointsMetric, setH2hPointsMetric] = useState<H2HPointsMetric>('AVG');
  const [careerMetric, setCareerMetric] = useState<CareerMetric>('BEST_SCORE');
  const [selectedFriendUids, setSelectedFriendUids] = useState<string[]>([]);
  const [friendRankings, setFriendRankings] = useState<Record<string, GlobalRankingEntry>>({});
  const [rankingsLoading, setRankingsLoading] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [busyAdd, setBusyAdd] = useState(false);
  const [busyPairId, setBusyPairId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const incomingRequests = useMemo(
    () => friendships.filter((f) => f.status === 'PENDING' && f.isIncoming),
    [friendships]
  );
  const sentRequests = useMemo(
    () => friendships.filter((f) => f.status === 'PENDING' && !f.isIncoming),
    [friendships]
  );
  const acceptedFriends = useMemo(() => {
    const rank: Record<FriendPresence, number> = {
      ONLINE: 0,
      QUEUED: 1,
      IN_MATCH: 2,
      OFFLINE: 3,
    };
    return friendships
      .filter((f) => f.status === 'ACCEPTED')
      .sort((a, b) => {
        const pa = friendStatuses[a.friendUid] ?? 'OFFLINE';
        const pb = friendStatuses[b.friendUid] ?? 'OFFLINE';
        if (rank[pa] !== rank[pb]) return rank[pa] - rank[pb];
        return a.friendUsername.localeCompare(b.friendUsername);
      });
  }, [friendStatuses, friendships]);

  // Keep selected friends synced with accepted friends (default up to 3, prioritizing H2H history)
  useEffect(() => {
    const validSet = new Set(acceptedFriends.map((f) => f.friendUid));
    setSelectedFriendUids((prev) => {
      const filtered = prev.filter((uid) => validSet.has(uid));
      if (filtered.length > 0) return filtered;
      if (acceptedFriends.length === 0) return [];

      const byRivalryPriority = [...acceptedFriends].sort((a, b) => {
        const ra = userProfile
          ? findRivalryForUsername(rivalries, a.friendUsername, userProfile.username)
          : null;
        const rb = userProfile
          ? findRivalryForUsername(rivalries, b.friendUsername, userProfile.username)
          : null;
        const gamesA = ra ? ra.wins + ra.losses + ra.draws : 0;
        const gamesB = rb ? rb.wins + rb.losses + rb.draws : 0;
        return gamesB - gamesA;
      });
      return byRivalryPriority.slice(0, 3).map((f) => f.friendUid);
    });
  }, [acceptedFriends, rivalries, userProfile]);

  // Fetch global PVP rankings for user + accepted friends when Summary view opens
  useEffect(() => {
    if (view !== 'SUMMARY' || !userProfile) return;
    const uids = [userProfile.uid, ...acceptedFriends.map((f) => f.friendUid)];
    let cancelled = false;
    setRankingsLoading(true);
    void fetchRankingEntriesByUids(uids)
      .then((entries) => {
        if (!cancelled) {
          setFriendRankings(entries);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setRankingsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [acceptedFriends, userProfile, view]);

  const selectedFriends = useMemo(() => {
    const selectedSet = new Set(selectedFriendUids);
    return acceptedFriends.filter((f) => selectedSet.has(f.friendUid));
  }, [acceptedFriends, selectedFriendUids]);

  const toggleFriendSelection = (uid: string) => {
    setSelectedFriendUids((prev) => {
      if (prev.includes(uid)) {
        if (prev.length <= 1) return prev; // Keep at least 1 selected friend
        return prev.filter((id) => id !== uid);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), uid];
      }
      return [...prev, uid];
    });
  };

  const rivalryByFriendUid = useMemo(() => {
    const map: Record<string, RivalryRecord | null> = {};
    if (!userProfile) return map;
    for (const f of acceptedFriends) {
      map[f.friendUid] =
        findRivalryForUsername(rivalries, f.friendUsername, userProfile.username) ??
        rivalries.find((r) => r.opponentKey === normalizeOpponentKey(f.friendUsername)) ??
        null;
    }
    return map;
  }, [acceptedFriends, rivalries, userProfile]);

  const hasAnyH2HMatches = useMemo(
    () =>
      selectedFriends.some((f) => {
        const r = rivalryByFriendUid[f.friendUid];
        return Boolean(r && r.wins + r.losses + r.draws > 0);
      }),
    [rivalryByFriendUid, selectedFriends]
  );

  const chartConfig = useMemo<{
    groups: ChartGroupDatum[];
    unitLabel: string;
    valueFormatter: (v: number) => string;
    ariaLabel: string;
    legendItems: { key: string; label: string; color: string }[];
  }>(() => {
    if (!userProfile || selectedFriends.length === 0) {
      return {
        groups: [],
        unitLabel: 'Value',
        valueFormatter: (v) => String(Math.round(v)),
        ariaLabel: 'Head-to-head comparison chart',
        legendItems: [],
      };
    }

    if (graphMode === 'H2H_POINTS') {
      const metricNoun =
        h2hPointsMetric === 'AVG'
          ? 'Avg Pts / Match'
          : h2hPointsMetric === 'LAST'
            ? 'Last Match Score'
            : 'Total H2H Points';
      const groups: ChartGroupDatum[] = selectedFriends.map((f, idx) => {
        const riv = rivalryByFriendUid[f.friendUid];
        const games = riv ? riv.wins + riv.losses + riv.draws : 0;
        const yourVal =
          !riv || games === 0
            ? 0
            : h2hPointsMetric === 'AVG'
              ? Math.round((riv.pointsFor / games) * 10) / 10
              : h2hPointsMetric === 'LAST'
                ? riv.lastScoreFor
                : riv.pointsFor;
        const friendVal =
          !riv || games === 0
            ? 0
            : h2hPointsMetric === 'AVG'
              ? Math.round((riv.pointsAgainst / games) * 10) / 10
              : h2hPointsMetric === 'LAST'
                ? riv.lastScoreAgainst
                : riv.pointsAgainst;
        const friendColor = FRIEND_PALETTE[idx % FRIEND_PALETTE.length];

        return {
          id: f.friendUid,
          groupLabel: `@${f.friendUsername}`,
          subLabel: games > 0 ? `${riv!.wins}W-${riv!.losses}L${riv!.draws ? `-${riv!.draws}D` : ''}` : '0 Matches',
          bars: [
            {
              key: 'you',
              label: `You (@${userProfile.username})`,
              color: '#00ffaa',
              value: yourVal,
              detail: `${yourVal} pts (${games} ${games === 1 ? 'match' : 'matches'})`,
            },
            {
              key: 'friend',
              label: `@${f.friendUsername}`,
              color: friendColor,
              value: friendVal,
              detail: `${friendVal} pts (${games} ${games === 1 ? 'match' : 'matches'})`,
            },
          ],
        };
      });

      return {
        groups,
        unitLabel: metricNoun,
        valueFormatter: (v) => (h2hPointsMetric === 'AVG' && v % 1 !== 0 ? v.toFixed(1) : String(Math.round(v))),
        ariaLabel: `Head-to-head ${metricNoun} graph comparing you against selected friends`,
        legendItems: [
          { key: 'you', label: `You (@${userProfile.username})`, color: '#00ffaa' },
          ...selectedFriends.map((f, idx) => ({
            key: f.friendUid,
            label: `@${f.friendUsername}`,
            color: FRIEND_PALETTE[idx % FRIEND_PALETTE.length],
          })),
        ],
      };
    }

    if (graphMode === 'H2H_RECORD') {
      const groups: ChartGroupDatum[] = selectedFriends.map((f) => {
        const riv = rivalryByFriendUid[f.friendUid];
        const wins = riv?.wins ?? 0;
        const losses = riv?.losses ?? 0;
        const draws = riv?.draws ?? 0;
        const games = wins + losses + draws;
        const winPct = games > 0 ? Math.round((wins / games) * 100) : 0;
        return {
          id: f.friendUid,
          groupLabel: `@${f.friendUsername}`,
          subLabel: games > 0 ? `${winPct}% Win Rate` : '0 Matches',
          bars: [
            {
              key: 'wins',
              label: 'Your Wins',
              color: '#00ffaa',
              value: wins,
              detail: `${wins} W vs @${f.friendUsername}`,
            },
            {
              key: 'losses',
              label: 'Friend Wins',
              color: '#FDE047',
              value: losses,
              detail: `${losses} L vs @${f.friendUsername}`,
            },
            {
              key: 'draws',
              label: 'Draws',
              color: '#38BDF8',
              value: draws,
              detail: `${draws} Ties`,
            },
          ],
        };
      });

      return {
        groups,
        unitLabel: 'Matches',
        valueFormatter: (v) => String(Math.round(v)),
        ariaLabel: 'Head-to-head win, loss, and draw record graph comparing you and selected friends',
        legendItems: [
          { key: 'wins', label: 'Your Wins', color: '#00ffaa' },
          { key: 'losses', label: 'Friend Wins', color: '#FDE047' },
          { key: 'draws', label: 'Draws', color: '#38BDF8' },
        ],
      };
    }

    // CAREER benchmark comparison across You + Selected Friends
    const myRanking = friendRankings[userProfile.uid];
    const myBestScore = Math.max(career?.bestScore ?? 0, userProfile.bestScore, myRanking?.bestScore ?? 0);
    const myBestStreak = Math.max(
      career?.allTimeBestStreak ?? 0,
      userProfile.allTimeBestStreak,
      myRanking?.bestStreak ?? 0
    );
    const myPvpWins = Math.max(career?.pvpWins ?? 0, userProfile.pvpWins, myRanking?.pvpWins ?? 0);
    const mySwishes = Math.max(
      career?.totalSwishes ?? 0,
      userProfile.totalSwishes,
      myRanking?.totalSwishes ?? 0
    );

    const pickCareerVal = (
      entry: GlobalRankingEntry | undefined,
      fallbackBest: number,
      fallbackStreak: number,
      fallbackWins: number,
      fallbackSwishes: number
    ) => {
      if (careerMetric === 'BEST_SCORE') return entry ? Math.max(fallbackBest, entry.bestScore) : fallbackBest;
      if (careerMetric === 'BEST_STREAK') return entry ? Math.max(fallbackStreak, entry.bestStreak) : fallbackStreak;
      if (careerMetric === 'PVP_WINS') return entry ? Math.max(fallbackWins, entry.pvpWins) : fallbackWins;
      return entry ? Math.max(fallbackSwishes, entry.totalSwishes) : fallbackSwishes;
    };

    const metricTitle =
      careerMetric === 'BEST_SCORE'
        ? 'Best Contest Score'
        : careerMetric === 'BEST_STREAK'
          ? 'All-Time Streak'
          : careerMetric === 'PVP_WINS'
            ? 'PVP Career Wins'
            : 'Total Career Swishes';

    const shooterEntries: {
      uid: string;
      label: string;
      subLabel: string;
      color: string;
      value: number;
    }[] = [
      {
        uid: userProfile.uid,
        label: `@${userProfile.username}`,
        subLabel: 'You',
        color: '#00ffaa',
        value: pickCareerVal(myRanking, myBestScore, myBestStreak, myPvpWins, mySwishes),
      },
      ...selectedFriends.map((f, idx) => {
        const entry = friendRankings[f.friendUid];
        const riv = rivalryByFriendUid[f.friendUid];
        const fallbackWins = riv ? riv.losses : 0;
        return {
          uid: f.friendUid,
          label: `@${f.friendUsername}`,
          subLabel: entry ? `${entry.pvpMatchesPlayed} PVP` : 'Unranked',
          color: FRIEND_PALETTE[idx % FRIEND_PALETTE.length],
          value: pickCareerVal(entry, 0, 0, fallbackWins, 0),
        };
      }),
    ];

    return {
      groups: shooterEntries.map((s) => ({
        id: s.uid,
        groupLabel: s.label,
        subLabel: s.subLabel,
        bars: [
          {
            key: s.uid,
            label: s.subLabel === 'You' ? `You (${s.label})` : s.label,
            color: s.color,
            value: s.value,
            detail: `${s.value} ${metricTitle}`,
          },
        ],
      })),
      unitLabel: metricTitle,
      valueFormatter: (v) => String(Math.round(v)),
      ariaLabel: `Career ${metricTitle} comparison graph across you and selected friends`,
      legendItems: shooterEntries.map((s) => ({
        key: s.uid,
        label: s.subLabel === 'You' ? `You (${s.label})` : s.label,
        color: s.color,
      })),
    };
  }, [
    career,
    careerMetric,
    friendRankings,
    graphMode,
    h2hPointsMetric,
    rivalryByFriendUid,
    selectedFriends,
    userProfile,
  ]);

  const handleAddSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!userProfile || !searchInput.trim() || busyAdd) return;
    setFeedback(null);
    setBusyAdd(true);
    try {
      const res = await onAddFriendByUsername(searchInput.trim());
      setSearchInput('');
      if (res.outcome === 'SENT') {
        setFeedback({ type: 'ok', text: `Friend request sent to @${res.targetUsername}.` });
      } else if (res.outcome === 'ACCEPTED') {
        setFeedback({ type: 'ok', text: `@${res.targetUsername} had already requested you — now Friends!` });
      } else if (res.outcome === 'ALREADY_FRIENDS') {
        setFeedback({ type: 'ok', text: `You are already friends with @${res.targetUsername}.` });
      } else {
        setFeedback({ type: 'ok', text: `Friend request to @${res.targetUsername} is already pending.` });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not send friend request.',
      });
    } finally {
      setBusyAdd(false);
    }
  };

  const handleAccept = async (f: FriendshipRecord) => {
    setFeedback(null);
    setBusyPairId(f.pairId);
    try {
      await onAcceptFriendRequest(f.pairId);
      setFeedback({ type: 'ok', text: `Added @${f.friendUsername} to your Friends roster.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not accept friend request.',
      });
    } finally {
      setBusyPairId(null);
    }
  };

  const handleRemove = async (f: FriendshipRecord, label: string) => {
    setFeedback(null);
    setBusyPairId(f.pairId);
    try {
      await onRemoveFriendship(f.pairId);
      setFeedback({ type: 'ok', text: label });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
    } finally {
      setBusyPairId(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#05070B]/94 p-3 sm:p-5 overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label="Friends & Match Requests"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        className={`w-full ${
          view === 'SUMMARY' ? 'max-w-2xl' : 'max-w-xl'
        } max-h-[90dvh] flex flex-col bg-[#0A0D14] border border-white/35 rounded-[4px] shadow-2xl overflow-hidden transition-[max-width] duration-200`}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-[#05070B] border-b border-white/25 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-[#00ffaa]">
              Social &amp; Head-to-Head Analytics
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-tight text-[#FFFFFF] leading-none mt-1 truncate">
              {view === 'SUMMARY' ? 'H2H Comparison Summary' : 'Friends Roster'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Friends Roster"
            className="min-w-[44px] min-h-[44px] rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/35 text-[#FFFFFF] flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* View Switcher Bar */}
        {userProfile && (
          <div className="px-4 sm:px-6 py-2.5 bg-[#070A10] border-b border-white/20 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setView('ROSTER')}
              aria-pressed={view === 'ROSTER'}
              className={`min-h-[40px] flex-1 px-3 py-1.5 rounded-[2px] border font-mono text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                view === 'ROSTER'
                  ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                  : 'bg-[#05070B] border-white/25 text-[#FFFFFF] hover:border-white/50'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Roster ({acceptedFriends.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setView('SUMMARY')}
              aria-pressed={view === 'SUMMARY'}
              className={`min-h-[40px] flex-1 px-3 py-1.5 rounded-[2px] border font-mono text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                view === 'SUMMARY'
                  ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                  : 'bg-[#05070B] border-white/25 text-[#FFFFFF] hover:border-white/50'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              <span>H2H Summary</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">
          {!userProfile ? (
            <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-5 text-center space-y-3">
              <div className="w-11 h-11 rounded-[2px] bg-[#04241B] border border-[#00ffaa]/75 text-[#00ffaa] flex items-center justify-center mx-auto">
                <Users className="w-5 h-5" />
              </div>
              <div className="font-display text-xl font-extrabold uppercase tracking-tight text-[#FFFFFF]">
                Sign In to Connect with Rivals
              </div>
              <p className="text-xs text-[#F8FAFC] leading-relaxed max-w-sm mx-auto">
                Claim your persistent @username to add PVP opponents as friends, track live online status, and send instant 1v1 match requests.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth();
                }}
                className="min-h-[48px] px-6 py-3 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-sans text-sm sm:text-base font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
              >
                Sign In / Create Handle
              </button>
            </div>
          ) : view === 'SUMMARY' ? (
            acceptedFriends.length === 0 ? (
              <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-6 text-center space-y-3">
                <div className="w-11 h-11 rounded-[2px] bg-[#04241B] border border-[#00ffaa]/75 text-[#00ffaa] flex items-center justify-center mx-auto">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div className="font-display text-lg font-extrabold uppercase tracking-tight text-[#FFFFFF]">
                  No Friends to Compare Yet
                </div>
                <p className="text-xs text-[#E2E8F0] max-w-sm mx-auto leading-relaxed">
                  Add shooters from the Roster tab or after a PVP contest to unlock side-by-side D3 head-to-head comparison graphs.
                </p>
                <button
                  type="button"
                  onClick={() => setView('ROSTER')}
                  className="min-h-[44px] px-4 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-mono text-xs font-bold uppercase tracking-wider cursor-pointer"
                >
                  Go to Roster
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Friend Selection Bar */}
                <div className="bg-[#05070B] border border-white/25 rounded-[4px] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFFFFF]">
                      Select Friends to Compare (Up to 4)
                    </span>
                    <span className="font-mono text-[10px] text-[#00ffaa] tabular-nums">
                      {selectedFriends.length}/{Math.min(4, acceptedFriends.length)} Selected
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {acceptedFriends.map((f) => {
                      const isSelected = selectedFriendUids.includes(f.friendUid);
                      const selIdx = selectedFriendUids.indexOf(f.friendUid);
                      const swatchColor =
                        selIdx >= 0 ? FRIEND_PALETTE[selIdx % FRIEND_PALETTE.length] : '#94A3B8';
                      const riv = rivalryByFriendUid[f.friendUid];
                      const games = riv ? riv.wins + riv.losses + riv.draws : 0;

                      return (
                        <button
                          key={f.friendUid}
                          type="button"
                          onClick={() => toggleFriendSelection(f.friendUid)}
                          aria-pressed={isSelected}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-[2px] border font-mono text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#121826] border-[#00ffaa] text-[#FFFFFF]'
                              : 'bg-[#0A0D14] border-white/25 text-[#CBD5E1] hover:border-white/50'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                            style={{ backgroundColor: isSelected ? swatchColor : 'rgba(255,255,255,0.2)' }}
                          />
                          <span>@{f.friendUsername}</span>
                          {games > 0 && (
                            <span className="text-[10px] text-[#00ffaa] tabular-nums">
                              ({riv!.wins}-{riv!.losses})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Comparison Graph Panel */}
                <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-3.5 sm:p-4 space-y-3">
                  {/* Graph Controls */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Comparison graph mode">
                      <button
                        type="button"
                        onClick={() => setGraphMode('H2H_POINTS')}
                        aria-pressed={graphMode === 'H2H_POINTS'}
                        className={`min-h-[36px] px-2.5 py-1 rounded-[2px] border font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                          graphMode === 'H2H_POINTS'
                            ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                            : 'bg-[#0B0F17] border-white/25 text-[#FFFFFF] hover:border-white/55'
                        }`}
                      >
                        H2H Scoring
                      </button>
                      <button
                        type="button"
                        onClick={() => setGraphMode('H2H_RECORD')}
                        aria-pressed={graphMode === 'H2H_RECORD'}
                        className={`min-h-[36px] px-2.5 py-1 rounded-[2px] border font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                          graphMode === 'H2H_RECORD'
                            ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                            : 'bg-[#0B0F17] border-white/25 text-[#FFFFFF] hover:border-white/55'
                        }`}
                      >
                        H2H W-L-D
                      </button>
                      <button
                        type="button"
                        onClick={() => setGraphMode('CAREER')}
                        aria-pressed={graphMode === 'CAREER'}
                        className={`min-h-[36px] px-2.5 py-1 rounded-[2px] border font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                          graphMode === 'CAREER'
                            ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                            : 'bg-[#0B0F17] border-white/25 text-[#FFFFFF] hover:border-white/55'
                        }`}
                      >
                        Career PVP
                      </button>
                    </div>

                    {/* Sub-metric selector */}
                    {graphMode === 'H2H_POINTS' && (
                      <div className="flex items-center gap-1" role="group" aria-label="Head-to-head scoring metric">
                        {(
                          [
                            { id: 'AVG', label: 'Avg/Game' },
                            { id: 'LAST', label: 'Last Match' },
                            { id: 'TOTAL', label: 'Total Pts' },
                          ] as { id: H2HPointsMetric; label: string }[]
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setH2hPointsMetric(m.id)}
                            aria-pressed={h2hPointsMetric === m.id}
                            className={`min-h-[32px] px-2 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                              h2hPointsMetric === m.id
                                ? 'bg-[#1F1804] border-[#FDE047] text-[#FEF08A]'
                                : 'bg-[#0B0F17] border-white/20 text-[#CBD5E1] hover:text-[#FFFFFF]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {graphMode === 'CAREER' && (
                      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Career PVP benchmark metric">
                        {(
                          [
                            { id: 'BEST_SCORE', label: 'Best' },
                            { id: 'PVP_WINS', label: 'Wins' },
                            { id: 'BEST_STREAK', label: 'Streak' },
                            { id: 'SWISHES', label: 'Swishes' },
                          ] as { id: CareerMetric; label: string }[]
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setCareerMetric(m.id)}
                            aria-pressed={careerMetric === m.id}
                            className={`min-h-[32px] px-2 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase cursor-pointer transition-colors ${
                              careerMetric === m.id
                                ? 'bg-[#1F1804] border-[#FDE047] text-[#FEF08A]'
                                : 'bg-[#0B0F17] border-white/20 text-[#CBD5E1] hover:text-[#FFFFFF]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Legend */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px]">
                    {chartConfig.legendItems.map((item) => (
                      <span key={item.key} className="inline-flex items-center gap-1.5 text-[#F8FAFC]">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span>{item.label}</span>
                      </span>
                    ))}
                    {graphMode === 'CAREER' && rankingsLoading && (
                      <span className="text-[#94A3B8] ml-auto">Syncing career stats...</span>
                    )}
                  </div>

                  {graphMode !== 'CAREER' && !hasAnyH2HMatches && (
                    <div className="px-3 py-2 rounded-[2px] bg-[#0B0F17] border border-[#38BDF8]/45 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#E0F2FE]">
                      <span>
                        No completed 1v1 matches against selected friends yet. Play a match or inspect Career PVP stats.
                      </span>
                      <button
                        type="button"
                        onClick={() => setGraphMode('CAREER')}
                        className="px-2.5 py-1 rounded-[2px] bg-[#38BDF8] text-[#05070B] font-bold uppercase text-[10px] cursor-pointer shrink-0"
                      >
                        View Career PVP
                      </button>
                    </div>
                  )}

                  {/* D3.js SVG Bar Comparison Graph */}
                  <HeadToHeadD3Chart
                    groups={chartConfig.groups}
                    unitLabel={chartConfig.unitLabel}
                    valueFormatter={chartConfig.valueFormatter}
                    ariaLabel={chartConfig.ariaLabel}
                  />
                </div>

                {/* Head-to-Head Matchup Breakdown Cards */}
                <div className="space-y-2">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFFFFF]">
                    Head-to-Head Matchup Ledger
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedFriends.map((f, idx) => {
                      const riv = rivalryByFriendUid[f.friendUid];
                      const global = friendRankings[f.friendUid];
                      const games = riv ? riv.wins + riv.losses + riv.draws : 0;
                      const diff = riv ? riv.pointsFor - riv.pointsAgainst : 0;
                      const winPct = games > 0 ? Math.round((riv!.wins / games) * 100) : 0;
                      const accent = FRIEND_PALETTE[idx % FRIEND_PALETTE.length];

                      return (
                        <div
                          key={f.friendUid}
                          className="bg-[#05070B] border border-white/25 rounded-[4px] p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                                style={{ backgroundColor: accent }}
                              />
                              <span className="font-mono text-xs font-bold text-[#FFFFFF] truncate">
                                @{f.friendUsername}
                              </span>
                              <RivalBadgeIcon rivalry={riv} />
                            </div>
                            <span
                              className={`font-mono text-[11px] font-bold tabular-nums ${
                                games === 0
                                  ? 'text-[#94A3B8]'
                                  : diff > 0
                                    ? 'text-[#00ffaa]'
                                    : diff < 0
                                      ? 'text-[#FCA5A5]'
                                      : 'text-[#FEF08A]'
                              }`}
                            >
                              {games === 0 ? 'Unplayed' : `${diff >= 0 ? '+' : ''}${diff} pts`}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
                            <div className="bg-[#0B0F17] rounded-[2px] py-1.5 px-1 border border-white/10">
                              <div className="text-[9px] uppercase text-[#94A3B8]">H2H W-L</div>
                              <div className="text-xs font-bold text-[#FFFFFF] tabular-nums mt-0.5">
                                {riv ? `${riv.wins}-${riv.losses}${riv.draws ? `-${riv.draws}` : ''}` : '0-0'}
                              </div>
                            </div>
                            <div className="bg-[#0B0F17] rounded-[2px] py-1.5 px-1 border border-white/10">
                              <div className="text-[9px] uppercase text-[#94A3B8]">Avg Score</div>
                              <div className="text-xs font-bold tabular-nums mt-0.5">
                                <span className="text-[#00ffaa]">
                                  {games > 0 ? Math.round(riv!.pointsFor / games) : '—'}
                                </span>
                                <span className="text-[#94A3B8] mx-0.5">/</span>
                                <span style={{ color: accent }}>
                                  {games > 0 ? Math.round(riv!.pointsAgainst / games) : '—'}
                                </span>
                              </div>
                            </div>
                            <div className="bg-[#0B0F17] rounded-[2px] py-1.5 px-1 border border-white/10">
                              <div className="text-[9px] uppercase text-[#94A3B8]">Best PVP</div>
                              <div className="text-xs font-bold text-[#FFFFFF] tabular-nums mt-0.5">
                                {global ? global.bestScore : '—'}
                              </div>
                            </div>
                          </div>

                          {/* Win share bar */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between font-mono text-[9px] text-[#CBD5E1] tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Trophy className="w-2.5 h-2.5 text-[#00ffaa]" />
                                You {games > 0 ? `${winPct}%` : '—'}
                              </span>
                              {riv && riv.currentStreak !== 0 && (
                                <span className="inline-flex items-center gap-0.5 text-[#FEF08A]">
                                  <Flame className="w-2.5 h-2.5" />
                                  {riv.currentStreak > 0
                                    ? `${riv.currentStreak}W Streak`
                                    : `${Math.abs(riv.currentStreak)}L Streak`}
                                </span>
                              )}
                            </div>
                            <div className="w-full h-1.5 rounded-[1px] bg-white/15 overflow-hidden flex">
                              <div
                                className="h-full bg-[#00ffaa] transition-all duration-300"
                                style={{ width: `${games > 0 ? winPct : 0}%` }}
                              />
                              <div
                                className="h-full transition-all duration-300"
                                style={{
                                  width: `${games > 0 ? Math.max(0, 100 - winPct) : 0}%`,
                                  backgroundColor: accent,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )
          ) : (
            <>
              {/* Add Friend by Username */}
              <form
                onSubmit={handleAddSubmit}
                className="bg-[#05070B] border border-white/30 rounded-[4px] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="add-friend-username"
                    className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFFFFF]"
                  >
                    Add Shooter by @Username
                  </label>
                  <span className="font-mono text-[10px] font-semibold text-[#00ffaa]">
                    You: @{userProfile.username}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="add-friend-username"
                    type="text"
                    value={searchInput}
                    onChange={(ev) => setSearchInput(ev.target.value)}
                    placeholder="@shooter_handle"
                    maxLength={20}
                    className="flex-1 min-w-0 min-h-[44px] px-3 py-2 rounded-[2px] bg-[#0B0F17] border border-white/40 font-mono text-sm text-[#FFFFFF] placeholder:text-[#E2E8F0] focus:outline-none focus:border-[#00ffaa]"
                  />
                  <button
                    type="submit"
                    disabled={busyAdd || searchInput.trim().length < 3}
                    className="min-h-[44px] px-4 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#05070B] font-mono text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{busyAdd ? 'Sending...' : 'Add'}</span>
                  </button>
                </div>
              </form>

              {feedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-[2px] border font-mono text-xs font-semibold ${
                    feedback.type === 'err'
                      ? 'bg-[#240A0E] border-[#FCA5A5]/80 text-[#FEE2E2]'
                      : 'bg-[#04241B] border-[#00ffaa]/75 text-[#A7F3D0]'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {activeLeague && (
                <div className="px-3.5 py-2 rounded-[2px] bg-[#04241B] border border-[#00ffaa]/70 flex items-center justify-between gap-2 font-mono text-[11px] text-[#A7F3D0]">
                  <span>League Mode Active: Match requests count toward</span>
                  <strong className="truncate max-w-[160px] text-[#FFFFFF]">{activeLeague.name}</strong>
                </div>
              )}

              {/* Incoming Friend Requests */}
              {incomingRequests.length > 0 && (
                <div className="space-y-2">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FEF08A]">
                    Incoming Friend Requests ({incomingRequests.length})
                  </div>
                  {incomingRequests.map((req) => (
                    <div
                      key={req.pairId}
                      className="bg-[#05070B] border border-[#FEF08A]/75 rounded-[4px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-sm font-bold text-[#FFFFFF] truncate">
                            @{req.friendUsername}
                          </span>
                          <RivalBadgeIcon
                            rivalry={findRivalryForUsername(
                              rivalries,
                              req.friendUsername,
                              userProfile.username
                            )}
                          />
                        </div>
                        <div className="font-mono text-[10px] text-[#F8FAFC]">
                          Wants to add you as a rival &amp; friend
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyPairId === req.pairId}
                          onClick={() => void handleAccept(req)}
                          className="min-h-[44px] px-3.5 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#05070B] font-mono text-xs font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyPairId === req.pairId}
                          onClick={() =>
                            void handleRemove(req, `Declined request from @${req.friendUsername}.`)
                          }
                          aria-label={`Decline friend request from ${req.friendUsername}`}
                          className="min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-[2px] bg-[#141824] hover:bg-[#240A0E] border border-white/35 text-[#FFFFFF] font-mono text-xs font-bold uppercase flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Accepted Friends Roster */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFFFFF]">
                    Friends ({acceptedFriends.length})
                  </span>
                  <span className="font-mono text-[10px] text-[#F8FAFC]">
                    {wsConnected ? 'Live Presence Active' : 'Connecting Arena...'}
                  </span>
                </div>

                {acceptedFriends.length === 0 ? (
                  <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-4 text-xs text-[#F8FAFC] leading-relaxed">
                    No friends added yet. Search a shooter’s @username above or tap <strong className="text-[#FFFFFF]">Add Friend</strong> on any PVP post-game summary card.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {acceptedFriends.map((f) => {
                      const presence: FriendPresence = friendStatuses[f.friendUid] ?? 'OFFLINE';
                      const meta = PRESENCE_META[presence];
                      const isInvited = outgoingInvite?.toUid === f.friendUid;
                      const canChallenge = wsConnected && presence === 'ONLINE';

                      return (
                        <div
                          key={f.pairId}
                          className="bg-[#05070B] border border-white/30 rounded-[4px] p-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dotClass}`}
                                aria-hidden="true"
                              />
                              <span className="font-mono text-sm font-bold text-[#FFFFFF] truncate">
                                @{f.friendUsername}
                              </span>
                              <RivalBadgeIcon
                                rivalry={findRivalryForUsername(
                                  rivalries,
                                  f.friendUsername,
                                  userProfile.username
                                )}
                              />
                            </div>
                            <div className={`font-mono text-[10px] font-semibold uppercase tracking-wider mt-1 ${meta.textClass}`}>
                              {meta.label}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isInvited && outgoingInvite ? (
                              <button
                                type="button"
                                onClick={() => onCancelMatchInvite(outgoingInvite.inviteId)}
                                className="min-h-[44px] px-3 py-2 rounded-[2px] bg-[#1F1804] border border-[#FEF08A]/80 text-[#FEF08A] hover:bg-[#332707] font-mono text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                <span>Cancel Request</span>
                              </button>
                            ) : presence === 'OFFLINE' ? (
                              <button
                                type="button"
                                disabled={!wsConnected}
                                onClick={() => {
                                  onCreatePrivateRoom();
                                  onClose();
                                }}
                                title="Friend is offline — open a Private Room code to share"
                                className="min-h-[44px] px-3 py-2 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/35 disabled:bg-[#1A202C] disabled:text-[#F1F5F9] disabled:border-white/20 text-[#FFFFFF] font-mono text-[11px] font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap"
                              >
                                Private Room
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!canChallenge || Boolean(outgoingInvite)}
                                onClick={() => onSendMatchInvite(f.friendUid, f.friendUsername, false)}
                                title={
                                  presence !== 'ONLINE'
                                    ? `Cannot challenge while ${meta.label}`
                                    : outgoingInvite
                                      ? 'Finish or cancel your active request first'
                                      : 'Send 1v1 Match Request'
                                }
                                className="min-h-[44px] px-3.5 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#05070B] font-mono text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Swords className="w-3.5 h-3.5" />
                                <span>Match Request</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={busyPairId === f.pairId}
                              onClick={() =>
                                void handleRemove(f, `Removed @${f.friendUsername} from friends.`)
                              }
                              title={`Unfriend @${f.friendUsername}`}
                              aria-label={`Remove @${f.friendUsername} from friends`}
                              className="min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-[2px] bg-[#141824] hover:bg-[#240A0E] border border-white/30 text-[#FFFFFF] hover:text-[#FEE2E2] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <UserMinus className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Sent Pending Requests */}
              {sentRequests.length > 0 && (
                <div className="space-y-2">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFFFFF]">
                    Sent Requests ({sentRequests.length})
                  </div>
                  {sentRequests.map((req) => (
                    <div
                      key={req.pairId}
                      className="bg-[#05070B] border border-white/30 rounded-[4px] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-[#FFFFFF] truncate">
                            @{req.friendUsername}
                          </span>
                          <RivalBadgeIcon
                            rivalry={findRivalryForUsername(
                              rivalries,
                              req.friendUsername,
                              userProfile.username
                            )}
                          />
                        </div>
                        <div className="font-mono text-[10px] text-[#F8FAFC]">
                          Awaiting response
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyPairId === req.pairId}
                        onClick={() =>
                          void handleRemove(req, `Cancelled request to @${req.friendUsername}.`)
                        }
                        className="min-h-[44px] px-3 py-1.5 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/35 font-mono text-[10px] font-bold uppercase text-[#FFFFFF] cursor-pointer shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
