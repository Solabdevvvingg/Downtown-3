import { FirebaseError } from 'firebase/app';
import {
  deleteUser,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  firebaseAuthDomain,
  googleAuthProvider,
  googleOAuthClientId,
} from './firebase';
import { pvpClient } from '../game/pvpClient';
import { normalizeSplitsArray } from '../game/storage';
import type {
  CareerStats,
  CourtThemeId,
  FriendshipRecord,
  GlobalRankingEntry,
  PvpLeague,
  PvpLeagueMember,
  RivalryRecord,
  UserProfile,
} from '../game/types';

export type AuthUser = User;

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisError {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: GisError) => void;
      }) => GisTokenClient;
    };
  };
}

function getGisGlobal(): GoogleIdentityGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { google?: GoogleIdentityGlobal }).google;
}

export function getCachedCurrentUser(): AuthUser | null {
  return auth.currentUser;
}

export function formatCloudError(error: unknown): string {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/popup-closed-by-user':
        return 'Google sign-in popup was closed before finishing.';
      case 'auth/popup-blocked':
        return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
      case 'auth/cancelled-popup-request':
        return 'Sign-in request was superseded. Please try again.';
      case 'auth/network-request-failed':
        return 'Network error while signing in. Check your connection and try again.';
      case 'auth/user-disabled':
        return 'This Google account is disabled.';
      default:
        return error.message || 'Authentication failed. Please try again.';
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || 'Unexpected error. Please try again.');
}

export function subscribeAuthState(
  callback: (user: AuthUser | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    callback(user);
  });
}

export async function probeFirebaseAuthDomainReachable(timeoutMs = 2800): Promise<boolean> {
  if (typeof window === 'undefined' || !firebaseAuthDomain) return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(`https://${firebaseAuthDomain}/__/auth/handler`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isDirectGoogleSignInReady(): boolean {
  return Boolean(googleOAuthClientId && getGisGlobal()?.accounts?.oauth2);
}

export async function signInWithGoogle(): Promise<AuthUser> {
  const credential = await signInWithPopup(auth, googleAuthProvider);
  return credential.user;
}

export function signInWithGoogleDirect(): Promise<AuthUser> {
  const oauth2 = getGisGlobal()?.accounts?.oauth2;
  if (!googleOAuthClientId || !oauth2) {
    return Promise.reject(
      new Error('Direct Google Sign-In is still loading. Wait a second and try again.')
    );
  }

  return new Promise<AuthUser>((resolve, reject) => {
    let settled = false;
    const tokenClient = oauth2.initTokenClient({
      client_id: googleOAuthClientId,
      scope: 'openid email profile',
      callback: (response) => {
        if (settled) return;
        settled = true;
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                'Google sign-in did not return an access token.'
            )
          );
          return;
        }
        const credential = GoogleAuthProvider.credential(null, response.access_token);
        void signInWithCredential(auth, credential).then(
          (userCred) => resolve(userCred.user),
          (err) => reject(err)
        );
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        if (err.type === 'popup_closed') {
          reject(new Error('Google sign-in popup was closed before finishing.'));
        } else if (err.type === 'popup_failed_to_open') {
          reject(
            new Error(
              'Sign-in popup was blocked by your browser. Allow popups for this site and try again.'
            )
          );
        } else {
          reject(new Error(err.message || 'Direct Google sign-in failed. Please try again.'));
        }
      },
    });

    tokenClient.requestAccessToken({ prompt: 'select_account' });
  });
}

export async function signOutCurrentUser(): Promise<void> {
  await signOut(auth);
}

export async function deleteUserAccountAndData(): Promise<{ authDeleted: boolean }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { authDeleted: true };
  }

  await apiFetch<{ ok: boolean }>('/api/profile', {
    method: 'DELETE',
  });

  try {
    await deleteUser(currentUser);
    return { authDeleted: true };
  } catch (err) {
    if (err instanceof FirebaseError && err.code === 'auth/requires-recent-login') {
      await signOut(auth);
      return { authDeleted: false };
    }
    await signOut(auth);
    return { authDeleted: false };
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in with Google.');
  }

  const idToken = await user.getIdToken();
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const serverMessage =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed (${response.status}).`;
    throw new Error(serverMessage);
  }

  return payload as T;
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

export function suggestUsernameFromDisplayName(displayName: string | null | undefined): string {
  if (!displayName) return '';
  const cleaned = displayName.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 14);
  if (cleaned.length >= 3) return cleaned;
  return '';
}

export function mergeCareerStats(local: CareerStats, remote: CareerStats): CareerStats {
  const localFb = local.bestFastBreakMs > 0 ? local.bestFastBreakMs : 0;
  const remoteFb = remote.bestFastBreakMs > 0 ? remote.bestFastBreakMs : 0;
  let bestFastBreakMs = 0;
  let bestFastBreakSplitsMs = [0, 0, 0, 0, 0];
  if (localFb > 0 && remoteFb > 0) {
    if (localFb <= remoteFb) {
      bestFastBreakMs = localFb;
      bestFastBreakSplitsMs = normalizeSplitsArray(local.bestFastBreakSplitsMs);
    } else {
      bestFastBreakMs = remoteFb;
      bestFastBreakSplitsMs = normalizeSplitsArray(remote.bestFastBreakSplitsMs);
    }
  } else if (localFb > 0) {
    bestFastBreakMs = localFb;
    bestFastBreakSplitsMs = normalizeSplitsArray(local.bestFastBreakSplitsMs);
  } else if (remoteFb > 0) {
    bestFastBreakMs = remoteFb;
    bestFastBreakSplitsMs = normalizeSplitsArray(remote.bestFastBreakSplitsMs);
  }

  return {
    bestScore: Math.max(local.bestScore, remote.bestScore),
    totalShotsMade: Math.max(local.totalShotsMade, remote.totalShotsMade),
    totalShotsAttempted: Math.max(local.totalShotsAttempted, remote.totalShotsAttempted),
    totalCareerScore: Math.max(local.totalCareerScore, remote.totalCareerScore),
    allTimeBestStreak: Math.max(local.allTimeBestStreak, remote.allTimeBestStreak),
    contestsPlayed: Math.max(local.contestsPlayed, remote.contestsPlayed),
    totalSwishes: Math.max(local.totalSwishes, remote.totalSwishes),
    totalSwishTrackedAttempts: Math.max(
      local.totalSwishTrackedAttempts,
      remote.totalSwishTrackedAttempts
    ),
    totalBestStreakSum: Math.max(local.totalBestStreakSum, remote.totalBestStreakSum),
    streakTrackedContests: Math.max(
      local.streakTrackedContests,
      remote.streakTrackedContests
    ),
    pvpWins: Math.max(local.pvpWins, remote.pvpWins),
    pvpLosses: Math.max(local.pvpLosses, remote.pvpLosses),
    pvpDraws: Math.max(local.pvpDraws, remote.pvpDraws),
    bestFastBreakMs,
    bestFastBreakSplitsMs,
    fastBreakContests: Math.max(local.fastBreakContests, remote.fastBreakContests),
    recentScores: local.recentScores?.length ? local.recentScores : (remote.recentScores ?? []),
  };
}

export function mergeRivalries(
  local: Record<string, RivalryRecord>,
  remote: Record<string, RivalryRecord>
): Record<string, RivalryRecord> {
  const merged: Record<string, RivalryRecord> = {};
  const allKeys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const key of allKeys) {
    const l = local[key];
    const r = remote[key];
    if (l && !r) {
      merged[key] = { ...l };
    } else if (r && !l) {
      merged[key] = { ...r };
    } else if (l && r) {
      const lTotal = l.wins + l.losses + l.draws;
      const rTotal = r.wins + r.losses + r.draws;
      if (rTotal > lTotal || (rTotal === lTotal && r.lastPlayedAt >= l.lastPlayedAt)) {
        merged[key] = { ...r };
      } else {
        merged[key] = { ...l };
      }
    }
  }
  return merged;
}

export async function fetchUserProfile(_uid?: string): Promise<UserProfile | null> {
  const data = await apiFetch<{ profile: UserProfile | null }>('/api/profile');
  return data.profile;
}

export async function isUsernameAvailable(username: string): Promise<boolean> {
  const clean = username.trim();
  const data = await apiFetch<{ available: boolean }>(
    `/api/usernames/available?username=${encodeURIComponent(clean)}`
  );
  return Boolean(data.available);
}

export async function createUserProfile(
  _uid: string,
  username: string,
  initialCareer: CareerStats
): Promise<UserProfile> {
  const data = await apiFetch<{ profile: UserProfile }>('/api/profile', {
    method: 'POST',
    body: JSON.stringify({
      username: username.trim(),
      career: initialCareer,
    }),
  });
  return data.profile;
}

export async function updateUserUsername(
  _uid: string,
  _oldUsername: string,
  newUsername: string
): Promise<UserProfile> {
  const validationErr = validateUsername(newUsername);
  if (validationErr) {
    throw new Error(validationErr);
  }
  const data = await apiFetch<{ profile: UserProfile }>('/api/profile/username', {
    method: 'PATCH',
    body: JSON.stringify({ username: newUsername.trim() }),
  });
  return data.profile;
}

export async function syncCareerStatsToCloud(
  _uid: string,
  career: CareerStats
): Promise<void> {
  if (!auth.currentUser) return;
  await apiFetch<{ ok: boolean }>('/api/profile/career', {
    method: 'PUT',
    body: JSON.stringify({ career }),
  });
}

export async function fetchUserRivalries(
  _uid?: string
): Promise<Record<string, RivalryRecord>> {
  if (!auth.currentUser) return {};
  const data = await apiFetch<{ rivalries: Record<string, RivalryRecord> }>('/api/rivalries');
  return data.rivalries ?? {};
}

export async function syncRivalryToCloud(
  _uid: string,
  rivalry: RivalryRecord
): Promise<void> {
  if (!auth.currentUser) return;
  await apiFetch<{ ok: boolean }>('/api/rivalries', {
    method: 'PUT',
    body: JSON.stringify({ rivalry }),
  });
}

export async function createLeague(
  _uid: string,
  _username: string,
  rawName: string,
  rawDescription: string,
  isPublic: boolean,
  maxMembers = 16
): Promise<PvpLeague> {
  const data = await apiFetch<{ league: PvpLeague }>('/api/leagues', {
    method: 'POST',
    body: JSON.stringify({
      name: rawName,
      description: rawDescription,
      isPublic,
      maxMembers,
    }),
  });
  return data.league;
}

export async function joinLeagueByCode(
  rawCode: string,
  _uid?: string,
  _username?: string
): Promise<PvpLeague> {
  const data = await apiFetch<{ league: PvpLeague }>('/api/leagues/join-code', {
    method: 'POST',
    body: JSON.stringify({ code: rawCode }),
  });
  return data.league;
}

export async function joinPublicLeague(
  league: PvpLeague,
  _uid?: string,
  _username?: string
): Promise<PvpLeague> {
  const data = await apiFetch<{ league: PvpLeague }>(
    `/api/leagues/${encodeURIComponent(league.id)}/join`,
    {
      method: 'POST',
    }
  );
  return data.league;
}

export async function leaveOrDisbandLeague(
  league: PvpLeague,
  _uid?: string
): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    `/api/leagues/${encodeURIComponent(league.id)}/membership`,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchMyLeagues(_uid?: string): Promise<PvpLeague[]> {
  if (!auth.currentUser) return [];
  const data = await apiFetch<{ myLeagues: PvpLeague[]; publicLeagues: PvpLeague[] }>(
    '/api/leagues'
  );
  return data.myLeagues ?? [];
}

export async function fetchPublicLeagues(): Promise<PvpLeague[]> {
  if (!auth.currentUser) return [];
  const data = await apiFetch<{ myLeagues: PvpLeague[]; publicLeagues: PvpLeague[] }>(
    '/api/leagues'
  );
  return data.publicLeagues ?? [];
}

export async function fetchLeagueMembers(
  leagueId: string,
  _memberUids?: string[]
): Promise<PvpLeagueMember[]> {
  if (!auth.currentUser) return [];
  const data = await apiFetch<{ members: PvpLeagueMember[] }>(
    `/api/leagues/${encodeURIComponent(leagueId)}/members`
  );
  return data.members ?? [];
}

export async function recordLeagueMatchResult(
  leagueId: string,
  _uid: string,
  _username: string,
  result: 'WIN' | 'LOSS' | 'DRAW',
  myScore: number,
  oppScore: number
): Promise<void> {
  if (!auth.currentUser) return;
  await apiFetch<{ ok: boolean }>(
    `/api/leagues/${encodeURIComponent(leagueId)}/match-result`,
    {
      method: 'POST',
      body: JSON.stringify({ result, myScore, oppScore }),
    }
  );
}

export async function sendFriendRequest(
  _myUid: string,
  _myUsername: string,
  targetUid: string,
  _targetName?: string
): Promise<'SENT' | 'ACCEPTED' | 'ALREADY_FRIENDS' | 'ALREADY_PENDING'> {
  const data = await apiFetch<{
    outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_FRIENDS' | 'ALREADY_PENDING';
  }>('/api/friendships/request', {
    method: 'POST',
    body: JSON.stringify({ targetUid }),
  });
  return data.outcome;
}

export async function sendFriendRequestByUsername(
  _myUid: string,
  _myUsername: string,
  rawUsername: string
): Promise<{
  outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_FRIENDS' | 'ALREADY_PENDING';
  targetUsername: string;
}> {
  const data = await apiFetch<{
    outcome: 'SENT' | 'ACCEPTED' | 'ALREADY_FRIENDS' | 'ALREADY_PENDING';
    targetUsername: string;
  }>('/api/friendships/request-by-username', {
    method: 'POST',
    body: JSON.stringify({ username: rawUsername }),
  });
  return data;
}

export async function acceptFriendRequest(
  pairId: string,
  _myUsername?: string
): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    `/api/friendships/${encodeURIComponent(pairId)}/accept`,
    {
      method: 'POST',
    }
  );
}

export async function declineOrRemoveFriendship(pairId: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/api/friendships/${encodeURIComponent(pairId)}`, {
    method: 'DELETE',
  });
}

export function subscribeToFriendships(
  _uid: string,
  onUpdate: (friendships: FriendshipRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser) {
    onUpdate([]);
    return () => {};
  }

  let disposed = false;

  const refreshList = async () => {
    if (disposed || !auth.currentUser) return;
    try {
      const data = await apiFetch<{ friendships: FriendshipRecord[] }>('/api/friendships');
      if (!disposed) {
        onUpdate(data.friendships ?? []);
      }
    } catch (err) {
      if (!disposed && onError) {
        onError(new Error(formatCloudError(err)));
      }
    }
  };

  void refreshList();

  const removeWsListener = pvpClient.addFriendsChangedListener(() => {
    void refreshList();
  });

  const handleFocus = () => {
    void refreshList();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleFocus);
  }
  const pollTimer = window.setInterval(() => {
    void refreshList();
  }, 30_000);

  return () => {
    disposed = true;
    removeWsListener();
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleFocus);
    }
    window.clearInterval(pollTimer);
  };
}

export async function syncPvpGlobalRanking(
  _uid: string,
  _username: string,
  courtId: CourtThemeId,
  matchScore: number,
  matchBestStreak: number,
  matchSwishes: number,
  result: 'WIN' | 'LOSS' | 'DRAW'
): Promise<void> {
  if (!auth.currentUser) return;
  await apiFetch<{ ok: boolean }>('/api/rankings/sync', {
    method: 'POST',
    body: JSON.stringify({
      courtId,
      matchScore,
      matchBestStreak,
      matchSwishes,
      result,
    }),
  });
}

export async function fetchGlobalRankings(
  _currentUid?: string | null,
  topLimit = 100
): Promise<{
  entries: GlobalRankingEntry[];
  myEntry: GlobalRankingEntry | null;
  myRank: number | null;
}> {
  if (!auth.currentUser) {
    return { entries: [], myEntry: null, myRank: null };
  }
  return apiFetch<{
    entries: GlobalRankingEntry[];
    myEntry: GlobalRankingEntry | null;
    myRank: number | null;
  }>(`/api/rankings/global?limit=${encodeURIComponent(String(topLimit))}`);
}

export async function fetchRankingEntriesByUids(
  uids: string[]
): Promise<Record<string, GlobalRankingEntry>> {
  if (!auth.currentUser || uids.length === 0) return {};
  const data = await apiFetch<{ entries: Record<string, GlobalRankingEntry> }>(
    '/api/rankings/by-uids',
    {
      method: 'POST',
      body: JSON.stringify({ uids }),
    }
  );
  return data.entries ?? {};
}
