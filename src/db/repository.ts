import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  friendships,
  leagueMembers,
  leagues,
  pvpGlobalRankings,
  rivalries,
  users,
} from './schema.ts';
import type {
  CareerStats,
  CourtThemeId,
  FriendshipRecord,
  FriendshipStatus,
  GlobalRankingEntry,
  PvpLeague,
  PvpLeagueMember,
  RivalryRecord,
  UserProfile,
} from '../game/types.ts';

export class ClientSafeError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const VALID_COURT_IDS: CourtThemeId[] = [
  'wooden_gym',
  'street_asphalt',
  'neon_arena',
  'championship_gold',
];

function normalizeCourtIdValue(raw: unknown): CourtThemeId {
  return VALID_COURT_IDS.includes(raw as CourtThemeId)
    ? (raw as CourtThemeId)
    : 'wooden_gym';
}

function normalizeOpponentKey(name: string): string {
  return name.trim().replace(/^@+/, '').toLowerCase();
}

function normalizeSplitsArray(raw: unknown): number[] {
  const out = [0, 0, 0, 0, 0];
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < 5; i++) {
    const val = Number(raw[i]);
    if (Number.isFinite(val) && val > 0) {
      out[i] = Math.round(Math.min(3600000, val));
    }
  }
  return out;
}

function clampInt(raw: unknown, min = 0, max = 100000000): number {
  const n = Math.round(Number(raw) || 0);
  return Math.max(min, Math.min(max, n));
}

export function validateUsername(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 16) {
    return 'Username must be 3 to 16 characters.';
  }
  if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
    return 'Use only letters, numbers, and underscores.';
  }
  return null;
}

function sanitizeSafeUsername(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
  if (cleaned.length >= 3) return cleaned;
  return `${cleaned}Shooter`.slice(0, 16);
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === '23505') return true;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object' && (cause as { code?: unknown }).code === '23505') {
    return true;
  }
  return false;
}

function mapUserRow(row: typeof users.$inferSelect): UserProfile {
  return {
    uid: row.uid,
    username: row.username,
    bestScore: Math.max(0, row.bestScore),
    totalShotsMade: Math.max(0, row.totalShotsMade),
    totalShotsAttempted: Math.max(0, row.totalShotsAttempted),
    totalCareerScore: Math.max(0, row.totalCareerScore),
    allTimeBestStreak: Math.max(0, row.allTimeBestStreak),
    contestsPlayed: Math.max(0, row.contestsPlayed),
    totalSwishes: Math.max(0, row.totalSwishes),
    totalSwishTrackedAttempts: Math.max(0, row.totalSwishTrackedAttempts),
    totalBestStreakSum: Math.max(0, row.totalBestStreakSum),
    streakTrackedContests: Math.max(0, row.streakTrackedContests),
    pvpWins: Math.max(0, row.pvpWins),
    pvpLosses: Math.max(0, row.pvpLosses),
    pvpDraws: Math.max(0, row.pvpDraws),
    bestFastBreakMs: clampInt(row.bestFastBreakMs, 0, 3600000),
    bestFastBreakSplitsMs: normalizeSplitsArray(row.bestFastBreakSplitsMs),
    fastBreakContests: Math.max(0, row.fastBreakContests),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserProfileByUid(uid: string): Promise<UserProfile | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (rows.length === 0) return null;
    return mapUserRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (getUserProfileByUid):', error);
    throw new Error('Could not load user profile. Please try again later.', { cause: error });
  }
}

export async function isUsernameAvailable(
  rawUsername: string,
  excludeUid?: string
): Promise<boolean> {
  const err = validateUsername(rawUsername);
  if (err) return false;
  const lower = rawUsername.trim().toLowerCase();
  try {
    const rows = await db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.usernameLower, lower))
      .limit(1);
    if (rows.length === 0) return true;
    return Boolean(excludeUid && rows[0].uid === excludeUid);
  } catch (error) {
    console.error('Database query failed (isUsernameAvailable):', error);
    throw new Error('Could not verify username availability.', { cause: error });
  }
}

export async function createOrClaimUserProfile(
  uid: string,
  email: string,
  rawUsername: string,
  initialCareer: Partial<CareerStats>
): Promise<UserProfile> {
  const validationErr = validateUsername(rawUsername);
  if (validationErr) {
    throw new ClientSafeError(validationErr, 400);
  }

  const cleanUsername = rawUsername.trim();
  const lower = cleanUsername.toLowerCase();
  const cleanEmail = email.trim().slice(0, 254);

  const made = clampInt(initialCareer.totalShotsMade);
  const attempted = Math.max(made, clampInt(initialCareer.totalShotsAttempted));
  const swishes = clampInt(initialCareer.totalSwishes);
  const swishAttempts = Math.max(swishes, clampInt(initialCareer.totalSwishTrackedAttempts));

  try {
    const existingByName = await db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.usernameLower, lower))
      .limit(1);
    if (existingByName.length > 0 && existingByName[0].uid !== uid) {
      throw new ClientSafeError('That username is already claimed. Choose another.', 409);
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        username: cleanUsername,
        usernameLower: lower,
        bestScore: clampInt(initialCareer.bestScore),
        totalShotsMade: made,
        totalShotsAttempted: attempted,
        totalCareerScore: clampInt(initialCareer.totalCareerScore),
        allTimeBestStreak: clampInt(initialCareer.allTimeBestStreak),
        contestsPlayed: clampInt(initialCareer.contestsPlayed),
        totalSwishes: swishes,
        totalSwishTrackedAttempts: swishAttempts,
        totalBestStreakSum: clampInt(initialCareer.totalBestStreakSum),
        streakTrackedContests: clampInt(initialCareer.streakTrackedContests),
        pvpWins: clampInt(initialCareer.pvpWins),
        pvpLosses: clampInt(initialCareer.pvpLosses),
        pvpDraws: clampInt(initialCareer.pvpDraws),
        bestFastBreakMs: clampInt(initialCareer.bestFastBreakMs, 0, 3600000),
        bestFastBreakSplitsMs: normalizeSplitsArray(initialCareer.bestFastBreakSplitsMs),
        fastBreakContests: clampInt(initialCareer.fastBreakContests),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          username: cleanUsername,
          usernameLower: lower,
          updatedAt: new Date(),
        },
      })
      .returning();

    return mapUserRow(result[0]);
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    if (isPgUniqueViolation(error)) {
      throw new ClientSafeError('That username is already claimed. Choose another.', 409);
    }
    console.error('Database query failed (createOrClaimUserProfile):', error);
    throw new Error('Could not save shooter profile. Please try again later.', { cause: error });
  }
}

export async function updateUserUsername(
  uid: string,
  rawNewUsername: string
): Promise<UserProfile> {
  const validationErr = validateUsername(rawNewUsername);
  if (validationErr) {
    throw new ClientSafeError(validationErr, 400);
  }
  const cleanNew = rawNewUsername.trim();
  const newLower = cleanNew.toLowerCase();

  try {
    const updated = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(users)
        .where(eq(users.uid, uid))
        .limit(1);
      if (existing.length === 0) {
        throw new ClientSafeError('Shooter profile not found.', 404);
      }

      const conflict = await tx
        .select({ uid: users.uid })
        .from(users)
        .where(eq(users.usernameLower, newLower))
        .limit(1);
      if (conflict.length > 0 && conflict[0].uid !== uid) {
        throw new ClientSafeError('That username is already taken.', 409);
      }

      const rows = await tx
        .update(users)
        .set({
          username: cleanNew,
          usernameLower: newLower,
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid))
        .returning();

      await tx
        .update(leagues)
        .set({ ownerName: cleanNew })
        .where(eq(leagues.ownerUid, uid));
      await tx
        .update(leagueMembers)
        .set({ username: cleanNew })
        .where(eq(leagueMembers.uid, uid));
      await tx
        .update(friendships)
        .set({ requesterName: cleanNew, updatedAt: new Date() })
        .where(eq(friendships.requesterUid, uid));
      await tx
        .update(friendships)
        .set({ recipientName: cleanNew, updatedAt: new Date() })
        .where(eq(friendships.recipientUid, uid));
      await tx
        .update(pvpGlobalRankings)
        .set({ username: cleanNew, updatedAt: new Date() })
        .where(eq(pvpGlobalRankings.uid, uid));

      return rows[0];
    });

    return mapUserRow(updated);
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    if (isPgUniqueViolation(error)) {
      throw new ClientSafeError('That username is already taken.', 409);
    }
    console.error('Database query failed (updateUserUsername):', error);
    throw new Error('Could not update username. Please try again later.', { cause: error });
  }
}

export async function syncCareerStats(
  uid: string,
  career: Partial<CareerStats>
): Promise<void> {
  const made = clampInt(career.totalShotsMade);
  const attempted = Math.max(made, clampInt(career.totalShotsAttempted));
  const swishes = clampInt(career.totalSwishes);
  const swishAttempts = Math.max(swishes, clampInt(career.totalSwishTrackedAttempts));

  try {
    await db
      .update(users)
      .set({
        bestScore: clampInt(career.bestScore),
        totalShotsMade: made,
        totalShotsAttempted: attempted,
        totalCareerScore: clampInt(career.totalCareerScore),
        allTimeBestStreak: clampInt(career.allTimeBestStreak),
        contestsPlayed: clampInt(career.contestsPlayed),
        totalSwishes: swishes,
        totalSwishTrackedAttempts: swishAttempts,
        totalBestStreakSum: clampInt(career.totalBestStreakSum),
        streakTrackedContests: clampInt(career.streakTrackedContests),
        pvpWins: clampInt(career.pvpWins),
        pvpLosses: clampInt(career.pvpLosses),
        pvpDraws: clampInt(career.pvpDraws),
        bestFastBreakMs: clampInt(career.bestFastBreakMs, 0, 3600000),
        bestFastBreakSplitsMs: normalizeSplitsArray(career.bestFastBreakSplitsMs),
        fastBreakContests: clampInt(career.fastBreakContests),
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid));
  } catch (error) {
    console.error('Database query failed (syncCareerStats):', error);
    throw new Error('Could not sync career stats.', { cause: error });
  }
}

export async function getUserRivalries(
  uid: string
): Promise<Record<string, RivalryRecord>> {
  try {
    const rows = await db
      .select()
      .from(rivalries)
      .where(eq(rivalries.uid, uid))
      .limit(100);
    const map: Record<string, RivalryRecord> = {};
    for (const r of rows) {
      const lastResult =
        r.lastResult === 'WIN' || r.lastResult === 'LOSS' || r.lastResult === 'DRAW'
          ? r.lastResult
          : 'DRAW';
      map[r.opponentKey] = {
        opponentKey: r.opponentKey,
        opponentName: r.opponentName,
        wins: Math.max(0, r.wins),
        losses: Math.max(0, r.losses),
        draws: Math.max(0, r.draws),
        pointsFor: Math.max(0, r.pointsFor),
        pointsAgainst: Math.max(0, r.pointsAgainst),
        lastScoreFor: Math.max(0, r.lastScoreFor),
        lastScoreAgainst: Math.max(0, r.lastScoreAgainst),
        lastResult,
        currentStreak: r.currentStreak,
        lastPlayedAt: Math.max(0, r.lastPlayedAt),
      };
    }
    return map;
  } catch (error) {
    console.error('Database query failed (getUserRivalries):', error);
    throw new Error('Could not load rivalry records.', { cause: error });
  }
}

export async function upsertRivalry(
  uid: string,
  rivalry: Partial<RivalryRecord>
): Promise<void> {
  const opponentName = String(rivalry.opponentName ?? '').trim().slice(0, 24);
  const opponentKey = normalizeOpponentKey(String(rivalry.opponentKey || opponentName));
  if (!opponentKey) {
    throw new ClientSafeError('Invalid rivalry opponent.', 400);
  }
  const lastResult =
    rivalry.lastResult === 'WIN' || rivalry.lastResult === 'LOSS' || rivalry.lastResult === 'DRAW'
      ? rivalry.lastResult
      : 'DRAW';
  const payload = {
    uid,
    opponentKey,
    opponentName: opponentName || opponentKey,
    wins: clampInt(rivalry.wins),
    losses: clampInt(rivalry.losses),
    draws: clampInt(rivalry.draws),
    pointsFor: clampInt(rivalry.pointsFor),
    pointsAgainst: clampInt(rivalry.pointsAgainst),
    lastScoreFor: clampInt(rivalry.lastScoreFor),
    lastScoreAgainst: clampInt(rivalry.lastScoreAgainst),
    lastResult,
    currentStreak: clampInt(rivalry.currentStreak, -100000, 100000),
    lastPlayedAt: Math.max(0, Math.round(Number(rivalry.lastPlayedAt) || 0)),
  };

  try {
    await db
      .insert(rivalries)
      .values(payload)
      .onConflictDoUpdate({
        target: [rivalries.uid, rivalries.opponentKey],
        set: {
          opponentName: payload.opponentName,
          wins: payload.wins,
          losses: payload.losses,
          draws: payload.draws,
          pointsFor: payload.pointsFor,
          pointsAgainst: payload.pointsAgainst,
          lastScoreFor: payload.lastScoreFor,
          lastScoreAgainst: payload.lastScoreAgainst,
          lastResult: payload.lastResult,
          currentStreak: payload.currentStreak,
          lastPlayedAt: payload.lastPlayedAt,
        },
      });
  } catch (error) {
    console.error('Database query failed (upsertRivalry):', error);
    throw new Error('Could not save rivalry record.', { cause: error });
  }
}

function generateLeagueCodeCandidate(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

async function hydrateLeaguesWithMemberUids(
  leagueRows: (typeof leagues.$inferSelect)[]
): Promise<PvpLeague[]> {
  if (leagueRows.length === 0) return [];
  const leagueIds = leagueRows.map((l) => l.id);
  const memberRows = await db
    .select({
      leagueId: leagueMembers.leagueId,
      uid: leagueMembers.uid,
    })
    .from(leagueMembers)
    .where(inArray(leagueMembers.leagueId, leagueIds));

  const membersByLeague = new Map<string, string[]>();
  for (const m of memberRows) {
    const arr = membersByLeague.get(m.leagueId) ?? [];
    arr.push(m.uid);
    membersByLeague.set(m.leagueId, arr);
  }

  return leagueRows.map((l) => {
    const memberUids = membersByLeague.get(l.id) ?? [l.ownerUid];
    return {
      id: l.id,
      name: l.name,
      description: l.description,
      code: l.code,
      isPublic: l.isPublic,
      ownerUid: l.ownerUid,
      ownerName: l.ownerName,
      memberUids,
      memberCount: Math.max(1, l.memberCount, memberUids.length),
      maxMembers: Math.max(2, Math.min(25, l.maxMembers)),
      createdAtMs: l.createdAt.getTime(),
    };
  });
}

export async function createLeague(
  uid: string,
  rawName: string,
  rawDescription: string,
  isPublic: boolean,
  maxMembers = 16
): Promise<PvpLeague> {
  const name = rawName.trim().slice(0, 28);
  if (name.length < 3) {
    throw new ClientSafeError('League name must be at least 3 characters.', 400);
  }
  const description = rawDescription.trim().slice(0, 120);
  const clampedMax = Math.max(2, Math.min(25, Math.round(Number(maxMembers) || 16)));

  try {
    const profile = await getUserProfileByUid(uid);
    if (!profile) {
      throw new ClientSafeError('Create your shooter handle before creating a league.', 400);
    }
    const cleanUsername = sanitizeSafeUsername(profile.username);

    let chosenCode = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateLeagueCodeCandidate();
      const existing = await db
        .select({ id: leagues.id })
        .from(leagues)
        .where(eq(leagues.code, candidate))
        .limit(1);
      if (existing.length === 0) {
        chosenCode = candidate;
        break;
      }
    }
    if (!chosenCode) {
      throw new ClientSafeError('Could not reserve a unique league code. Try again.', 500);
    }

    const leagueId = `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

    const createdRow = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(leagues)
        .values({
          id: leagueId,
          name,
          description,
          code: chosenCode,
          isPublic: Boolean(isPublic),
          ownerUid: uid,
          ownerName: cleanUsername,
          memberCount: 1,
          maxMembers: clampedMax,
        })
        .returning();

      await tx.insert(leagueMembers).values({
        leagueId,
        uid,
        username: cleanUsername,
        role: 'OWNER',
      });

      return inserted[0];
    });

    const [hydrated] = await hydrateLeaguesWithMemberUids([createdRow]);
    return hydrated;
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (createLeague):', error);
    throw new Error('Could not create league. Please try again later.', { cause: error });
  }
}

export async function joinLeagueByCode(
  rawCode: string,
  uid: string
): Promise<PvpLeague> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    throw new ClientSafeError('Enter a valid 6-character league invite code.', 400);
  }

  try {
    const profile = await getUserProfileByUid(uid);
    if (!profile) {
      throw new ClientSafeError('Create your shooter handle before joining a league.', 400);
    }
    const cleanUsername = sanitizeSafeUsername(profile.username);

    const updatedLeagueRow = await db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(leagues)
        .where(eq(leagues.code, code))
        .limit(1);
      if (found.length === 0) {
        throw new ClientSafeError('No league found with that invite code.', 404);
      }
      const leagueRow = found[0];

      const existingMembership = await tx
        .select({ id: leagueMembers.id })
        .from(leagueMembers)
        .where(and(eq(leagueMembers.leagueId, leagueRow.id), eq(leagueMembers.uid, uid)))
        .limit(1);
      if (existingMembership.length > 0) {
        return leagueRow;
      }

      const currentMembers = await tx
        .select({ uid: leagueMembers.uid })
        .from(leagueMembers)
        .where(eq(leagueMembers.leagueId, leagueRow.id));
      if (currentMembers.length >= leagueRow.maxMembers) {
        throw new ClientSafeError('This league has reached its maximum capacity.', 400);
      }

      await tx
        .insert(leagueMembers)
        .values({
          leagueId: leagueRow.id,
          uid,
          username: cleanUsername,
          role: 'MEMBER',
        })
        .onConflictDoNothing();

      const updatedRows = await tx
        .update(leagues)
        .set({ memberCount: currentMembers.length + 1 })
        .where(eq(leagues.id, leagueRow.id))
        .returning();

      return updatedRows[0];
    });

    const [hydrated] = await hydrateLeaguesWithMemberUids([updatedLeagueRow]);
    return hydrated;
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (joinLeagueByCode):', error);
    throw new Error('Could not join league. Please try again later.', { cause: error });
  }
}

export async function joinPublicLeague(
  leagueId: string,
  uid: string
): Promise<PvpLeague> {
  try {
    const profile = await getUserProfileByUid(uid);
    if (!profile) {
      throw new ClientSafeError('Create your shooter handle before joining a league.', 400);
    }
    const cleanUsername = sanitizeSafeUsername(profile.username);

    const updatedLeagueRow = await db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(leagues)
        .where(eq(leagues.id, leagueId))
        .limit(1);
      if (found.length === 0) {
        throw new ClientSafeError('League not found.', 404);
      }
      const leagueRow = found[0];
      if (!leagueRow.isPublic) {
        throw new ClientSafeError('This league is invite-only. Use the 6-character code.', 403);
      }

      const existingMembership = await tx
        .select({ id: leagueMembers.id })
        .from(leagueMembers)
        .where(and(eq(leagueMembers.leagueId, leagueRow.id), eq(leagueMembers.uid, uid)))
        .limit(1);
      if (existingMembership.length > 0) {
        return leagueRow;
      }

      const currentMembers = await tx
        .select({ uid: leagueMembers.uid })
        .from(leagueMembers)
        .where(eq(leagueMembers.leagueId, leagueRow.id));
      if (currentMembers.length >= leagueRow.maxMembers) {
        throw new ClientSafeError('This league has reached its maximum capacity.', 400);
      }

      await tx
        .insert(leagueMembers)
        .values({
          leagueId: leagueRow.id,
          uid,
          username: cleanUsername,
          role: 'MEMBER',
        })
        .onConflictDoNothing();

      const updatedRows = await tx
        .update(leagues)
        .set({ memberCount: currentMembers.length + 1 })
        .where(eq(leagues.id, leagueRow.id))
        .returning();

      return updatedRows[0];
    });

    const [hydrated] = await hydrateLeaguesWithMemberUids([updatedLeagueRow]);
    return hydrated;
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (joinPublicLeague):', error);
    throw new Error('Could not join league. Please try again later.', { cause: error });
  }
}

export async function leaveOrDisbandLeague(
  leagueId: string,
  uid: string
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(leagues)
        .where(eq(leagues.id, leagueId))
        .limit(1);
      if (found.length === 0) return;
      const leagueRow = found[0];

      if (leagueRow.ownerUid === uid) {
        const currentMembers = await tx
          .select({ uid: leagueMembers.uid })
          .from(leagueMembers)
          .where(eq(leagueMembers.leagueId, leagueId));
        if (currentMembers.length > 1) {
          throw new ClientSafeError(
            'Owners can only disband a league after all other members leave.',
            400
          );
        }
        await tx.delete(leagues).where(eq(leagues.id, leagueId));
      } else {
        await tx
          .delete(leagueMembers)
          .where(and(eq(leagueMembers.leagueId, leagueId), eq(leagueMembers.uid, uid)));
        const remaining = await tx
          .select({ uid: leagueMembers.uid })
          .from(leagueMembers)
          .where(eq(leagueMembers.leagueId, leagueId));
        await tx
          .update(leagues)
          .set({ memberCount: Math.max(1, remaining.length) })
          .where(eq(leagues.id, leagueId));
      }
    });
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (leaveOrDisbandLeague):', error);
    throw new Error('Could not update league membership.', { cause: error });
  }
}

export async function getMyLeagues(uid: string): Promise<PvpLeague[]> {
  try {
    const memberships = await db
      .select({ leagueId: leagueMembers.leagueId })
      .from(leagueMembers)
      .where(eq(leagueMembers.uid, uid));
    if (memberships.length === 0) return [];
    const leagueIds = memberships.map((m) => m.leagueId);
    const rows = await db
      .select()
      .from(leagues)
      .where(inArray(leagues.id, leagueIds))
      .orderBy(desc(leagues.createdAt))
      .limit(50);
    return hydrateLeaguesWithMemberUids(rows);
  } catch (error) {
    console.error('Database query failed (getMyLeagues):', error);
    throw new Error('Could not load your leagues.', { cause: error });
  }
}

export async function getPublicLeagues(): Promise<PvpLeague[]> {
  try {
    const rows = await db
      .select()
      .from(leagues)
      .where(eq(leagues.isPublic, true))
      .orderBy(desc(leagues.memberCount), desc(leagues.createdAt))
      .limit(24);
    return hydrateLeaguesWithMemberUids(rows);
  } catch (error) {
    console.error('Database query failed (getPublicLeagues):', error);
    throw new Error('Could not load public leagues.', { cause: error });
  }
}

export async function getLeagueMembers(
  leagueId: string,
  viewerUid: string
): Promise<PvpLeagueMember[]> {
  try {
    const found = await db
      .select()
      .from(leagues)
      .where(eq(leagues.id, leagueId))
      .limit(1);
    if (found.length === 0) {
      throw new ClientSafeError('League not found.', 404);
    }

    const rows = await db
      .select()
      .from(leagueMembers)
      .where(eq(leagueMembers.leagueId, leagueId))
      .limit(50);

    if (!found[0].isPublic && !rows.some((r) => r.uid === viewerUid)) {
      throw new ClientSafeError('Only league members can view private league standings.', 403);
    }

    const list: PvpLeagueMember[] = rows.map((d) => ({
      uid: d.uid,
      username: d.username,
      role: d.role === 'OWNER' ? 'OWNER' : 'MEMBER',
      wins: Math.max(0, d.wins),
      losses: Math.max(0, d.losses),
      draws: Math.max(0, d.draws),
      matchesPlayed: Math.max(0, d.matchesPlayed),
      pointsFor: Math.max(0, d.pointsFor),
      pointsAgainst: Math.max(0, d.pointsAgainst),
      leaguePoints: Math.max(0, d.leaguePoints),
      bestScore: Math.max(0, d.bestScore),
      joinedAtMs: d.joinedAt.getTime(),
    }));

    list.sort((a, b) => {
      if (b.leaguePoints !== a.leaguePoints) return b.leaguePoints - a.leaguePoints;
      const diffA = a.pointsFor - a.pointsAgainst;
      const diffB = b.pointsFor - b.pointsAgainst;
      if (diffB !== diffA) return diffB - diffA;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.bestScore - a.bestScore;
    });
    return list;
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (getLeagueMembers):', error);
    throw new Error('Could not load league standings.', { cause: error });
  }
}

export async function recordLeagueMatchResult(
  leagueId: string,
  uid: string,
  result: 'WIN' | 'LOSS' | 'DRAW',
  myScore: number,
  oppScore: number
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const found = await tx
        .select()
        .from(leagueMembers)
        .where(and(eq(leagueMembers.leagueId, leagueId), eq(leagueMembers.uid, uid)))
        .limit(1);
      if (found.length === 0) return;
      const d = found[0];

      const wins = Math.max(0, d.wins) + (result === 'WIN' ? 1 : 0);
      const losses = Math.max(0, d.losses) + (result === 'LOSS' ? 1 : 0);
      const draws = Math.max(0, d.draws) + (result === 'DRAW' ? 1 : 0);
      const matchesPlayed = wins + losses + draws;
      const clampedMyScore = clampInt(myScore, 0, 50000);
      const clampedOppScore = clampInt(oppScore, 0, 50000);
      const pointsFor = Math.max(0, d.pointsFor) + clampedMyScore;
      const pointsAgainst = Math.max(0, d.pointsAgainst) + clampedOppScore;
      const leaguePoints = wins * 3 + draws;
      const bestScore = Math.max(d.bestScore, clampedMyScore);

      await tx
        .update(leagueMembers)
        .set({
          wins,
          losses,
          draws,
          matchesPlayed,
          pointsFor,
          pointsAgainst,
          leaguePoints,
          bestScore,
        })
        .where(eq(leagueMembers.id, d.id));
    });
  } catch (error) {
    console.error('Database query failed (recordLeagueMatchResult):', error);
    throw new Error('Could not record league match result.', { cause: error });
  }
}

export function buildFriendshipPairId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

export async function listFriendshipsForUid(uid: string): Promise<FriendshipRecord[]> {
  try {
    const rows = await db
      .select()
      .from(friendships)
      .where(or(eq(friendships.requesterUid, uid), eq(friendships.recipientUid, uid)))
      .limit(100);

    const list: FriendshipRecord[] = rows.map((row) => {
      const status: FriendshipStatus = row.status === 'ACCEPTED' ? 'ACCEPTED' : 'PENDING';
      const isIncoming = row.recipientUid === uid;
      const friendUid = row.requesterUid === uid ? row.recipientUid : row.requesterUid;
      const friendUsername = row.requesterUid === uid ? row.recipientName : row.requesterName;
      const sorted: [string, string] =
        row.requesterUid < row.recipientUid
          ? [row.requesterUid, row.recipientUid]
          : [row.recipientUid, row.requesterUid];
      return {
        pairId: row.pairId,
        memberUids: sorted,
        requesterUid: row.requesterUid,
        requesterName: row.requesterName,
        recipientUid: row.recipientUid,
        recipientName: row.recipientName,
        friendUid,
        friendUsername,
        status,
        isIncoming,
        createdAtMs: row.createdAt.getTime(),
        updatedAtMs: row.updatedAt.getTime(),
      };
    });

    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'PENDING' ? -1 : 1;
      if (a.status === 'PENDING' && a.isIncoming !== b.isIncoming) {
        return a.isIncoming ? -1 : 1;
      }
      return b.updatedAtMs - a.updatedAtMs;
    });
    return list;
  } catch (error) {
    console.error('Database query failed (listFriendshipsForUid):', error);
    throw new Error('Could not load friends roster.', { cause: error });
  }
}

export async function sendFriendRequestByTargetUid(
  myUid: string,
  targetUid: string
): Promise<{
  outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_PENDING' | 'ALREADY_FRIENDS';
  targetUsername: string;
}> {
  if (!targetUid || myUid === targetUid) {
    throw new ClientSafeError('You cannot add yourself as a friend.', 400);
  }

  try {
    const me = await getUserProfileByUid(myUid);
    if (!me) {
      throw new ClientSafeError('Create your shooter handle before adding friends.', 400);
    }
    const target = await getUserProfileByUid(targetUid);
    if (!target) {
      throw new ClientSafeError('No shooter found for that player.', 404);
    }

    const pairId = buildFriendshipPairId(myUid, targetUid);
    const outcome = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(friendships)
        .where(eq(friendships.pairId, pairId))
        .limit(1);
      if (existing.length > 0) {
        const row = existing[0];
        if (row.status === 'ACCEPTED') return 'ALREADY_FRIENDS' as const;
        if (row.recipientUid === myUid) {
          await tx
            .update(friendships)
            .set({
              status: 'ACCEPTED',
              recipientName: me.username,
              updatedAt: new Date(),
            })
            .where(eq(friendships.pairId, pairId));
          return 'ACCEPTED' as const;
        }
        return 'ALREADY_PENDING' as const;
      }

      await tx.insert(friendships).values({
        pairId,
        requesterUid: myUid,
        requesterName: me.username,
        recipientUid: target.uid,
        recipientName: target.username,
        status: 'PENDING',
      });
      return 'SENT' as const;
    });

    return { outcome, targetUsername: target.username };
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (sendFriendRequestByTargetUid):', error);
    throw new Error('Could not send friend request.', { cause: error });
  }
}

export async function sendFriendRequestByUsername(
  myUid: string,
  rawTargetUsername: string
): Promise<{
  outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_PENDING' | 'ALREADY_FRIENDS';
  targetUsername: string;
  targetUid: string;
}> {
  const cleaned = rawTargetUsername.trim().replace(/^@+/, '');
  const err = validateUsername(cleaned);
  if (err) {
    throw new ClientSafeError(err, 400);
  }
  const lower = cleaned.toLowerCase();

  try {
    const rows = await db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.usernameLower, lower))
      .limit(1);
    if (rows.length === 0) {
      throw new ClientSafeError('No shooter found with that @username.', 404);
    }
    const targetUid = rows[0].uid;
    const res = await sendFriendRequestByTargetUid(myUid, targetUid);
    return { ...res, targetUid };
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (sendFriendRequestByUsername):', error);
    throw new Error('Could not send friend request.', { cause: error });
  }
}

export async function acceptFriendRequest(
  pairId: string,
  myUid: string
): Promise<{ requesterUid: string; recipientUid: string }> {
  try {
    const me = await getUserProfileByUid(myUid);
    if (!me) {
      throw new ClientSafeError('Shooter profile not found.', 404);
    }

    const existing = await db
      .select()
      .from(friendships)
      .where(eq(friendships.pairId, pairId))
      .limit(1);
    if (existing.length === 0) {
      throw new ClientSafeError('Friend request no longer exists.', 404);
    }
    const row = existing[0];
    if (row.recipientUid !== myUid) {
      throw new ClientSafeError('Only the recipient can accept this friend request.', 403);
    }

    await db
      .update(friendships)
      .set({
        status: 'ACCEPTED',
        recipientName: me.username,
        updatedAt: new Date(),
      })
      .where(eq(friendships.pairId, pairId));

    return { requesterUid: row.requesterUid, recipientUid: row.recipientUid };
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (acceptFriendRequest):', error);
    throw new Error('Could not accept friend request.', { cause: error });
  }
}

export async function declineOrRemoveFriendship(
  pairId: string,
  myUid: string
): Promise<{ memberUids: string[] }> {
  try {
    const existing = await db
      .select()
      .from(friendships)
      .where(eq(friendships.pairId, pairId))
      .limit(1);
    if (existing.length === 0) {
      return { memberUids: [] };
    }
    const row = existing[0];
    if (row.requesterUid !== myUid && row.recipientUid !== myUid) {
      throw new ClientSafeError('Not authorized to modify this friendship.', 403);
    }
    await db.delete(friendships).where(eq(friendships.pairId, pairId));
    return { memberUids: [row.requesterUid, row.recipientUid] };
  } catch (error) {
    if (error instanceof ClientSafeError) throw error;
    console.error('Database query failed (declineOrRemoveFriendship):', error);
    throw new Error('Could not remove friendship.', { cause: error });
  }
}

function mapGlobalRankingRow(
  row: typeof pvpGlobalRankings.$inferSelect
): GlobalRankingEntry {
  const bestScore = clampInt(row.bestScore, 0, 50000);
  const lastScore = clampInt(row.lastScore, 0, bestScore);
  const pvpWins = clampInt(row.pvpWins, 0, 1000000);
  const pvpLosses = clampInt(row.pvpLosses, 0, 1000000);
  const pvpDraws = clampInt(row.pvpDraws, 0, 1000000);
  return {
    uid: row.uid,
    username: row.username,
    bestScore,
    bestCourtId: normalizeCourtIdValue(row.bestCourtId),
    bestStreak: clampInt(row.bestStreak, 0, 500),
    totalSwishes: clampInt(row.totalSwishes, 0, 10000000),
    pvpMatchesPlayed: Math.max(1, clampInt(row.pvpMatchesPlayed, 1, 1000000)),
    pvpWins,
    pvpLosses,
    pvpDraws,
    lastScore,
    lastCourtId: normalizeCourtIdValue(row.lastCourtId),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

export async function syncPvpGlobalRanking(
  uid: string,
  courtId: CourtThemeId,
  matchScore: number,
  matchBestStreak: number,
  matchSwishes: number,
  result: 'WIN' | 'LOSS' | 'DRAW'
): Promise<void> {
  const safeCourtId = normalizeCourtIdValue(courtId);
  const clampedScore = clampInt(matchScore, 0, 50000);
  const clampedStreak = clampInt(matchBestStreak, 0, 500);
  const clampedSwishes = clampInt(matchSwishes, 0, 10000000);

  try {
    const profile = await getUserProfileByUid(uid);
    if (!profile) return;
    const cleanName = sanitizeSafeUsername(profile.username);

    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(pvpGlobalRankings)
        .where(eq(pvpGlobalRankings.uid, uid))
        .limit(1);

      if (existing.length === 0) {
        await tx.insert(pvpGlobalRankings).values({
          uid,
          username: cleanName,
          bestScore: clampedScore,
          bestCourtId: safeCourtId,
          bestStreak: clampedStreak,
          totalSwishes: clampedSwishes,
          pvpMatchesPlayed: 1,
          pvpWins: result === 'WIN' ? 1 : 0,
          pvpLosses: result === 'LOSS' ? 1 : 0,
          pvpDraws: result === 'DRAW' ? 1 : 0,
          lastScore: clampedScore,
          lastCourtId: safeCourtId,
          updatedAt: new Date(),
        });
      } else {
        const cur = existing[0];
        const nextWins = Math.min(1000000, Math.max(0, cur.pvpWins) + (result === 'WIN' ? 1 : 0));
        const nextLosses = Math.min(
          1000000,
          Math.max(0, cur.pvpLosses) + (result === 'LOSS' ? 1 : 0)
        );
        const nextDraws = Math.min(
          1000000,
          Math.max(0, cur.pvpDraws) + (result === 'DRAW' ? 1 : 0)
        );
        const nextMatches = Math.min(1000000, Math.max(1, nextWins + nextLosses + nextDraws));

        await tx
          .update(pvpGlobalRankings)
          .set({
            username: cleanName,
            bestScore: Math.max(cur.bestScore, clampedScore),
            bestCourtId: clampedScore >= cur.bestScore ? safeCourtId : cur.bestCourtId,
            bestStreak: Math.max(cur.bestStreak, clampedStreak),
            totalSwishes: Math.min(10000000, Math.max(0, cur.totalSwishes) + clampedSwishes),
            pvpMatchesPlayed: nextMatches,
            pvpWins: nextWins,
            pvpLosses: nextLosses,
            pvpDraws: nextDraws,
            lastScore: clampedScore,
            lastCourtId: safeCourtId,
            updatedAt: new Date(),
          })
          .where(eq(pvpGlobalRankings.uid, uid));
      }
    });
  } catch (error) {
    console.error('Database query failed (syncPvpGlobalRanking):', error);
    throw new Error('Could not sync global PVP ranking.', { cause: error });
  }
}

export async function getGlobalRankings(
  currentUid: string,
  topLimit = 100
): Promise<{
  entries: GlobalRankingEntry[];
  myEntry: GlobalRankingEntry | null;
  myRank: number | null;
}> {
  const safeLimit = Math.max(1, Math.min(100, Math.round(topLimit)));
  try {
    const rows = await db
      .select()
      .from(pvpGlobalRankings)
      .orderBy(
        desc(pvpGlobalRankings.bestScore),
        desc(pvpGlobalRankings.pvpWins),
        desc(pvpGlobalRankings.bestStreak),
        desc(pvpGlobalRankings.totalSwishes),
        pvpGlobalRankings.updatedAt
      )
      .limit(safeLimit);

    const entries = rows.map(mapGlobalRankingRow);
    const idx = entries.findIndex((e) => e.uid === currentUid);
    if (idx >= 0) {
      return { entries, myEntry: entries[idx], myRank: idx + 1 };
    }

    const myRows = await db
      .select()
      .from(pvpGlobalRankings)
      .where(eq(pvpGlobalRankings.uid, currentUid))
      .limit(1);
    return {
      entries,
      myEntry: myRows.length > 0 ? mapGlobalRankingRow(myRows[0]) : null,
      myRank: null,
    };
  } catch (error) {
    console.error('Database query failed (getGlobalRankings):', error);
    throw new Error('Could not load global PVP rankings.', { cause: error });
  }
}

export async function getRankingEntriesByUids(
  uids: string[]
): Promise<Record<string, GlobalRankingEntry>> {
  const unique = Array.from(
    new Set(uids.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))
  ).slice(0, 25);
  if (unique.length === 0) return {};

  try {
    const rows = await db
      .select()
      .from(pvpGlobalRankings)
      .where(inArray(pvpGlobalRankings.uid, unique));
    const out: Record<string, GlobalRankingEntry> = {};
    for (const r of rows) {
      out[r.uid] = mapGlobalRankingRow(r);
    }
    return out;
  } catch (error) {
    console.error('Database query failed (getRankingEntriesByUids):', error);
    throw new Error('Could not load friend ranking benchmarks.', { cause: error });
  }
}

export async function deleteUserAccountData(uid: string): Promise<{ friendUids: string[] }> {
  try {
    return await db.transaction(async (tx) => {
      const friendshipRows = await tx
        .select({
          requesterUid: friendships.requesterUid,
          recipientUid: friendships.recipientUid,
        })
        .from(friendships)
        .where(or(eq(friendships.requesterUid, uid), eq(friendships.recipientUid, uid)));

      const friendUids = Array.from(
        new Set(
          friendshipRows
            .map((r) => (r.requesterUid === uid ? r.recipientUid : r.requesterUid))
            .filter((otherUid) => Boolean(otherUid) && otherUid !== uid)
        )
      );

      const membershipRows = await tx
        .select({ leagueId: leagueMembers.leagueId })
        .from(leagueMembers)
        .where(eq(leagueMembers.uid, uid));
      const affectedLeagueIds = Array.from(new Set(membershipRows.map((m) => m.leagueId)));

      await tx.delete(users).where(eq(users.uid, uid));

      for (const leagueId of affectedLeagueIds) {
        const survivingLeague = await tx
          .select({ id: leagues.id })
          .from(leagues)
          .where(eq(leagues.id, leagueId))
          .limit(1);
        if (survivingLeague.length === 0) continue;

        const remainingMembers = await tx
          .select({ id: leagueMembers.id })
          .from(leagueMembers)
          .where(eq(leagueMembers.leagueId, leagueId));
        await tx
          .update(leagues)
          .set({ memberCount: Math.max(1, remainingMembers.length) })
          .where(eq(leagues.id, leagueId));
      }

      return { friendUids };
    });
  } catch (error) {
    console.error('Database query failed (deleteUserAccountData):', error);
    throw new Error('Could not delete user profile and data. Please try again later.', {
      cause: error,
    });
  }
}

