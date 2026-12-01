import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import {
  DEFAULT_MONEY_RACK_INDEX,
  DIFFICULTY_TIERS,
  getRackBallCount,
  HOOP_POS,
  RACK_CONFIGS,
  RACKS_COUNT,
} from '../../game/constants';
import { RenderState } from '../../game/renderer';
import { ThreeCourtEngine } from '../../game/three/courtScene';
import { BallSlotRecord, CourtThemeId } from '../../game/types';

type CameraPreset = 'PANORAMA' | 'WING' | 'BASELINE';

interface ThreeCourtPreviewProps {
  courtTheme: CourtThemeId;
  locked?: boolean;
}

export const ThreeCourtPreview: React.FC<ThreeCourtPreviewProps> = ({
  courtTheme,
  locked = false,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPreset>('PANORAMA');
  const propsRef = useRef({ courtTheme, preset });
  propsRef.current = { courtTheme, preset };

  const dragRef = useRef({ dragging: false, lastX: 0, yawOffset: 0, targetYawOffset: 0 });

  const baseBallsRecord = useMemo<BallSlotRecord[]>(() => {
    const list: BallSlotRecord[] = [];
    for (let r = 0; r < RACKS_COUNT; r++) {
      const count = getRackBallCount(r);
      for (let b = 0; b < count; b++) {
        list.push({
          rackIndex: r,
          ballIndex: b,
          isMoney: r === DEFAULT_MONEY_RACK_INDEX || b === count - 1,
          status: 'PENDING',
          pointsAwarded: 0,
          multiplierUsed: 1,
        });
      }
    }
    return list;
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new ThreeCourtEngine(container, true);
    let rafId = 0;
    let disposed = false;
    let lastTs = performance.now();
    let clockTime = 0;

    const renderLoop = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderLoop);

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      clockTime += dt;

      const { courtTheme: themeId, preset: camPreset } = propsRef.current;
      dragRef.current.yawOffset +=
        (dragRef.current.targetYawOffset - dragRef.current.yawOffset) * 0.14;

      const sweep = Math.sin(clockTime * 0.34) * 0.28 + dragRef.current.yawOffset;
      let camPos = { x: Math.sin(sweep) * 28, y: 29.5 + Math.cos(sweep) * 3.5, z: 14.5 };
      let camTarget = { x: 0, y: 4.5, z: 5.5 };
      let focalLength = 0.92;

      if (camPreset === 'WING') {
        camPos = { x: -25 + Math.sin(sweep) * 6, y: 20, z: 10.2 };
        camTarget = { x: 0, y: 3.5, z: 6.4 };
        focalLength = 1.0;
      } else if (camPreset === 'BASELINE') {
        camPos = { x: Math.sin(sweep) * 14, y: -6.8, z: 7.4 };
        camTarget = { x: 0, y: 14, z: 4.5 };
        focalLength = 0.84;
      }

      const topRack = RACK_CONFIGS[2];
      const state: RenderState = {
        mode: 'SOLO',
        phase: 'TITLE',
        camera: {
          pos: camPos,
          target: camTarget,
          focalLength,
        },
        hoopPos: { ...HOOP_POS },
        shooterPos: { x: topRack.x, y: topRack.y, z: 0 },
        shooterZ: 0,
        shooterFacing: { x: 0, y: -1 },
        runPhase: 0,
        runBlend: 0,
        isMovingToRack: false,
        shooterAnimState: 'DRIBBLING',
        dribbleBlend: 1,
        gatherAmount: 0,
        followThroughAmount: 0,
        isHoldingShot: false,
        meterValue: 0,
        meterFeedbackTimer: 0,
        lastReleaseMeter: 0,
        lastReleaseLabel: null,
        lastReleaseColor: '#00ffaa',
        difficulty: DIFFICULTY_TIERS[0],
        streak: 1,
        multiplier: 1,
        currentRack: 2,
        currentBall: 0,
        moneyRack: DEFAULT_MONEY_RACK_INDEX,
        ballsRecord: baseBallsRecord,
        activeBalls: [],
        opponentGhost: null,
        particles: [],
        callouts: [],
        flashbulbs: [],
        netWhip: 0,
        netWhipPhase: 0.7,
        rimShake: 0,
        screenShake: 0,
        clockTime,
        timeLeft: 70,
        hasShotAnyBall: false,
        shooterLabelAlpha: 0,
        stamina: 100,
        courtTheme: themeId,
        ballSkin: 'classic_leather',
        isMobilePerf: true,
      };

      const rect = container.getBoundingClientRect();
      const w = Math.max(160, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      const dpr = engine.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      engine.render(w, h, dpr, state);
    };

    rafId = requestAnimationFrame(renderLoop);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      engine.dispose();
    };
  }, [baseBallsRecord]);

  return (
    <div className="space-y-2">
      <div
        onPointerDown={(ev) => {
          dragRef.current.dragging = true;
          dragRef.current.lastX = ev.clientX;
          ev.currentTarget.setPointerCapture(ev.pointerId);
        }}
        onPointerMove={(ev) => {
          if (!dragRef.current.dragging) return;
          const dx = ev.clientX - dragRef.current.lastX;
          dragRef.current.lastX = ev.clientX;
          dragRef.current.targetYawOffset = Math.max(
            -0.9,
            Math.min(0.9, dragRef.current.targetYawOffset - dx * 0.006)
          );
        }}
        onPointerUp={() => {
          dragRef.current.dragging = false;
        }}
        onPointerCancel={() => {
          dragRef.current.dragging = false;
        }}
        className="relative w-full h-44 sm:h-52 rounded-[4px] overflow-hidden border border-white/30 bg-[#05070B] cursor-grab active:cursor-grabbing select-none"
      >
        <div
          ref={mountRef}
          className={`w-full h-full ${locked ? 'opacity-65 grayscale-[30%]' : ''}`}
        />
        <div className="pointer-events-none absolute bottom-2 left-2.5 px-2 py-0.5 rounded-[2px] bg-[#05070B]/85 border border-white/20 font-mono text-[10px] font-bold uppercase tracking-wider text-[#F8FAFC]">
          3D Arena Preview · Drag to Pan
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#CBD5E1] flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-[#00ffaa]" />
          <span>Camera Angle</span>
        </span>
        <div className="flex items-center gap-1" role="group" aria-label="3D court camera angle">
          {(
            [
              { id: 'PANORAMA', label: 'Arc Sweep' },
              { id: 'WING', label: 'Left Wing' },
              { id: 'BASELINE', label: 'Baseline' },
            ] as const
          ).map((opt) => {
            const active = preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  dragRef.current.targetYawOffset = 0;
                  setPreset(opt.id);
                }}
                aria-pressed={active}
                className={`min-h-[34px] px-2.5 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                    : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/55'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
