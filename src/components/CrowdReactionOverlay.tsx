import React from 'react';
import { Flame } from 'lucide-react';
import { CrowdReactionOverlayData } from '../game/types';

interface CrowdReactionOverlayProps {
  reaction: CrowdReactionOverlayData | null;
}

export const CrowdReactionOverlay: React.FC<CrowdReactionOverlayProps> = ({ reaction }) => {
  if (!reaction) return null;

  const elapsed = reaction.maxLife - reaction.life;
  const enterAlpha = Math.min(1, elapsed / 0.2);
  const exitAlpha = Math.min(1, reaction.life / 0.45);
  const opacity = Math.max(0, Math.min(0.86, Math.min(enterAlpha, exitAlpha) * 0.86));
  const translateY = (1 - enterAlpha) * -6 + (1 - exitAlpha) * -4;

  return (
    <div className="hidden md:flex absolute inset-x-0 top-4 z-[15] pointer-events-none justify-center px-4">
      <div
        className="inline-flex items-center gap-2 rounded-[4px] bg-[#04060A]/80 border border-white/15 px-3 py-1 backdrop-blur-sm"
        style={{
          opacity,
          transform: `translateY(${translateY}px)`,
        }}
      >
        <Flame className="w-3 h-3 shrink-0" style={{ color: reaction.accentColor }} />
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-white/90 whitespace-nowrap">
          New Streak Record ·{' '}
          <span style={{ color: reaction.accentColor }} className="tabular-nums">
            {reaction.streak} Straight
          </span>
        </span>
      </div>
    </div>
  );
};
