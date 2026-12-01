import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import { RefreshCw } from 'lucide-react';
import {
  appleProvider,
  auth,
  createUserProfileAtomic,
  firebaseOAuthClientId,
  googleProvider,
  isUsernameAvailable,
  suggestUsernameFromDisplayName,
  validateUsername,
} from '../firebase';
import { CareerStats, UserProfile } from '../game/types';

interface AuthPageProps {
  mode: 'AUTH' | 'USERNAME_SETUP' | 'PROFILE_ERROR';
  firebaseUser: User | null;
  career: CareerStats;
  profileSyncing?: boolean;
  profileLoadError?: string | null;
  onRetryProfileLoad?: () => void;
  onProfileReady: (profile: UserProfile) => void;
  onContinueAsGuest: () => void;
}

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisPopupError {
  type?: 'popup_failed_to_open' | 'popup_closed' | 'unknown';
  message?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleIdentityApi {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (resp: GisTokenResponse) => void;
        error_callback?: (err: GisPopupError) => void;
      }) => GisTokenClient;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityApi;
  }
}

type AuthProviderLabel = 'Google' | 'Apple';

function getAuthErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

function mapAuthError(err: unknown, providerLabel: AuthProviderLabel = 'Google'): string {
  const code = getAuthErrorCode(err);

  if (code === 'auth/operation-not-allowed') {
    return `${providerLabel} Sign-In is disabled in Firebase Console. Enable ${providerLabel} under Authentication → Sign-in method.`;
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain "${window.location.hostname}" is not authorized in Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account with that email already exists with a different sign-in method. Sign in with your original provider instead.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return `${providerLabel} sign-in popup was closed before finishing. Try again when ready.`;
  }
  if (code === 'auth/popup-blocked') {
    return `Popup was blocked by your browser. Allow popups for this site or use redirect sign-in below.`;
  }
  if (code === 'auth/web-storage-unsupported') {
    return 'Browser storage is blocked. Enable cookies/storage for sign-in or try another browser.';
  }
  if (code === 'auth/missing-or-invalid-nonce' || code === 'auth/invalid-credential') {
    return `${providerLabel} sign-in could not be verified. Please try again.`;
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while connecting to Firebase Auth. Check your connection or browser shields and retry.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Authentication failed. Please try again.';
}

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  firebaseUser,
  career,
  profileSyncing = false,
  profileLoadError = null,
  onRetryProfileLoad,
  onProfileReady,
  onContinueAsGuest,
}) => {
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<'google' | 'apple' | 'username' | null>(null);
  const [gisReady, setGisReady] = useState(false);
  const tokenClientRef = useRef<GisTokenClient | null>(null);

  const submitting = activeAction !== null;
  const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;

  const initGisClient = useCallback(() => {
    if (!firebaseOAuthClientId) return false;
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) return false;
    if (tokenClientRef.current) {
      setGisReady(true);
      return true;
    }

    tokenClientRef.current = oauth2.initTokenClient({
      client_id: firebaseOAuthClientId,
      scope: 'openid email profile',
      callback: async (resp: GisTokenResponse) => {
        if (resp.error || !resp.access_token) {
          setActiveAction(null);
          if (resp.error === 'access_denied') {
            setError('Google sign-in permission was cancelled. Please try again.');
          } else if (resp.error === 'origin_mismatch') {
            setError(
              `Google direct OAuth requires adding ${window.location.origin} to Authorized JavaScript origins, or use Continue with Google above.`
            );
          } else {
            setError(resp.error_description || resp.error || 'Google sign-in did not complete.');
          }
          return;
        }

        try {
          const cred = GoogleAuthProvider.credential(null, resp.access_token);
          await signInWithCredential(auth, cred);
        } catch (err) {
          setError(mapAuthError(err, 'Google'));
        } finally {
          setActiveAction(null);
        }
      },
      error_callback: (err: GisPopupError) => {
        setActiveAction(null);
        if (err.type === 'popup_closed') {
          setError('Google sign-in popup was closed before finishing. Try again when ready.');
        } else if (err.type === 'popup_failed_to_open') {
          setError('Popup was blocked by your browser. Allow popups for this site or use redirect sign-in.');
        } else {
          setError('Could not complete Google OAuth popup. Try Continue with Google or redirect sign-in.');
        }
      },
    });
    setGisReady(true);
    return true;
  }, []);

  useEffect(() => {
    if (mode !== 'AUTH') return;
    let cancelled = false;
    void getRedirectResult(auth).catch((err) => {
      if (!cancelled) {
        const msg = String(err instanceof Error ? err.message : '');
        const providerHint: AuthProviderLabel = msg.toLowerCase().includes('apple') ? 'Apple' : 'Google';
        setError(mapAuthError(err, providerHint));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== 'AUTH') return;
    if (initGisClient()) return;

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    const onLoad = () => {
      initGisClient();
    };
    if (existing) {
      existing.addEventListener('load', onLoad);
    }

    const poll = window.setInterval(() => {
      if (initGisClient()) {
        window.clearInterval(poll);
      }
    }, 300);

    return () => {
      window.clearInterval(poll);
      if (existing) existing.removeEventListener('load', onLoad);
    };
  }, [mode, initGisClient]);

  useEffect(() => {
    if (mode === 'USERNAME_SETUP' && firebaseUser) {
      setError(null);
      setUsername((prev) =>
        prev.trim() ? prev : suggestUsernameFromDisplayName(firebaseUser.displayName)
      );
    }
  }, [mode, firebaseUser]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setActiveAction('google');
    let handedOff = false;
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged in App.tsx will load profile or transition to USERNAME_SETUP
    } catch (err) {
      const code = getAuthErrorCode(err);
      if (
        isTopLevelWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/web-storage-unsupported')
      ) {
        try {
          handedOff = true;
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          handedOff = false;
          setError(mapAuthError(redirectErr, 'Google'));
          return;
        }
      }
      // If popup failed due to network/authDomain issue and GIS token client is ready, try GIS seamlessly
      if (
        (code === 'auth/network-request-failed' || code === 'auth/internal-error') &&
        (tokenClientRef.current || initGisClient()) &&
        tokenClientRef.current
      ) {
        try {
          handedOff = true;
          tokenClientRef.current.requestAccessToken({ prompt: 'select_account' });
          return;
        } catch {
          handedOff = false;
          // Fall through to mapped Firebase popup error
        }
      }
      setError(mapAuthError(err, 'Google'));
    } finally {
      if (!handedOff) {
        setActiveAction(null);
      }
    }
  };

  const handleAppleSignIn = async () => {
    setError(null);
    setActiveAction('apple');
    let handedOff = false;
    try {
      await signInWithPopup(auth, appleProvider);
      // onAuthStateChanged in App.tsx will load profile or transition to USERNAME_SETUP
    } catch (err) {
      const code = getAuthErrorCode(err);
      if (
        isTopLevelWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/web-storage-unsupported')
      ) {
        try {
          handedOff = true;
          await signInWithRedirect(auth, appleProvider);
          return;
        } catch (redirectErr) {
          handedOff = false;
          setError(mapAuthError(redirectErr, 'Apple'));
          return;
        }
      }
      setError(mapAuthError(err, 'Apple'));
    } finally {
      if (!handedOff) {
        setActiveAction(null);
      }
    }
  };

  const handleRedirectFallbackSignIn = async (providerKind: 'google' | 'apple') => {
    setError(null);
    setActiveAction(providerKind);
    try {
      await signInWithRedirect(auth, providerKind === 'apple' ? appleProvider : googleProvider);
    } catch (err) {
      setActiveAction(null);
      setError(mapAuthError(err, providerKind === 'apple' ? 'Apple' : 'Google'));
    }
  };

  const handleGisFallbackSignIn = () => {
    setError(null);
    if (!tokenClientRef.current && !initGisClient()) {
      setError('Google direct OAuth script is unavailable. Use Continue with Google above.');
      return;
    }
    if (!tokenClientRef.current) return;
    setActiveAction('google');
    try {
      tokenClientRef.current.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setActiveAction(null);
      setError(mapAuthError(err, 'Google'));
    }
  };

  const handleUsernameSetupSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!firebaseUser) return;
    setError(null);

    const validationErr = validateUsername(username);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const cleanUsername = username.trim();
    setActiveAction('username');
    try {
      const available = await isUsernameAvailable(cleanUsername);
      if (!available) {
        setError('That username is already claimed. Choose another.');
        setActiveAction(null);
        return;
      }
      const profile = await createUserProfileAtomic(firebaseUser.uid, cleanUsername, career);
      onProfileReady(profile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Quota exceeded')) {
        setError('Daily Firebase database quota exceeded. Quota resets tomorrow.');
      } else if (msg.includes('Missing or insufficient permissions')) {
        setError('Could not claim username — it may already be taken.');
      } else {
        setError('Failed to save your shooter profile. Please try again.');
      }
    } finally {
      setActiveAction(null);
    }
  };

  const handleSwitchAccount = async () => {
    setError(null);
    await signOut(auth);
  };

  const headerSubtitle = profileSyncing
    ? 'Restoring your shooter profile and career stats from the cloud...'
    : mode === 'PROFILE_ERROR'
      ? 'Signed in, but we hit a snag loading your saved shooter profile.'
      : mode === 'USERNAME_SETUP'
        ? 'Claim your unique handle for Online 1v1 PVP, Friends, Leagues, and cloud career stats.'
        : 'Sign in with Google or Apple to save your career stats, join PVP Leagues, and challenge friends online.';

  return (
    <div className="fixed inset-0 z-[45] flex items-center justify-center bg-[#05070B]/96 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:p-6 overflow-y-auto">
      <div className="w-full max-w-md max-h-[94dvh] overflow-y-auto bg-[#0A0D14] border border-white/35 rounded-[4px] p-5 sm:p-7 my-auto shadow-2xl">
        {/* Brand Header */}
        <div className="border-b border-white/25 pb-4 mb-5">
          <div className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-[-0.04em] leading-none text-[#00ffaa]">
            Downtown 3
          </div>
          <p className="text-xs sm:text-sm text-[#F8FAFC] mt-2 leading-relaxed">
            {headerSubtitle}
          </p>
        </div>

        {profileSyncing && firebaseUser ? (
          <div className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {firebaseUser.email || firebaseUser.displayName || 'Player'}
              </span>
            </div>
            <div className="flex items-center justify-center gap-2.5 py-6 font-mono text-xs font-bold uppercase tracking-wider text-[#00ffaa]">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Syncing Shooter Profile...</span>
            </div>
          </div>
        ) : mode === 'PROFILE_ERROR' && firebaseUser ? (
          <div className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {firebaseUser.email || firebaseUser.displayName || 'Player'}
              </span>
            </div>

            <div className="text-xs font-semibold text-[#FEE2E2] bg-[#240A0E] border border-[#FCA5A5]/80 rounded-[2px] px-3.5 py-3 leading-relaxed">
              {profileLoadError || 'Could not load your saved profile from Firestore.'}
            </div>

            <button
              type="button"
              onClick={onRetryProfileLoad}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 py-3 px-4 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-sans text-sm sm:text-base font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry Loading Profile</span>
            </button>

            <button
              type="button"
              onClick={handleSwitchAccount}
              className="w-full py-2 text-xs font-semibold text-[#FFFFFF] hover:text-[#00ffaa] transition-colors cursor-pointer"
            >
              Sign out &amp; use a different account
            </button>

            <div className="pt-2 border-t border-white/25 text-center">
              <button
                type="button"
                onClick={onContinueAsGuest}
                className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#FFFFFF] hover:text-[#00ffaa] transition-colors cursor-pointer py-2 px-3"
              >
                Continue as Guest (Solo Practice)
              </button>
            </div>
          </div>
        ) : mode === 'USERNAME_SETUP' && firebaseUser ? (
          <form onSubmit={handleUsernameSetupSubmit} className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {firebaseUser.email || firebaseUser.displayName || 'Player'}
              </span>
            </div>

            <div>
              <label
                htmlFor="setup-username"
                className="block font-mono text-[10px] uppercase tracking-[0.14em] font-bold text-[#FFFFFF] mb-1.5"
              >
                Online PVP Username
              </label>
              <input
                id="setup-username"
                type="text"
                maxLength={16}
                autoFocus
                value={username}
                onChange={(ev) => setUsername(ev.target.value)}
                placeholder="e.g. CurryRange30"
                className="w-full px-3.5 py-2.5 rounded-[2px] bg-[#05070B] border border-white/40 text-base sm:text-sm text-[#FFFFFF] placeholder:text-[#E2E8F0] focus:outline-none focus:border-[#00ffaa]"
              />
              <div className="text-[11px] font-medium text-[#F8FAFC] mt-1.5">
                3–16 characters · letters, numbers, and underscores only
              </div>
            </div>

            {error && (
              <div className="text-xs font-semibold text-[#FEE2E2] bg-[#240A0E] border border-[#FCA5A5]/80 rounded-[2px] px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] py-3.5 px-4 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#05070B] font-sans text-sm sm:text-base font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
            >
              {activeAction === 'username' ? 'Claiming Username...' : 'Enter Arena'}
            </button>

            <button
              type="button"
              onClick={handleSwitchAccount}
              className="w-full py-2 text-xs font-semibold text-[#FFFFFF] hover:text-[#00ffaa] transition-colors cursor-pointer"
            >
              Sign out &amp; use a different account
            </button>
          </form>
        ) : (
          <div className="space-y-3.5">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] p-3.5 space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#00ffaa] font-bold">
                Cloud Profile Perks
              </div>
              <ul className="text-xs text-[#F8FAFC] space-y-1 leading-relaxed">
                <li>• Sync Career Highs, Streaks &amp; Fast-Break Splits across devices</li>
                <li>• Add PVP Opponents as Friends &amp; send live Rematch invites</li>
                <li>• Create &amp; compete in Online PVP Leagues</li>
              </ul>
            </div>

            {error && (
              <div className="text-xs font-semibold text-[#FEE2E2] bg-[#240A0E] border border-[#FCA5A5]/80 rounded-[2px] px-3 py-2.5 leading-relaxed">
                {error}
              </div>
            )}

            {/* Primary Google Sign-In */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGoogleSignIn()}
              className="w-full flex items-center justify-center gap-3 min-h-[48px] py-3 px-4 rounded-[2px] bg-[#FFFFFF] hover:bg-[#E2E8F0] disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#05070B] text-sm font-extrabold uppercase tracking-wide transition-colors cursor-pointer shadow-lg"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{activeAction === 'google' ? 'Connecting Google...' : 'Continue with Google'}</span>
            </button>

            {/* Apple ID Sign-In */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleAppleSignIn()}
              className="w-full flex items-center justify-center gap-3 min-h-[48px] py-3 px-4 rounded-[2px] bg-[#05070B] hover:bg-[#131926] border border-white/45 hover:border-white/75 disabled:bg-[#1A202C] disabled:text-[#F1F5F9] text-[#FFFFFF] text-sm font-extrabold uppercase tracking-wide transition-colors cursor-pointer shadow-lg"
            >
              <svg className="w-5 h-5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01ZM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25Z" />
              </svg>
              <span>{activeAction === 'apple' ? 'Connecting Apple...' : 'Continue with Apple'}</span>
            </button>

            {(isTopLevelWindow || gisReady) && (
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-0.5 text-center">
                {isTopLevelWindow && (
                  <>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleRedirectFallbackSignIn('google')}
                      className="font-mono text-[10px] uppercase tracking-wider text-[#CBD5E1] hover:text-[#00ffaa] underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      Google redirect
                    </button>
                    <span className="text-white/30 text-[10px]" aria-hidden="true">·</span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleRedirectFallbackSignIn('apple')}
                      className="font-mono text-[10px] uppercase tracking-wider text-[#CBD5E1] hover:text-[#00ffaa] underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      Apple redirect
                    </button>
                  </>
                )}
                {gisReady && (
                  <>
                    {isTopLevelWindow && (
                      <span className="text-white/30 text-[10px]" aria-hidden="true">·</span>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleGisFallbackSignIn}
                      className="font-mono text-[10px] uppercase tracking-wider text-[#CBD5E1] hover:text-[#00ffaa] underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      Direct Google OAuth
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-white/25 text-center">
              <button
                type="button"
                disabled={submitting}
                onClick={onContinueAsGuest}
                className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#FFFFFF] hover:text-[#00ffaa] transition-colors cursor-pointer py-2 px-3"
              >
                Continue as Guest (Solo Practice)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
