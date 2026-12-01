import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Flame, RotateCw, User } from 'lucide-react';
import { ThreeAthleteRig } from '../../game/three/athleteMesh';
import { detectSoftwareWebGL } from '../../game/three/courtScene';
import { AvatarCustomisation, BallSkinId } from '../../game/types';

type PreviewPoseMode = 'DRIBBLE' | 'SHOT' | 'HEAT';

interface ThreeAvatarPreviewProps {
  customisation: AvatarCustomisation;
  playerName?: string;
  ballSkin?: BallSkinId;
  focusedSlot?: string | null;
}

const _camTarget = new THREE.Vector3(0, 3.05, 0);

function createPlinthWoodTexture(accentColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#5c3c22';
  ctx.fillRect(0, 0, 512, 512);

  const plankH = 32;
  const tones = ['#734d2d', '#694426', '#7d5432', '#613e22'];
  for (let row = 0; row < 512 / plankH; row++) {
    const offset = (row % 2) * 64;
    for (let col = -1; col < 5; col++) {
      ctx.fillStyle = tones[(row * 3 + col + 4) % tones.length];
      ctx.fillRect(col * 128 + offset, row * plankH, 126, plankH - 1.5);
    }
  }

  // Subtle painted court arc segment across the plinth
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 8;
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.arc(256, 480, 310, Math.PI * 1.18, Math.PI * 1.82);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const ThreeAvatarPreview: React.FC<ThreeAvatarPreviewProps> = ({
  customisation,
  playerName = 'METRO',
  ballSkin = 'classic_leather',
  focusedSlot = null,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [poseMode, setPoseMode] = useState<PreviewPoseMode>('DRIBBLE');
  const [autoRotate, setAutoRotate] = useState(true);
  const [viewAngle, setViewAngle] = useState<'FRONT' | 'BACK'>('FRONT');

  const propsRef = useRef({
    customisation,
    playerName,
    ballSkin,
    poseMode,
    autoRotate,
  });
  propsRef.current = { customisation, playerName, ballSkin, poseMode, autoRotate };

  const orbitRef = useRef({
    yaw: 0.34,
    targetYaw: 0.34,
    dragging: false,
    lastX: 0,
  });

  // Focus gently rotates to back when jersey number/nameplate is focused, or front for eyewear/headgear
  useEffect(() => {
    if (focusedSlot === 'jersey') {
      orbitRef.current.targetYaw = Math.PI + 0.24;
      setViewAngle('BACK');
      setAutoRotate(false);
    } else if (focusedSlot === 'eyewear' || focusedSlot === 'headbandStyle') {
      orbitRef.current.targetYaw = 0.28;
      setViewAngle('FRONT');
    }
  }, [focusedSlot]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    const isSoftwareGl = detectSoftwareWebGL(renderer);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const maxAniso = isSoftwareGl
      ? 1
      : Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);

    const dom = renderer.domElement;
    dom.style.display = 'block';
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.touchAction = 'none';
    container.appendChild(dom);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070a12');
    scene.fog = new THREE.Fog('#070a12', 18, 42);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 80);

    let envRT: THREE.WebGLRenderTarget | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      envRT = null;
      scene.environment = null;
    }

    const hemi = new THREE.HemisphereLight('#a5c8ff', '#1b2030', 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff2dc', 2.45);
    keyLight.position.set(5.5, 11.5, 6.5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -5;
      keyLight.shadow.camera.right = 5;
      keyLight.shadow.camera.top = 7;
      keyLight.shadow.camera.bottom = -3;
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 26;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7dd3fc', 1.15);
    rimLight.position.set(-6, 7, -7);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight('#00ffaa', 0.9, 16, 1.6);
    fillLight.position.set(0, 1.4, -3.5);
    scene.add(fillLight);

    // Hardwood court plinth
    const woodTex = createPlinthWoodTexture(propsRef.current.customisation.accentColor);
    const plinthGeo = new THREE.CylinderGeometry(2.68, 2.9, 0.24, 48);
    const plinthMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.36,
      metalness: 0.06,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.set(0, -0.12, 0);
    plinthMesh.receiveShadow = !isSoftwareGl;
    scene.add(plinthMesh);

    const trimRingGeo = new THREE.RingGeometry(2.58, 2.7, 48);
    const trimRingMat = new THREE.MeshBasicMaterial({
      color: propsRef.current.customisation.accentColor,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const trimRingMesh = new THREE.Mesh(trimRingGeo, trimRingMat);
    trimRingMesh.rotation.x = -Math.PI / 2;
    trimRingMesh.position.set(0, 0.006, 0);
    scene.add(trimRingMesh);

    const rig = new ThreeAthleteRig({
      accentColor: propsRef.current.customisation.accentColor,
      maxAnisotropy: maxAniso,
      castShadow: !isSoftwareGl,
    });
    scene.add(rig.root);

    let lastAccent = propsRef.current.customisation.accentColor;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      const dpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    syncSize();

    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    let rafId = 0;
    let disposed = false;
    let inFlight = false;
    let lastTs = performance.now();
    let clockTime = 0;

    const renderLoop = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderLoop);
      if (isSoftwareGl && inFlight) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      clockTime += dt;

      const {
        customisation: cfg,
        playerName: pName,
        ballSkin: skin,
        poseMode: mode,
        autoRotate: spin,
      } = propsRef.current;

      if (cfg.accentColor !== lastAccent) {
        lastAccent = cfg.accentColor;
        trimRingMat.color.set(cfg.accentColor);
        fillLight.color.set(cfg.accentColor);
      }

      if (spin && !orbitRef.current.dragging) {
        orbitRef.current.targetYaw += dt * 0.42;
      }
      orbitRef.current.yaw += (orbitRef.current.targetYaw - orbitRef.current.yaw) * 0.14;

      const radius = 9.4;
      const yaw = orbitRef.current.yaw;
      camera.position.set(Math.sin(yaw) * radius, 4.1, Math.cos(yaw) * radius);
      camera.lookAt(_camTarget);

      const isShot = mode === 'SHOT';
      const isHeat = mode === 'HEAT';
      const shotCycle = (clockTime * 0.65) % 1;
      const holdingShot = isShot && shotCycle < 0.72;
      const meterValue = holdingShot ? Math.min(0.86, (shotCycle / 0.72) * 0.86) : 0;
      const followThrough = isShot && !holdingShot ? Math.max(0, 1 - (shotCycle - 0.72) / 0.28) : 0;

      rig.update({
        pos: { x: 0, y: 0, z: 0 },
        z: isShot && holdingShot && meterValue > 0.65 ? (meterValue - 0.65) * 2.2 : 0,
        facing: { x: 0, y: -1 },
        runPhase: 0,
        runBlend: 0,
        isMoving: false,
        isDribbling: !isShot,
        dribbleBlend: isShot ? 0 : 1,
        gatherAmount: holdingShot ? Math.min(1, meterValue * 2.5) : 0,
        followThroughAmount: followThrough,
        landingSquat: 0,
        ballPickupBlend: 0,
        isHoldingShot: holdingShot,
        meterValue,
        streak: isHeat ? 9 : 1,
        clockTime,
        accentColor: cfg.accentColor,
        alpha: 1,
        heldBall: { isMoney: isHeat },
        ballSkin: skin,
        avatarCustomisation: cfg,
        shooterName: pName,
        isGhost: false,
        isSoftwareGl,
      });

      inFlight = true;
      renderer.render(scene, camera);
      if (isSoftwareGl) {
        setTimeout(() => {
          inFlight = false;
        }, 16);
      } else {
        inFlight = false;
      }
    };

    rafId = requestAnimationFrame(renderLoop);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      rig.dispose();
      plinthGeo.dispose();
      plinthMat.dispose();
      trimRingGeo.dispose();
      trimRingMat.dispose();
      woodTex.dispose();
      envRT?.dispose();
      if (dom.parentElement === container) {
        container.removeChild(dom);
      }
      renderer.dispose();
    };
  }, []);

  const handlePointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    orbitRef.current.dragging = true;
    orbitRef.current.lastX = ev.clientX;
    setAutoRotate(false);
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!orbitRef.current.dragging) return;
    const dx = ev.clientX - orbitRef.current.lastX;
    orbitRef.current.lastX = ev.clientX;
    orbitRef.current.targetYaw -= dx * 0.012;
  };

  const handlePointerUp = () => {
    orbitRef.current.dragging = false;
  };

  const snapView = (angle: 'FRONT' | 'BACK') => {
    setAutoRotate(false);
    setViewAngle(angle);
    orbitRef.current.targetYaw = angle === 'FRONT' ? 0.28 : Math.PI + 0.22;
  };

  return (
    <div className="space-y-2">
      <div
        ref={mountRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label="Interactive 3D shooter avatar preview. Drag left or right to rotate."
        className="relative w-full h-[270px] sm:h-[300px] rounded-[2px] overflow-hidden border border-white/25 bg-[#070a12] cursor-grab active:cursor-grabbing select-none"
      />

      {/* Compact Pose & Angle Controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1" role="group" aria-label="3D animation pose">
          {(
            [
              { id: 'DRIBBLE', label: 'Tween Cross' },
              { id: 'SHOT', label: 'Jumper' },
              { id: 'HEAT', label: 'On Fire' },
            ] as const
          ).map((mode) => {
            const active = poseMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => setPoseMode(mode.id)}
                aria-pressed={active}
                className={`min-h-[36px] px-2.5 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                    : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/55'
                }`}
              >
                {mode.id === 'HEAT' && <Flame className="w-3 h-3" />}
                <span>{mode.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => snapView(viewAngle === 'FRONT' ? 'BACK' : 'FRONT')}
            className="min-h-[36px] px-2.5 py-1 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/25 font-mono text-[10px] font-bold uppercase text-[#FFFFFF] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <User className="w-3 h-3 text-[#00ffaa]" />
            <span>{viewAngle === 'FRONT' ? 'Back #' : 'Front'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            aria-pressed={autoRotate}
            className={`min-h-[36px] px-2.5 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              autoRotate
                ? 'bg-[#04241B] border-[#00ffaa]/70 text-[#A7F3D0]'
                : 'bg-[#141824] border-white/25 text-[#CBD5E1]'
            }`}
          >
            <RotateCw className="w-3 h-3" />
            <span>Orbit</span>
          </button>
        </div>
      </div>
    </div>
  );
};
