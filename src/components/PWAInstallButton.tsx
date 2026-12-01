import React, { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  compact = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [installing, setInstalling] = useState(false);

  const handleInstallClick = async () => {
    if (installing) return;
    if (isInstallable) {
      setInstalling(true);
      try {
        await install();
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuideModal(true);
  };

  if (variant === 'header') {
    if (isInstalled || (!isInstallable && !isIOS)) {
      return null;
    }

    return (
      <>
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={installing}
          aria-label="Download Downtown 3 app"
          title="Download Downtown 3 app"
          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1 rounded-full bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-mono text-[10px] font-extrabold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{compact ? 'App' : isIOS ? 'Get App' : 'Install'}</span>
        </button>

        {showGuideModal && (
          <InstallGuideModal isIOS={isIOS} onClose={() => setShowGuideModal(false)} />
        )}
      </>
    );
  }

  // Settings card variant
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="flex items-center justify-center w-9 h-9 rounded-[2px] bg-[#05070B] border border-white/30 text-[#00ffaa] shrink-0 mt-0.5">
            <Smartphone className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#00ffaa] block">
              Web App &amp; Offline Support
            </span>
            <h2 className="font-display text-lg font-extrabold uppercase tracking-tight text-[#FFFFFF] mt-0.5">
              Download Downtown 3
            </h2>
            <p className="text-xs text-[#F8FAFC] mt-1 leading-relaxed">
              {isInstalled
                ? 'Downtown 3 is installed on this device and launches in standalone app mode.'
                : 'Install Downtown 3 directly from the web onto your phone or desktop for fullscreen launch and offline Solo play.'}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {isInstalled ? (
            <span className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[2px] bg-[#04241B] border border-[#00ffaa]/65 font-mono text-xs font-bold uppercase tracking-wider text-[#A7F3D0] whitespace-nowrap">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>App Installed</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleInstallClick}
              disabled={installing}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-mono text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {installing
                  ? 'Installing...'
                  : isInstallable
                    ? 'Install App'
                    : isIOS
                      ? 'Install on iPhone / iPad'
                      : 'How to Install App'}
              </span>
            </button>
          )}
        </div>
      </div>

      {showGuideModal && (
        <InstallGuideModal isIOS={isIOS} onClose={() => setShowGuideModal(false)} />
      )}
    </>
  );
};

const InstallGuideModal: React.FC<{ isIOS: boolean; onClose: () => void }> = ({
  isIOS,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#05070B]/92 p-4"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwa-install-guide-title"
        className="w-full max-w-sm bg-[#0A0D14] border border-white/35 rounded-[4px] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#00ffaa] block">
              Web App Install
            </span>
            <h3
              id="pwa-install-guide-title"
              className="font-display text-xl font-extrabold uppercase tracking-tight text-[#FFFFFF] mt-0.5"
            >
              {isIOS ? 'Install on iPhone / iPad' : 'Install Downtown 3'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="flex items-center justify-center w-9 h-9 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/35 text-[#FFFFFF] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIOS ? (
          <ol className="space-y-2.5 text-xs text-[#F8FAFC] leading-relaxed">
            <li className="flex items-start gap-2.5 bg-[#05070B] border border-white/25 rounded-[2px] p-2.5">
              <span className="font-mono font-bold text-[#00ffaa]">1.</span>
              <span>
                Tap the <strong className="text-[#FFFFFF] inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 text-[#00ffaa]" /> Share</strong> button in Safari&apos;s toolbar.
              </span>
            </li>
            <li className="flex items-start gap-2.5 bg-[#05070B] border border-white/25 rounded-[2px] p-2.5">
              <span className="font-mono font-bold text-[#00ffaa]">2.</span>
              <span>
                Scroll down and tap <strong className="text-[#FFFFFF]">Add to Home Screen</strong>, then confirm <strong className="text-[#FFFFFF]">Add</strong>.
              </span>
            </li>
          </ol>
        ) : (
          <div className="space-y-2.5 text-xs text-[#F8FAFC] leading-relaxed">
            <div className="bg-[#05070B] border border-white/25 rounded-[2px] p-2.5">
              <div className="font-mono text-[10px] font-bold uppercase text-[#00ffaa] mb-1">
                Chrome / Edge (Desktop &amp; Android)
              </div>
              Open the browser address bar install icon or browser menu (&#8942;) and choose{' '}
              <strong className="text-[#FFFFFF]">Install Downtown 3</strong> /{' '}
              <strong className="text-[#FFFFFF]">Add to Home screen</strong>.
            </div>
            <div className="bg-[#05070B] border border-white/25 rounded-[2px] p-2.5">
              <div className="font-mono text-[10px] font-bold uppercase text-[#00ffaa] mb-1">
                Samsung Internet
              </div>
              Tap the <strong className="text-[#FFFFFF]">Menu</strong> button, choose{' '}
              <strong className="text-[#FFFFFF]">Add page to</strong>, and tap{' '}
              <strong className="text-[#FFFFFF]">Home screen</strong>.
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full min-h-[42px] rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-mono text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
        >
          Got It
        </button>
      </div>
    </div>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] z-50 inline-flex items-center gap-2 rounded-[2px] bg-[#1F1804]/95 border border-[#FDE047]/80 px-3 py-1.5 font-mono text-[11px] font-bold text-[#FEF08A] shadow-lg pointer-events-none"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode · Solo Shootouts Available</span>
    </div>
  );
};
