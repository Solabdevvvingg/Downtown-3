import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  AuthUser,
  createUserProfile,
  formatCloudError,
  isDirectGoogleSignInReady,
  isUsernameAvailable,
  probeFirebaseAuthDomainReachable,
  signInWithGoogle,
  signInWithGoogleDirect,
  signOutCurrentUser,
  suggestUsernameFromDisplayName,
  validateUsername,
} from '../lib/cloud';
import { CareerStats, UserProfile } from '../game/types';

interface AuthPageProps {
  mode: 'AUTH' | 'USERNAME_SETUP' | 'PROFILE_ERROR';
  authUser: AuthUser | null;
  career: CareerStats;
  profileSyncing?: boolean;
  profileLoadError?: string | null;
  onRetryProfileLoad?: () => void;
  onProfileReady: (profile: UserProfile) => void;
  onContinueAsGuest: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  authUser,
  career,
  profileSyncing = false,
  profileLoadError = null,
  onRetryProfileLoad,
  onProfileReady,
  onContinueAsGuest,
}) => {
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<'google' | 'username' | null>(null);
  const [authDomainReachable, setAuthDomainReachable] = useState<boolean | null>(null);
  const [showSlowPopupHelp, setShowSlowPopupHelp] = useState(false);
  const attemptIdRef = useRef(0);

  const submitting = activeAction !== null;

  useEffect(() => {
    if (mode !== 'AUTH') return;
    let cancelled = false;
    void probeFirebaseAuthDomainReachable(2800).then((ok) => {
      if (!cancelled) {
        setAuthDomainReachable(ok);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (activeAction !== 'google') {
      setShowSlowPopupHelp(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowSlowPopupHelp(true);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [activeAction]);

  useEffect(() => {
    if (mode === 'USERNAME_SETUP' && authUser) {
      setError(null);
      setUsername((prev) =>
        prev.trim()
          ? prev
          : suggestUsernameFromDisplayName(authUser.displayName || authUser.email)
      );
    }
  }, [mode, authUser]);

  const runGoogleSignIn = async (forceDirect: boolean) => {
    const attemptId = ++attemptIdRef.current;
    setError(null);
    setActiveAction('google');
    try {
      const useDirect =
        forceDirect || (authDomainReachable === false && isDirectGoogleSignInReady());
      if (useDirect) {
        await signInWithGoogleDirect();
      } else {
        await signInWithGoogle();
      }
    } catch (err) {
      if (attemptIdRef.current === attemptId) {
        setError(formatCloudError(err));
      }
    } finally {
      if (attemptIdRef.current === attemptId) {
        setActiveAction(null);
      }
    }
  };

  const handleCancelGoogleSignIn = () => {
    attemptIdRef.current += 1;
    setActiveAction(null);
    setShowSlowPopupHelp(false);
  };

  const handleUsernameSetupSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!authUser) return;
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
      const profile = await createUserProfile(authUser.uid, cleanUsername, career);
      onProfileReady(profile);
    } catch (err) {
      setError(formatCloudError(err));
    } finally {
      setActiveAction(null);
    }
  };

  const handleSwitchAccount = async () => {
    setError(null);
    try {
      await signOutCurrentUser();
    } catch (err) {
      setError(formatCloudError(err));
    }
  };

  const headerSubtitle = profileSyncing
    ? 'Restoring your shooter profile and career stats...'
    : mode === 'PROFILE_ERROR'
      ? 'Signed in, but we hit a snag loading your saved shooter profile.'
      : mode === 'USERNAME_SETUP'
        ? 'Claim your unique handle for Online 1v1 PVP, Friends, Leagues, and career stats.'
        : 'Sign in with Google to save career stats, join PVP Leagues, and challenge friends online.';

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

        {profileSyncing && authUser ? (
          <div className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {authUser.email || authUser.displayName || 'Player'}
              </span>
            </div>
            <div className="flex items-center justify-center gap-2.5 py-6 font-mono text-xs font-bold uppercase tracking-wider text-[#00ffaa]">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Syncing Shooter Profile...</span>
            </div>
          </div>
        ) : mode === 'PROFILE_ERROR' && authUser ? (
          <div className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {authUser.email || authUser.displayName || 'Player'}
              </span>
            </div>

            <div className="text-xs font-semibold text-[#FEE2E2] bg-[#240A0E] border border-[#FCA5A5]/80 rounded-[2px] px-3.5 py-3 leading-relaxed">
              {profileLoadError || 'Could not load your saved shooter profile.'}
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
              onClick={() => void handleSwitchAccount()}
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
        ) : mode === 'USERNAME_SETUP' && authUser ? (
          <form onSubmit={handleUsernameSetupSubmit} className="space-y-4">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] px-3.5 py-2.5 text-xs text-[#F8FAFC]">
              Signed in as{' '}
              <span className="font-bold text-[#FFFFFF]">
                {authUser.email || authUser.displayName || 'Player'}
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
              onClick={() => void handleSwitchAccount()}
              className="w-full py-2 text-xs font-semibold text-[#FFFFFF] hover:text-[#00ffaa] transition-colors cursor-pointer"
            >
              Sign out &amp; use a different account
            </button>
          </form>
        ) : (
          <div className="space-y-3.5">
            <div className="bg-[#05070B] border border-white/30 rounded-[2px] p-3.5 space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#00ffaa] font-bold">
                Shooter Profile Perks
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

            {/* Google Sign-In */}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void runGoogleSignIn(false)}
              className="w-full flex items-center justify-center gap-3 min-h-[48px] py-3 px-4 rounded-[2px] bg-[#FFFFFF] hover:bg-[#E2E8F0] disabled:bg-[#1A202C] disabled:text-[#94A3B8] text-[#05070B] text-sm font-extrabold uppercase tracking-wide transition-colors cursor-pointer shadow-lg"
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
              <span>
                {activeAction === 'google' ? 'Signing In with Google...' : 'Continue with Google'}
              </span>
            </button>

            {showSlowPopupHelp && activeAction === 'google' && (
              <div className="bg-[#05070B] border border-white/25 rounded-[2px] px-3 py-2.5 space-y-2 text-center">
                <p className="text-[11px] text-[#E2E8F0]">
                  Popup taking too long or blocked on your network?
                </p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void runGoogleSignIn(true)}
                    className="font-mono text-[10px] uppercase tracking-wider font-bold text-[#00ffaa] hover:underline cursor-pointer"
                  >
                    Try Direct Google Sign-In
                  </button>
                  <span className="text-white/30 text-[10px]" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelGoogleSignIn}
                    className="font-mono text-[10px] uppercase tracking-wider font-bold text-[#CBD5E1] hover:text-[#FFFFFF] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {activeAction !== 'google' && (
              <div className="text-center">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runGoogleSignIn(true)}
                  className="font-mono text-[10px] uppercase tracking-wider text-[#CBD5E1] hover:text-[#00ffaa] underline underline-offset-2 transition-colors cursor-pointer"
                >
                  Popup timed out? Use Direct Google Sign-In
                </button>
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
