import express from 'express';
import {
  acceptFriendRequest,
  ClientSafeError,
  createLeague,
  createOrClaimUserProfile,
  declineOrRemoveFriendship,
  deleteUserAccountData,
  getGlobalRankings,
  getLeagueMembers,
  getMyLeagues,
  getPublicLeagues,
  getRankingEntriesByUids,
  getUserProfileByUid,
  getUserRivalries,
  isUsernameAvailable,
  joinLeagueByCode,
  joinPublicLeague,
  leaveOrDisbandLeague,
  listFriendshipsForUid,
  recordLeagueMatchResult,
  sendFriendRequestByTargetUid,
  sendFriendRequestByUsername,
  syncCareerStats,
  syncPvpGlobalRanking,
  updateUserUsername,
  upsertRivalry,
} from '../db/repository.ts';
import { type AuthRequest, requireAuth } from '../middleware/auth.ts';
import type { CourtThemeId } from '../game/types.ts';

function handleRouteError(res: express.Response, err: unknown, fallback: string) {
  if (err instanceof ClientSafeError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  const msg = err instanceof Error && err.message ? err.message : fallback;
  return res.status(500).json({ error: msg });
}

export function createApiRouter(options?: {
  onFriendshipsChanged?: (uids: string[]) => void;
}): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '256kb' }));
  router.use(requireAuth);

  router.get('/profile', async (req: AuthRequest, res) => {
    try {
      const profile = await getUserProfileByUid(req.user!.uid);
      return res.json({ profile });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load shooter profile.');
    }
  });

  router.get('/usernames/available', async (req: AuthRequest, res) => {
    try {
      const raw = typeof req.query.username === 'string' ? req.query.username : '';
      const available = await isUsernameAvailable(raw, req.user!.uid);
      return res.json({ available });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to check username.');
    }
  });

  router.post('/profile', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { username?: unknown; career?: unknown };
      const username = typeof body.username === 'string' ? body.username : '';
      const career =
        body.career && typeof body.career === 'object'
          ? (body.career as Record<string, unknown>)
          : {};
      const profile = await createOrClaimUserProfile(
        req.user!.uid,
        req.user!.email || '',
        username,
        career
      );
      return res.status(201).json({ profile });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to create shooter profile.');
    }
  });

  router.patch('/profile/username', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { username?: unknown };
      const username = typeof body.username === 'string' ? body.username : '';
      const profile = await updateUserUsername(req.user!.uid, username);
      return res.json({ profile });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update username.');
    }
  });

  router.put('/profile/career', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { career?: unknown };
      const career =
        body.career && typeof body.career === 'object'
          ? (body.career as Record<string, unknown>)
          : {};
      await syncCareerStats(req.user!.uid, career);
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to sync career stats.');
    }
  });

  router.delete('/profile', async (req: AuthRequest, res) => {
    try {
      const affected = await deleteUserAccountData(req.user!.uid);
      if (affected.friendUids.length > 0) {
        options?.onFriendshipsChanged?.(affected.friendUids);
      }
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to delete user profile and data.');
    }
  });

  router.get('/rivalries', async (req: AuthRequest, res) => {
    try {
      const map = await getUserRivalries(req.user!.uid);
      return res.json({ rivalries: map });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load rivalries.');
    }
  });

  router.put('/rivalries', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { rivalry?: unknown };
      const rivalry =
        body.rivalry && typeof body.rivalry === 'object'
          ? (body.rivalry as Record<string, unknown>)
          : {};
      await upsertRivalry(req.user!.uid, rivalry);
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to sync rivalry.');
    }
  });

  router.get('/leagues', async (req: AuthRequest, res) => {
    try {
      const [myLeagues, publicLeagues] = await Promise.all([
        getMyLeagues(req.user!.uid),
        getPublicLeagues(),
      ]);
      return res.json({ myLeagues, publicLeagues });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load leagues.');
    }
  });

  router.post('/leagues', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as {
        name?: unknown;
        description?: unknown;
        isPublic?: unknown;
        maxMembers?: unknown;
      };
      const league = await createLeague(
        req.user!.uid,
        typeof body.name === 'string' ? body.name : '',
        typeof body.description === 'string' ? body.description : '',
        Boolean(body.isPublic ?? true),
        typeof body.maxMembers === 'number' ? body.maxMembers : 16
      );
      return res.status(201).json({ league });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to create league.');
    }
  });

  router.post('/leagues/join-code', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { code?: unknown };
      const code = typeof body.code === 'string' ? body.code : '';
      const league = await joinLeagueByCode(code, req.user!.uid);
      return res.json({ league });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to join league.');
    }
  });

  router.post('/leagues/:leagueId/join', async (req: AuthRequest, res) => {
    try {
      const league = await joinPublicLeague(req.params.leagueId, req.user!.uid);
      return res.json({ league });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to join league.');
    }
  });

  router.delete('/leagues/:leagueId/membership', async (req: AuthRequest, res) => {
    try {
      await leaveOrDisbandLeague(req.params.leagueId, req.user!.uid);
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update league membership.');
    }
  });

  router.get('/leagues/:leagueId/members', async (req: AuthRequest, res) => {
    try {
      const members = await getLeagueMembers(req.params.leagueId, req.user!.uid);
      return res.json({ members });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load league members.');
    }
  });

  router.post('/leagues/:leagueId/match-result', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as {
        result?: unknown;
        myScore?: unknown;
        oppScore?: unknown;
      };
      const result =
        body.result === 'WIN' || body.result === 'LOSS' || body.result === 'DRAW'
          ? body.result
          : 'DRAW';
      await recordLeagueMatchResult(
        req.params.leagueId,
        req.user!.uid,
        result,
        Number(body.myScore) || 0,
        Number(body.oppScore) || 0
      );
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to record league match.');
    }
  });

  router.get('/friendships', async (req: AuthRequest, res) => {
    try {
      const list = await listFriendshipsForUid(req.user!.uid);
      return res.json({ friendships: list });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load friends roster.');
    }
  });

  router.post('/friendships/request-by-username', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { username?: unknown };
      const username = typeof body.username === 'string' ? body.username : '';
      const result = await sendFriendRequestByUsername(req.user!.uid, username);
      options?.onFriendshipsChanged?.([req.user!.uid, result.targetUid]);
      return res.json({ outcome: result.outcome, targetUsername: result.targetUsername });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to send friend request.');
    }
  });

  router.post('/friendships/request', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { targetUid?: unknown };
      const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
      const result = await sendFriendRequestByTargetUid(req.user!.uid, targetUid);
      options?.onFriendshipsChanged?.([req.user!.uid, targetUid]);
      return res.json({ outcome: result.outcome });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to send friend request.');
    }
  });

  router.post('/friendships/:pairId/accept', async (req: AuthRequest, res) => {
    try {
      const affected = await acceptFriendRequest(req.params.pairId, req.user!.uid);
      options?.onFriendshipsChanged?.([affected.requesterUid, affected.recipientUid]);
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to accept friend request.');
    }
  });

  router.delete('/friendships/:pairId', async (req: AuthRequest, res) => {
    try {
      const affected = await declineOrRemoveFriendship(req.params.pairId, req.user!.uid);
      if (affected.memberUids.length > 0) {
        options?.onFriendshipsChanged?.(affected.memberUids);
      }
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to remove friendship.');
    }
  });

  router.get('/rankings/global', async (req: AuthRequest, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      const data = await getGlobalRankings(req.user!.uid, limit);
      return res.json(data);
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load global rankings.');
    }
  });

  router.post('/rankings/by-uids', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as { uids?: unknown };
      const uids = Array.isArray(body.uids)
        ? body.uids.filter((u): u is string => typeof u === 'string')
        : [];
      const entries = await getRankingEntriesByUids(uids);
      return res.json({ entries });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load friend rankings.');
    }
  });

  router.post('/rankings/sync', async (req: AuthRequest, res) => {
    try {
      const body = (req.body ?? {}) as {
        courtId?: unknown;
        matchScore?: unknown;
        matchBestStreak?: unknown;
        matchSwishes?: unknown;
        result?: unknown;
      };
      const result =
        body.result === 'WIN' || body.result === 'LOSS' || body.result === 'DRAW'
          ? body.result
          : 'DRAW';
      await syncPvpGlobalRanking(
        req.user!.uid,
        (typeof body.courtId === 'string' ? body.courtId : 'wooden_gym') as CourtThemeId,
        Number(body.matchScore) || 0,
        Number(body.matchBestStreak) || 0,
        Number(body.matchSwishes) || 0,
        result
      );
      return res.json({ ok: true });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to sync PVP ranking.');
    }
  });

  router.use((_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  return router;
}
