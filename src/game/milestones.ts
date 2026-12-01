import { CareerStats } from './types';

export type MilestoneCategory = 'SHOTS' | 'SWISHES' | 'CONTESTS' | 'SCORING';
export type MilestoneTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'EMERALD';

export interface CareerMilestone {
  id: string;
  title: string;
  description: string;
  category: MilestoneCategory;
  categoryLabel: string;
  tier: MilestoneTier;
  target: number;
  unit: string;
  getValue: (career: CareerStats) => number;
}

export interface EvaluatedMilestone extends CareerMilestone {
  current: number;
  remaining: number;
  progressPct: number;
  unlocked: boolean;
}

export const CAREER_MILESTONES: CareerMilestone[] = [
  // Total Shots Made
  {
    id: 'shots_25',
    title: 'Warm-Up Buckets',
    description: 'Knock down 25 cumulative shots across career contests.',
    category: 'SHOTS',
    categoryLabel: 'Shots Made',
    tier: 'BRONZE',
    target: 25,
    unit: 'shots',
    getValue: (c) => c.totalShotsMade,
  },
  {
    id: 'shots_100',
    title: 'Century Shooter',
    description: 'Reach 100 cumulative three-point makes.',
    category: 'SHOTS',
    categoryLabel: 'Shots Made',
    tier: 'SILVER',
    target: 100,
    unit: 'shots',
    getValue: (c) => c.totalShotsMade,
  },
  {
    id: 'shots_250',
    title: 'Perimeter Threat',
    description: 'Drain 250 shots from beyond the arc.',
    category: 'SHOTS',
    categoryLabel: 'Shots Made',
    tier: 'GOLD',
    target: 250,
    unit: 'shots',
    getValue: (c) => c.totalShotsMade,
  },
  {
    id: 'shots_500',
    title: 'Arc Architect',
    description: 'Surpass 500 career three-point makes.',
    category: 'SHOTS',
    categoryLabel: 'Shots Made',
    tier: 'GOLD',
    target: 500,
    unit: 'shots',
    getValue: (c) => c.totalShotsMade,
  },
  {
    id: 'shots_1000',
    title: 'Downtown Legend',
    description: 'Join the 1,000-make club across all arenas.',
    category: 'SHOTS',
    categoryLabel: 'Shots Made',
    tier: 'EMERALD',
    target: 1000,
    unit: 'shots',
    getValue: (c) => c.totalShotsMade,
  },

  // Total Clean Swishes
  {
    id: 'swish_10',
    title: 'Nylon Whisper',
    description: 'Sink 10 clean swishes without touching rim or glass.',
    category: 'SWISHES',
    categoryLabel: 'Swishes',
    tier: 'BRONZE',
    target: 10,
    unit: 'swishes',
    getValue: (c) => c.totalSwishes,
  },
  {
    id: 'swish_50',
    title: 'Pure Silk',
    description: 'Deliver 50 nothing-but-net career swishes.',
    category: 'SWISHES',
    categoryLabel: 'Swishes',
    tier: 'SILVER',
    target: 50,
    unit: 'swishes',
    getValue: (c) => c.totalSwishes,
  },
  {
    id: 'swish_150',
    title: 'Net Ripper',
    description: 'Hit 150 pure swishes on the career ledger.',
    category: 'SWISHES',
    categoryLabel: 'Swishes',
    tier: 'GOLD',
    target: 150,
    unit: 'swishes',
    getValue: (c) => c.totalSwishes,
  },
  {
    id: 'swish_350',
    title: 'Laser Precision',
    description: 'Dial in 350 clean swishes across career play.',
    category: 'SWISHES',
    categoryLabel: 'Swishes',
    tier: 'EMERALD',
    target: 350,
    unit: 'swishes',
    getValue: (c) => c.totalSwishes,
  },

  // Total Contests Played
  {
    id: 'contests_1',
    title: 'First Tip-Off',
    description: 'Complete your first official shootout contest.',
    category: 'CONTESTS',
    categoryLabel: 'Contests',
    tier: 'BRONZE',
    target: 1,
    unit: 'contests',
    getValue: (c) => c.contestsPlayed,
  },
  {
    id: 'contests_10',
    title: 'Arena Regular',
    description: 'Step to the racks in 10 completed contests.',
    category: 'CONTESTS',
    categoryLabel: 'Contests',
    tier: 'SILVER',
    target: 10,
    unit: 'contests',
    getValue: (c) => c.contestsPlayed,
  },
  {
    id: 'contests_25',
    title: 'Season Veteran',
    description: 'Log 25 full contests across Solo, Fast-Break, Heat Check, or PVP.',
    category: 'CONTESTS',
    categoryLabel: 'Contests',
    tier: 'GOLD',
    target: 25,
    unit: 'contests',
    getValue: (c) => c.contestsPlayed,
  },
  {
    id: 'contests_50',
    title: 'Iron Shooter',
    description: 'Endure and finish 50 career shootout contests.',
    category: 'CONTESTS',
    categoryLabel: 'Contests',
    tier: 'EMERALD',
    target: 50,
    unit: 'contests',
    getValue: (c) => c.contestsPlayed,
  },

  // Career Scoring & Streaks
  {
    id: 'score_500',
    title: 'Spotlight Scorer',
    description: 'Accumulate 500 total career points.',
    category: 'SCORING',
    categoryLabel: 'Scoring & Streaks',
    tier: 'BRONZE',
    target: 500,
    unit: 'pts',
    getValue: (c) => c.totalCareerScore,
  },
  {
    id: 'score_2000',
    title: 'Franchise Player',
    description: 'Reach 2,000 cumulative career points.',
    category: 'SCORING',
    categoryLabel: 'Scoring & Streaks',
    tier: 'SILVER',
    target: 2000,
    unit: 'pts',
    getValue: (c) => c.totalCareerScore,
  },
  {
    id: 'score_5000',
    title: 'Hall of Fame Volume',
    description: 'Amass 5,000 total career points.',
    category: 'SCORING',
    categoryLabel: 'Scoring & Streaks',
    tier: 'GOLD',
    target: 5000,
    unit: 'pts',
    getValue: (c) => c.totalCareerScore,
  },
  {
    id: 'streak_8',
    title: 'Heater Check',
    description: 'String together an all-time best streak of 8 straight makes.',
    category: 'SCORING',
    categoryLabel: 'Scoring & Streaks',
    tier: 'GOLD',
    target: 8,
    unit: 'streak',
    getValue: (c) => c.allTimeBestStreak,
  },
  {
    id: 'streak_15',
    title: 'Unconscious Range',
    description: 'Achieve an all-time best streak of 15 consecutive makes.',
    category: 'SCORING',
    categoryLabel: 'Scoring & Streaks',
    tier: 'EMERALD',
    target: 15,
    unit: 'streak',
    getValue: (c) => c.allTimeBestStreak,
  },
];

export function evaluateMilestones(career: CareerStats): EvaluatedMilestone[] {
  return CAREER_MILESTONES.map((m) => {
    const raw = Math.max(0, Math.round(m.getValue(career)));
    const current = Math.min(raw, m.target);
    const unlocked = raw >= m.target;
    const remaining = Math.max(0, m.target - raw);
    const progressPct = Math.min(100, Math.round((current / m.target) * 100));
    return {
      ...m,
      current,
      remaining,
      progressPct,
      unlocked,
    };
  });
}

export function getUnlockedMilestonesCount(career: CareerStats): number {
  return CAREER_MILESTONES.reduce((acc, m) => {
    return acc + (m.getValue(career) >= m.target ? 1 : 0);
  }, 0);
}
