import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  uid: text('uid').primaryKey(),
  email: text('email').notNull().default(''),
  username: text('username').notNull().unique(),
  usernameLower: text('username_lower').notNull().unique(),
  bestScore: integer('best_score').notNull().default(0),
  totalShotsMade: integer('total_shots_made').notNull().default(0),
  totalShotsAttempted: integer('total_shots_attempted').notNull().default(0),
  totalCareerScore: integer('total_career_score').notNull().default(0),
  allTimeBestStreak: integer('all_time_best_streak').notNull().default(0),
  contestsPlayed: integer('contests_played').notNull().default(0),
  totalSwishes: integer('total_swishes').notNull().default(0),
  totalSwishTrackedAttempts: integer('total_swish_tracked_attempts').notNull().default(0),
  totalBestStreakSum: integer('total_best_streak_sum').notNull().default(0),
  streakTrackedContests: integer('streak_tracked_contests').notNull().default(0),
  pvpWins: integer('pvp_wins').notNull().default(0),
  pvpLosses: integer('pvp_losses').notNull().default(0),
  pvpDraws: integer('pvp_draws').notNull().default(0),
  bestFastBreakMs: integer('best_fast_break_ms').notNull().default(0),
  bestFastBreakSplitsMs: integer('best_fast_break_splits_ms')
    .array()
    .notNull()
    .default([0, 0, 0, 0, 0]),
  fastBreakContests: integer('fast_break_contests').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rivalries = pgTable(
  'rivalries',
  {
    id: serial('id').primaryKey(),
    uid: text('uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    opponentKey: text('opponent_key').notNull(),
    opponentName: text('opponent_name').notNull(),
    wins: integer('wins').notNull().default(0),
    losses: integer('losses').notNull().default(0),
    draws: integer('draws').notNull().default(0),
    pointsFor: integer('points_for').notNull().default(0),
    pointsAgainst: integer('points_against').notNull().default(0),
    lastScoreFor: integer('last_score_for').notNull().default(0),
    lastScoreAgainst: integer('last_score_against').notNull().default(0),
    lastResult: text('last_result').notNull().default('DRAW'),
    currentStreak: integer('current_streak').notNull().default(0),
    lastPlayedAt: bigint('last_played_at', { mode: 'number' }).notNull().default(0),
  },
  (table) => [
    uniqueIndex('rivalries_uid_opponent_key_uidx').on(table.uid, table.opponentKey),
    index('rivalries_uid_idx').on(table.uid),
  ]
);

export const leagues = pgTable(
  'leagues',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    code: text('code').notNull().unique(),
    isPublic: boolean('is_public').notNull().default(true),
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    ownerName: text('owner_name').notNull(),
    memberCount: integer('member_count').notNull().default(1),
    maxMembers: integer('max_members').notNull().default(16),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('leagues_public_idx').on(table.isPublic)]
);

export const leagueMembers = pgTable(
  'league_members',
  {
    id: serial('id').primaryKey(),
    leagueId: text('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    uid: text('uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    username: text('username').notNull(),
    role: text('role').notNull().default('MEMBER'),
    wins: integer('wins').notNull().default(0),
    losses: integer('losses').notNull().default(0),
    draws: integer('draws').notNull().default(0),
    matchesPlayed: integer('matches_played').notNull().default(0),
    pointsFor: integer('points_for').notNull().default(0),
    pointsAgainst: integer('points_against').notNull().default(0),
    leaguePoints: integer('league_points').notNull().default(0),
    bestScore: integer('best_score').notNull().default(0),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('league_members_league_uid_uidx').on(table.leagueId, table.uid),
    index('league_members_uid_idx').on(table.uid),
  ]
);

export const friendships = pgTable(
  'friendships',
  {
    pairId: text('pair_id').primaryKey(),
    requesterUid: text('requester_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    requesterName: text('requester_name').notNull(),
    recipientUid: text('recipient_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    recipientName: text('recipient_name').notNull(),
    status: text('status').notNull().default('PENDING'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('friendships_requester_idx').on(table.requesterUid),
    index('friendships_recipient_idx').on(table.recipientUid),
  ]
);

export const pvpGlobalRankings = pgTable(
  'pvp_global_rankings',
  {
    uid: text('uid')
      .primaryKey()
      .references(() => users.uid, { onDelete: 'cascade' }),
    username: text('username').notNull(),
    bestScore: integer('best_score').notNull().default(0),
    bestCourtId: text('best_court_id').notNull().default('wooden_gym'),
    bestStreak: integer('best_streak').notNull().default(0),
    totalSwishes: integer('total_swishes').notNull().default(0),
    pvpMatchesPlayed: integer('pvp_matches_played').notNull().default(0),
    pvpWins: integer('pvp_wins').notNull().default(0),
    pvpLosses: integer('pvp_losses').notNull().default(0),
    pvpDraws: integer('pvp_draws').notNull().default(0),
    lastScore: integer('last_score').notNull().default(0),
    lastCourtId: text('last_court_id').notNull().default('wooden_gym'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('pvp_global_rankings_best_score_idx').on(table.bestScore)]
);

export const usersRelations = relations(users, ({ many, one }) => ({
  rivalries: many(rivalries),
  ownedLeagues: many(leagues),
  leagueMemberships: many(leagueMembers),
  sentFriendRequests: many(friendships, { relationName: 'requester' }),
  receivedFriendRequests: many(friendships, { relationName: 'recipient' }),
  globalRanking: one(pvpGlobalRankings, {
    fields: [users.uid],
    references: [pvpGlobalRankings.uid],
  }),
}));

export const rivalriesRelations = relations(rivalries, ({ one }) => ({
  user: one(users, {
    fields: [rivalries.uid],
    references: [users.uid],
  }),
}));

export const leaguesRelations = relations(leagues, ({ one, many }) => ({
  owner: one(users, {
    fields: [leagues.ownerUid],
    references: [users.uid],
  }),
  members: many(leagueMembers),
}));

export const leagueMembersRelations = relations(leagueMembers, ({ one }) => ({
  league: one(leagues, {
    fields: [leagueMembers.leagueId],
    references: [leagues.id],
  }),
  user: one(users, {
    fields: [leagueMembers.uid],
    references: [users.uid],
  }),
}));

export const friendshipsRelations = relations(friendships, ({ one }) => ({
  requester: one(users, {
    relationName: 'requester',
    fields: [friendships.requesterUid],
    references: [users.uid],
  }),
  recipient: one(users, {
    relationName: 'recipient',
    fields: [friendships.recipientUid],
    references: [users.uid],
  }),
}));

export const pvpGlobalRankingsRelations = relations(pvpGlobalRankings, ({ one }) => ({
  user: one(users, {
    fields: [pvpGlobalRankings.uid],
    references: [users.uid],
  }),
}));
