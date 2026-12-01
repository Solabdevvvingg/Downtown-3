import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sparkles } from 'lucide-react';
import { getBallSkinConfig } from '../../game/ballSkins';
import { detectSoftwareWebGL } from '../../game/three/courtScene';
import { getBasketballTextures } from '../../game/three/textures';
import { BallSkinId } from '../../game/types';

interface ThreeBallPreviewProps {
  ballSkin: BallSkinId;
}

export const ThreeBallPreview: React.FC<ThreeBallPreviewProps> = ({ ballSkin }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [isMoneyMode, setIsMoneyMode] = useState(false);

  const propsRef = useRef({ ballSkin, isMoneyMode });
  propsRef.current = { ballSkin, isMoneyMode };

  const dragRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    rotY: 0.4,
    rotX: 0.2,
    velY: 0.65,
  });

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
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = false;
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
    scene.background = new THREE.Color('#05070B');

    const camera = new THREE.PerspectiveCamera(34, 1, 0.2, 30);
    camera.position.set(0, 0.65, 3.25);
    camera.lookAt(0, 0.02, 0);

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

    const hemi = new THREE.HemisphereLight('#b5d0ff', '#161b26', 0.72);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#fff2dc', 2.4);
    key.position.set(3.2, 4.4, 3.8);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#7dd3fc', 1.25);
    rim.position.set(-3.4, 2.2, -3.5);
    scene.add(rim);

    const ballGeo = new THREE.SphereGeometry(0.76, 36, 26);
    const ballMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.5,
      metalness: 0.08,
      bumpScale: 0.02,
    });
    const ballMesh = new THREE.Mesh(ballGeo, ballMat);
    scene.add(ballMesh);

    const haloGeo = new THREE.SphereGeometry(0.88, 24, 18);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#f9631c',
      transparent: true,
      opacity: 0.14,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    scene.add(haloMesh);

    const ringGeo = new THREE.RingGeometry(0.82, 0.94, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#00ffaa',
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.set(0, -0.82, 0);
    scene.add(ringMesh);

    let lastTexKey = '';

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(90, Math.round(rect.height));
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

    const loop = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(loop);
      if (isSoftwareGl && inFlight) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      clockTime += dt;

      const { ballSkin: skin, isMoneyMode: money } = propsRef.current;
      const texKey = `${skin}_${money ? 'M' : 'R'}`;
      if (texKey !== lastTexKey) {
        lastTexKey = texKey;
        const tex = getBasketballTextures(skin, money, false, maxAniso);
        const cfg = getBallSkinConfig(skin);
        ballMat.map = tex.colorMap;
        ballMat.bumpMap = tex.bumpMap;
        ballMat.roughness = skin === 'championship_gold' ? 0.24 : 0.48;
        ballMat.metalness = skin === 'championship_gold' ? 0.72 : 0.08;
        ballMat.emissive.set(
          money ? '#b45309' : cfg.alwaysTrail ? cfg.palette.glowHex : '#000000'
        );
        ballMat.emissiveIntensity = money ? 0.2 : cfg.alwaysTrail ? 0.28 : 0;
        ballMat.needsUpdate = true;

        const accentHex = money ? '#fbbf24' : cfg.palette.accentHex;
        haloMat.color.set(money ? '#fbbf24' : cfg.palette.glowHex);
        haloMat.opacity = money || cfg.alwaysTrail ? 0.2 : 0.08;
        ringMat.color.set(accentHex);
      }

      if (!dragRef.current.dragging) {
        dragRef.current.rotY += dragRef.current.velY * dt;
        dragRef.current.velY += (0.65 - dragRef.current.velY) * 0.04;
      }

      const bob = Math.sin(clockTime * 2.5) * 0.06;
      ballMesh.position.y = bob + 0.04;
      ballMesh.rotation.set(dragRef.current.rotX, dragRef.current.rotY, 0.14);
      haloMesh.position.y = ballMesh.position.y;
      const haloPulse = 1 + Math.sin(clockTime * 4) * 0.03;
      haloMesh.scale.setScalar(haloPulse);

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

    rafId = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      ballGeo.dispose();
      ballMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      envRT?.dispose();
      if (dom.parentElement === container) {
        container.removeChild(dom);
      }
      renderer.dispose();
    };
  }, []);

  const skinCfg = getBallSkinConfig(ballSkin);

  return (
    <div className="mb-4 rounded-[4px] border border-white/25 bg-[#05070B] p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
      <div
        ref={mountRef}
        onPointerDown={(ev) => {
          dragRef.current.dragging = true;
          dragRef.current.lastX = ev.clientX;
          dragRef.current.lastY = ev.clientY;
          ev.currentTarget.setPointerCapture(ev.pointerId);
        }}
        onPointerMove={(ev) => {
          if (!dragRef.current.dragging) return;
          const dx = ev.clientX - dragRef.current.lastX;
          const dy = ev.clientY - dragRef.current.lastY;
          dragRef.current.lastX = ev.clientX;
          dragRef.current.lastY = ev.clientY;
          dragRef.current.rotY += dx * 0.015;
          dragRef.current.rotX = Math.max(-1.2, Math.min(1.2, dragRef.current.rotX + dy * 0.012));
          dragRef.current.velY = dx * 0.12;
        }}
        onPointerUp={() => {
          dragRef.current.dragging = false;
        }}
        onPointerCancel={() => {
          dragRef.current.dragging = false;
        }}
        role="img"
        aria-label={`Interactive 3D preview of ${skinCfg.name} basketball. Drag to spin.`}
        className="w-full sm:w-44 h-28 rounded-[2px] overflow-hidden border border-white/20 bg-[#05070B] cursor-grab active:cursor-grabbing shrink-0 select-none"
      />

      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#00ffaa]">
              3D Ball Inspection · Drag to Spin
            </span>
            <span className="font-mono text-[10px] font-semibold text-[#CBD5E1]">
              {skinCfg.fxSummary}
            </span>
          </div>
          <div className="font-display text-lg font-extrabold uppercase tracking-tight text-[#FFFFFF] mt-0.5">
            {skinCfg.name}
          </div>
          <p className="text-xs text-[#E2E8F0] mt-0.5">{skinCfg.description}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsMoneyMode(false)}
            aria-pressed={!isMoneyMode}
            className={`min-h-[36px] px-3 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              !isMoneyMode
                ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                : 'bg-[#141824] border-white/25 text-[#FFFFFF]'
            }`}
          >
            Standard Ball
          </button>
          <button
            type="button"
            onClick={() => setIsMoneyMode(true)}
            aria-pressed={isMoneyMode}
            className={`min-h-[36px] px-3 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer ${
              isMoneyMode
                ? 'bg-[#FDE047] border-[#FDE047] text-[#05070B]'
                : 'bg-[#141824] border-white/25 text-[#FFFFFF]'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            <span>Money Ball</span>
          </button>
        </div>
      </div>
    </div>
  );
};
