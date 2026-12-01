import * as THREE from 'three';
import { BALL_RADIUS } from '../constants';
import { getBallSkinConfig } from '../ballSkins';
import { computeDribbleMotion, smoothstep01 } from '../dribbleMotion';
import { AvatarCustomisation, BallSkinId, CelebrationPoseId, Vec3 } from '../types';
import {
  getBasketballTextures,
  getContactShadowTexture,
  getJerseyTexture,
  getShortsTexture,
  getSockTexture,
} from './textures';

export interface ThreeAthleteParams {
  pos: Vec3;
  z: number;
  facing?: { x: number; y: number };
  runPhase?: number;
  runBlend?: number;
  isMoving: boolean;
  isDribbling?: boolean;
  dribbleBlend?: number;
  gatherAmount: number;
  followThroughAmount: number;
  landingSquat?: number;
  ballPickupBlend?: number;
  isHoldingShot: boolean;
  meterValue: number;
  streak: number;
  clockTime: number;
  accentColor: string;
  alpha: number;
  heldBall: { isMoney: boolean } | null;
  ballSkin?: BallSkinId;
  celebrationPose?: CelebrationPoseId | null;
  celebrationProgress?: number;
  celebrationStrength?: number;
  avatarCustomisation?: AvatarCustomisation;
  shooterName?: string;
  isGhost?: boolean;
  isSoftwareGl?: boolean;
}

interface LimbSolution {
  mid: Vec3;
  end: Vec3;
}

function solveTwoBoneLimb(
  root: Vec3,
  target: Vec3,
  len1: number,
  len2: number,
  poleDir: Vec3
): LimbSolution {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const dz = target.z - root.z;
  const rawDist = Math.hypot(dx, dy, dz) || 0.001;
  const minDist = Math.abs(len1 - len2) + 0.06;
  const maxDist = len1 + len2 - 0.03;
  const clampedDist = Math.max(minDist, Math.min(maxDist, rawDist));

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const uz = dz / rawDist;

  const end: Vec3 =
    rawDist > maxDist || rawDist < minDist
      ? {
          x: root.x + ux * clampedDist,
          y: root.y + uy * clampedDist,
          z: root.z + uz * clampedDist,
        }
      : target;

  const cosA = Math.max(
    -1,
    Math.min(1, (len1 * len1 + clampedDist * clampedDist - len2 * len2) / (2 * len1 * clampedDist))
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  const dotP = poleDir.x * ux + poleDir.y * uy + poleDir.z * uz;
  let px = poleDir.x - ux * dotP;
  let py = poleDir.y - uy * dotP;
  let pz = poleDir.z - uz * dotP;
  const pLen = Math.hypot(px, py, pz);
  if (pLen > 0.0001) {
    px /= pLen;
    py /= pLen;
    pz /= pLen;
  } else {
    px = 0;
    py = 0;
    pz = 1;
  }

  const mid: Vec3 = {
    x: root.x + (ux * cosA + px * sinA) * len1,
    y: root.y + (uy * cosA + py * sinA) * len1,
    z: root.z + (uz * cosA + pz * sinA) * len1,
  };

  return { mid, end };
}

// Pre-allocated scratch helpers (zero GC inside frame loop)
const _upY = new THREE.Vector3(0, 1, 0);
const _fwdZ = new THREE.Vector3(0, 0, 1);
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vPalm = new THREE.Vector3();
const _matBasis = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _heatStop0 = new THREE.Color('#EA580C'); // Faint ember orange (streak 1-2)
const _heatStop1 = new THREE.Color('#F97316'); // Bright thermal orange (streak 3-4)
const _heatStop2 = new THREE.Color('#FBBF24'); // Radiant amber-gold (streak 5-7)
const _heatStop3 = new THREE.Color('#FEF08A'); // Incandescent yellow-white (streak 8-10)
const _heatStop4 = new THREE.Color('#FFFFFF'); // Brilliant white-hot (max streak 12+)
const _heatTmp = new THREE.Color();

function sampleHeatColor(t: number, out: THREE.Color): THREE.Color {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.25) {
    return out.copy(_heatStop0).lerp(_heatStop1, clamped / 0.25);
  }
  if (clamped < 0.55) {
    return out.copy(_heatStop1).lerp(_heatStop2, (clamped - 0.25) / 0.3);
  }
  if (clamped < 0.82) {
    return out.copy(_heatStop2).lerp(_heatStop3, (clamped - 0.55) / 0.27);
  }
  return out.copy(_heatStop3).lerp(_heatStop4, (clamped - 0.82) / 0.18);
}

function toThreeVec(w: Vec3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(w.x, w.z, -w.y);
}

function placeSegment(
  mesh: THREE.Object3D,
  p0: Vec3,
  p1: Vec3,
  radiusMultX = 1,
  radiusMultZ = radiusMultX
): void {
  toThreeVec(p0, _vA);
  toThreeVec(p1, _vB);
  _vDir.subVectors(_vB, _vA);
  const len = _vDir.length();
  if (len < 0.0005) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  _vMid.addVectors(_vA, _vB).multiplyScalar(0.5);
  _vDir.divideScalar(len);
  mesh.position.copy(_vMid);
  mesh.quaternion.setFromUnitVectors(_upY, _vDir);
  mesh.scale.set(radiusMultX, len, radiusMultZ);
}

/** Places a sleeve/sock covering a sub-interval [tStart, tEnd] along p0 -> p1 */
function placeSubSegment(
  mesh: THREE.Object3D,
  p0: Vec3,
  p1: Vec3,
  tStart: number,
  tEnd: number,
  radiusMult = 1
): void {
  toThreeVec(p0, _vA);
  toThreeVec(p1, _vB);
  _vDir.subVectors(_vB, _vA);
  const fullLen = _vDir.length();
  const segLen = fullLen * (tEnd - tStart);
  if (segLen < 0.0005) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  const tMid = (tStart + tEnd) * 0.5;
  _vMid.copy(_vA).addScaledVector(_vDir, tMid);
  _vDir.divideScalar(fullLen);
  mesh.position.copy(_vMid);
  mesh.quaternion.setFromUnitVectors(_upY, _vDir);
  mesh.scale.set(radiusMult, segLen, radiusMult);
}

function buildLatheProfile(
  points: [number, number][],
  radialSegments = 18
): THREE.LatheGeometry {
  const pts = points.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, radialSegments);
}

export class ThreeAthleteRig {
  public readonly root = new THREE.Group();

  // Body & Torso Composite Parts
  private readonly pelvisMesh: THREE.Mesh;
  private readonly pelvisTrimRing: THREE.Mesh;
  private readonly waistTieMesh: THREE.Mesh;
  private readonly torsoGroup = new THREE.Group();
  private readonly jerseyChest: THREE.Mesh;
  private readonly trapsMesh: THREE.Mesh;
  private readonly jerseyTrimRing: THREE.Mesh;
  private readonly jerseyCollar: THREE.Mesh;
  private readonly teeSleeveL: THREE.Mesh;
  private readonly teeSleeveR: THREE.Mesh;
  private readonly teeCuffL: THREE.Mesh;
  private readonly teeCuffR: THREE.Mesh;
  private readonly shoulderBar: THREE.Mesh;
  private readonly neckMesh: THREE.Mesh;

  // Sculpted Head + Face Depth + Headband & Dynamic Ribbons
  private readonly headGroup = new THREE.Group();
  private readonly headMesh: THREE.Mesh;
  private readonly browL: THREE.Mesh;
  private readonly browR: THREE.Mesh;
  private readonly noseBridge: THREE.Mesh;
  private readonly earL: THREE.Mesh;
  private readonly earR: THREE.Mesh;
  private readonly hairCap: THREE.Mesh;
  private readonly hairFade: THREE.Mesh;
  private readonly hairSideL: THREE.Mesh;
  private readonly hairSideR: THREE.Mesh;
  private readonly headbandMesh: THREE.Mesh;
  private readonly headbandEmblem: THREE.Mesh;
  private readonly headbandTailL: THREE.Mesh;
  private readonly headbandTailR: THREE.Mesh;
  private readonly visorGroup = new THREE.Group();
  private readonly gogglesGroup = new THREE.Group();

  // Shorts Leg Sleeves & Crew Socks & Compression Shooting Sleeve
  private readonly shortsLegL: THREE.Mesh;
  private readonly shortsLegR: THREE.Mesh;
  private readonly sockL: THREE.Mesh;
  private readonly sockR: THREE.Mesh;
  private readonly sleeveUpperR: THREE.Mesh;
  private readonly sleeveForeR: THREE.Mesh;
  private readonly sleeveBandR: THREE.Mesh;

  // Joint spheres / knee compression pads
  private readonly hipJointL: THREE.Mesh;
  private readonly hipJointR: THREE.Mesh;
  private readonly kneeSleeveL: THREE.Mesh;
  private readonly kneeSleeveR: THREE.Mesh;
  private readonly shoulderJointL: THREE.Mesh;
  private readonly shoulderJointR: THREE.Mesh;
  private readonly elbowJointL: THREE.Mesh;
  private readonly elbowJointR: THREE.Mesh;
  private readonly wristBandL: THREE.Mesh;
  private readonly wristBandR: THREE.Mesh;

  // Limb segments
  private readonly thighL: THREE.Mesh;
  private readonly thighR: THREE.Mesh;
  private readonly shinL: THREE.Mesh;
  private readonly shinR: THREE.Mesh;
  private readonly upperArmL: THREE.Mesh;
  private readonly upperArmR: THREE.Mesh;
  private readonly forearmL: THREE.Mesh;
  private readonly forearmR: THREE.Mesh;

  // Articulated 5-finger hands
  private readonly handL: THREE.Group;
  private readonly fingersL: THREE.Group;
  private readonly handR: THREE.Group;
  private readonly fingersR: THREE.Group;

  // Multi-part Composite Sneakers
  private readonly shoeGroupL: THREE.Group;
  private readonly shoeGroupR: THREE.Group;

  // Sprint motion streaks
  private readonly speedStreaks: THREE.Mesh[] = [];

  // Ground contact shadow & aura / dribble ripple
  private readonly contactShadow: THREE.Mesh;
  private readonly auraRing: THREE.Mesh;
  private readonly rippleRing: THREE.Mesh;

  // Held / Dribbling 3D Basketball
  private readonly ballGroup = new THREE.Group();
  private readonly ballMesh: THREE.Mesh;
  private readonly ballShadow: THREE.Mesh;
  private readonly ballDribbleRipple: THREE.Mesh;

  // Ghost rising energy wisps
  private readonly ghostWisps: THREE.Mesh[] = [];

  // 5+ Streak orbiting particle flare orbs & comet tails
  private readonly flareOrbs: THREE.Mesh[] = [];
  private readonly flareTails: THREE.Mesh[] = [];

  // Dynamic streak heat-signature shimmer shells & rising thermal plume
  private readonly heatTorsoShell: THREE.Mesh;
  private readonly heatPelvisShell: THREE.Mesh;
  private readonly heatHeadShell: THREE.Mesh;
  private readonly heatPlumeMesh: THREE.Mesh;

  // Shared materials / state tracking
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly shortsMat: THREE.MeshStandardMaterial;
  private readonly shortsMeshMat: THREE.MeshStandardMaterial;
  private readonly jerseyMat: THREE.MeshStandardMaterial;
  private readonly teeClothMat: THREE.MeshStandardMaterial;
  private readonly sockMat: THREE.MeshStandardMaterial;
  private readonly sleeveMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshStandardMaterial;
  private readonly shoeUpperMat: THREE.MeshStandardMaterial;
  private readonly shoeMidMat: THREE.MeshStandardMaterial;
  private readonly shoeSoleMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly headbandMat: THREE.MeshStandardMaterial;
  private readonly ballMat: THREE.MeshStandardMaterial;
  private readonly auraMat: THREE.MeshBasicMaterial;
  private readonly rippleMat: THREE.MeshBasicMaterial;
  private readonly dribbleRippleMat: THREE.MeshBasicMaterial;
  private readonly streakMat: THREE.MeshBasicMaterial;
  private readonly wispMat: THREE.MeshBasicMaterial;
  private readonly flareCoreMat: THREE.MeshBasicMaterial;
  private readonly flareTailMat: THREE.MeshBasicMaterial;
  private readonly heatShimmerMat: THREE.ShaderMaterial;
  private readonly heatPlumeMat: THREE.ShaderMaterial;
  private readonly visorLensMat: THREE.MeshStandardMaterial;

  private readonly geometriesToDispose: THREE.BufferGeometry[] = [];
  private readonly materialsToDispose: THREE.Material[] = [];

  private readonly isGhost: boolean;
  private readonly maxAniso: number;
  private lastBallTexKey = '';
  private lastAccentHex = '';
  private lastJerseyNum = '3';
  private lastJerseyName = 'METRO';
  private prevFacingX = 0;
  private prevFacingY = -1;
  private smoothedTurnLean = 0;

  constructor(options: {
    isGhost?: boolean;
    accentColor: string;
    maxAnisotropy: number;
    castShadow: boolean;
  }) {
    this.isGhost = Boolean(options.isGhost);
    this.maxAniso = options.maxAnisotropy;
    this.lastAccentHex = options.accentColor;
    this.lastJerseyName = this.isGhost ? 'RIVAL' : 'METRO';

    const cast = options.castShadow && !this.isGhost;
    const jerseyTex = getJerseyTexture(
      options.accentColor,
      this.isGhost,
      this.maxAniso,
      '3',
      this.lastJerseyName
    );
    const shortsTex = getShortsTexture(options.accentColor, this.isGhost, this.maxAniso);
    const sockTex = getSockTexture(options.accentColor, this.isGhost, this.maxAniso);

    // Distinct PBR materials across adjacent parts (roughness delta >= 0.25)
    this.skinMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#93C5FD' : '#4A3126',
      roughness: 0.66,
      metalness: 0.04,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.56 : 1,
      emissive: this.isGhost ? '#38BDF8' : '#000000',
      emissiveIntensity: this.isGhost ? 0.45 : 0,
    });
    this.jerseyMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#60A5FA' : '#FFFFFF',
      map: jerseyTex,
      roughness: 0.84,
      metalness: 0.05,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.62 : 1,
      emissive: this.isGhost ? '#2563EB' : '#000000',
      emissiveIntensity: this.isGhost ? 0.35 : 0,
    });
    this.teeClothMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#1E3A8A' : '#111827',
      roughness: 0.84,
      metalness: 0.05,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.62 : 1,
      emissive: this.isGhost ? '#2563EB' : '#000000',
      emissiveIntensity: this.isGhost ? 0.35 : 0,
    });
    this.shortsMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#1D4ED8' : '#0F172A',
      roughness: 0.82,
      metalness: 0.05,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.6 : 1,
    });
    this.shortsMeshMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#60A5FA' : '#FFFFFF',
      map: shortsTex,
      roughness: 0.82,
      metalness: 0.05,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.6 : 1,
    });
    this.sockMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#93C5FD' : '#FFFFFF',
      map: sockTex,
      roughness: 0.9,
      metalness: 0.02,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.62 : 1,
    });
    this.sleeveMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#3B82F6' : '#0D131F',
      roughness: 0.38,
      metalness: 0.16,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.64 : 1,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: options.accentColor,
      roughness: 0.3,
      metalness: 0.48,
      emissive: options.accentColor,
      emissiveIntensity: this.isGhost ? 0.65 : 0.26,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.75 : 1,
    });
    this.headbandMat = new THREE.MeshStandardMaterial({
      color: options.accentColor,
      roughness: 0.24,
      metalness: 0.52,
      emissive: options.accentColor,
      emissiveIntensity: 0.34,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.78 : 1,
    });
    this.hairMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#60A5FA' : '#0B0F17',
      roughness: 0.92,
      metalness: 0.02,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.5 : 1,
    });
    this.shoeUpperMat = new THREE.MeshStandardMaterial({
      color: this.isGhost ? '#38BDF8' : '#0F172A',
      roughness: 0.44,
      metalness: 0.24,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.65 : 1,
    });
    this.shoeMidMat = new THREE.MeshStandardMaterial({
      color: '#F8FAFC',
      roughness: 0.62,
      metalness: 0.04,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.6 : 1,
    });
    this.shoeSoleMat = new THREE.MeshStandardMaterial({
      color: options.accentColor,
      roughness: 0.26,
      metalness: 0.38,
      emissive: options.accentColor,
      emissiveIntensity: 0.24,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.7 : 1,
    });
    this.ballMat = new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.56,
      metalness: 0.08,
      bumpScale: 0.018,
      transparent: this.isGhost,
      opacity: this.isGhost ? 0.78 : 1,
    });
    this.auraMat = new THREE.MeshBasicMaterial({
      color: options.accentColor,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.rippleMat = new THREE.MeshBasicMaterial({
      color: options.accentColor,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.dribbleRippleMat = new THREE.MeshBasicMaterial({
      color: '#F8FAFC',
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.streakMat = new THREE.MeshBasicMaterial({
      color: options.accentColor,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.wispMat = new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.flareCoreMat = new THREE.MeshBasicMaterial({
      color: '#FEF08A',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flareTailMat = new THREE.MeshBasicMaterial({
      color: '#F97316',
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.heatShimmerMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHeat: { value: 0 },
        uColorEdge: { value: new THREE.Color('#EA580C') },
        uColorCore: { value: new THREE.Color('#F97316') },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uHeat;
        varying vec3 vLocalPos;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          vLocalPos = position;
          float speed = 4.5 + uHeat * 8.5;
          float ripple = sin(position.y * 9.5 - uTime * speed + position.x * 5.0)
                       * cos(position.z * 6.5 + uTime * 3.8);
          vec3 displaced = position + normal * (ripple * (0.014 + 0.048 * uHeat));
          vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHeat;
        uniform vec3 uColorEdge;
        uniform vec3 uColorCore;
        varying vec3 vLocalPos;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, mix(2.55, 1.25, uHeat));
          float wave = 0.58 + 0.42 * sin(
            vLocalPos.y * 12.0 - uTime * (5.2 + uHeat * 9.0) + sin(vLocalPos.x * 7.5 + uTime * 3.2) * 1.5
          );
          float shimmer = 0.72 + 0.28 * cos(vLocalPos.z * 11.0 + uTime * (4.0 + uHeat * 6.0));
          vec3 col = mix(uColorEdge, uColorCore, clamp(rim * 0.6 + uHeat * 0.58, 0.0, 1.0));
          float alpha = clamp(rim * (0.16 + uHeat * 0.92) * wave * shimmer, 0.0, 0.94);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.heatPlumeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHeat: { value: 0 },
        uColorEdge: { value: new THREE.Color('#EA580C') },
        uColorCore: { value: new THREE.Color('#F97316') },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uHeat;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          float speed = 4.2 + uHeat * 8.2;
          float w1 = sin(uv.y * 11.0 - uTime * speed + uv.x * 12.56637);
          float w2 = cos(uv.y * 7.0 - uTime * (speed * 0.72) - uv.x * 18.84955);
          vec3 displaced = position + normal * ((w1 * 0.65 + w2 * 0.35) * (0.04 + uHeat * 0.14));
          vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHeat;
        uniform vec3 uColorEdge;
        uniform vec3 uColorCore;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          float vFade = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.26, vUv.y);
          float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
          float edgeSoft = pow(1.0 - ndotv, 1.15) * 0.65 + 0.35;
          float speed = 5.0 + uHeat * 9.5;
          float bandA = 0.5 + 0.5 * sin(vUv.x * 37.69911 + sin(vUv.y * 10.0 - uTime * speed) * 2.1);
          float bandB = 0.5 + 0.5 * cos(vUv.x * 25.13274 - vUv.y * 14.0 + uTime * (speed * 0.85));
          float wisps = pow(clamp(bandA * 0.6 + bandB * 0.4, 0.0, 1.0), mix(1.8, 1.05, uHeat));
          vec3 col = mix(uColorEdge, uColorCore, clamp(wisps * 0.55 + uHeat * 0.5, 0.0, 1.0));
          float alpha = clamp(vFade * edgeSoft * wisps * (0.07 + uHeat * 0.46), 0.0, 0.72);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.visorLensMat = new THREE.MeshStandardMaterial({
      color: '#0B1220',
      roughness: 0.12,
      metalness: 0.82,
      emissive: options.accentColor,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: this.isGhost ? 0.5 : 0.88,
      side: THREE.DoubleSide,
    });

    this.materialsToDispose.push(
      this.skinMat,
      this.jerseyMat,
      this.teeClothMat,
      this.shortsMat,
      this.shortsMeshMat,
      this.sockMat,
      this.sleeveMat,
      this.accentMat,
      this.headbandMat,
      this.hairMat,
      this.shoeUpperMat,
      this.shoeMidMat,
      this.shoeSoleMat,
      this.ballMat,
      this.auraMat,
      this.rippleMat,
      this.dribbleRippleMat,
      this.streakMat,
      this.wispMat,
      this.flareCoreMat,
      this.flareTailMat,
      this.heatShimmerMat,
      this.heatPlumeMat,
      this.visorLensMat
    );

    // 1. Sculpted Pelvis / Athletic Basketball Shorts Waist + Drawstring Knot
    const pelvisGeo = buildLatheProfile(
      [
        [0.44, -0.34],
        [0.495, -0.08],
        [0.48, 0.16],
        [0.425, 0.36],
      ],
      20
    );
    const pelvisTrimGeo = new THREE.TorusGeometry(0.425, 0.022, 8, 22);
    pelvisTrimGeo.rotateX(Math.PI * 0.5);
    const waistTieGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.22, 6);
    this.geometriesToDispose.push(pelvisGeo, pelvisTrimGeo, waistTieGeo);
    this.pelvisMesh = new THREE.Mesh(pelvisGeo, this.shortsMat);
    this.pelvisMesh.castShadow = cast;
    this.root.add(this.pelvisMesh);

    this.pelvisTrimRing = new THREE.Mesh(pelvisTrimGeo, this.accentMat);
    this.root.add(this.pelvisTrimRing);

    this.waistTieMesh = new THREE.Mesh(waistTieGeo, this.shoeMidMat);
    this.root.add(this.waistTieMesh);

    // 2. Sculpted Athletic V-Taper Jersey Torso + Muscular Trapezius Bridge
    const chestProfilePts = [
      [0.4, -0.84],
      [0.435, -0.45],
      [0.495, -0.1],
      [0.575, 0.26],
      [0.61, 0.52],
      [0.545, 0.7],
      [0.375, 0.8],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const chestGeo = new THREE.LatheGeometry(chestProfilePts, 24, -Math.PI * 0.5, Math.PI * 2);
    const trapsGeo = new THREE.SphereGeometry(0.42, 16, 12);
    const trimGeo = new THREE.TorusGeometry(0.425, 0.026, 8, 22);
    trimGeo.rotateX(Math.PI * 0.5);
    const collarGeo = new THREE.TorusGeometry(0.228, 0.032, 8, 18);
    collarGeo.rotateX(Math.PI * 0.5);
    const teeSleeveGeo = new THREE.CylinderGeometry(0.188, 0.168, 1, 16);
    const teeCuffGeo = new THREE.CylinderGeometry(0.172, 0.172, 0.054, 16);
    const shoulderBarGeo = buildLatheProfile(
      [
        [0.14, -0.45],
        [0.185, -0.2],
        [0.195, 0.0],
        [0.185, 0.2],
        [0.14, 0.45],
      ],
      14
    );
    const neckGeo = buildLatheProfile(
      [
        [0.215, -0.5],
        [0.188, -0.1],
        [0.176, 0.3],
        [0.17, 0.5],
      ],
      14
    );
    this.geometriesToDispose.push(
      chestGeo,
      trapsGeo,
      trimGeo,
      collarGeo,
      teeSleeveGeo,
      teeCuffGeo,
      shoulderBarGeo,
      neckGeo
    );

    this.jerseyChest = new THREE.Mesh(chestGeo, this.jerseyMat);
    this.jerseyChest.scale.set(1.12, 1, 0.76);
    this.jerseyChest.castShadow = cast;
    this.torsoGroup.add(this.jerseyChest);

    // Upper chest / shoulder yoke fabric bridging crew-neck collar seamlessly into short sleeves
    this.trapsMesh = new THREE.Mesh(trapsGeo, this.teeClothMat);
    this.trapsMesh.position.set(0, 0.67, 0);
    this.trapsMesh.scale.set(1.48, 0.55, 0.9);
    this.trapsMesh.castShadow = cast;
    this.torsoGroup.add(this.trapsMesh);

    this.jerseyTrimRing = new THREE.Mesh(trimGeo, this.accentMat);
    this.jerseyTrimRing.position.y = -0.8;
    this.jerseyTrimRing.scale.set(1.1, 1, 0.77);
    this.torsoGroup.add(this.jerseyTrimRing);

    this.jerseyCollar = new THREE.Mesh(collarGeo, this.accentMat);
    this.jerseyCollar.position.set(0, 0.79, -0.02);
    this.jerseyCollar.rotation.x = 0.12;
    this.jerseyCollar.scale.set(1.02, 1, 0.94);
    this.torsoGroup.add(this.jerseyCollar);

    this.root.add(this.torsoGroup);

    this.teeSleeveL = new THREE.Mesh(teeSleeveGeo, this.teeClothMat);
    this.teeSleeveR = new THREE.Mesh(teeSleeveGeo, this.teeClothMat);
    this.teeCuffL = new THREE.Mesh(teeCuffGeo, this.accentMat);
    this.teeCuffR = new THREE.Mesh(teeCuffGeo, this.accentMat);
    for (const m of [this.teeSleeveL, this.teeSleeveR, this.teeCuffL, this.teeCuffR]) {
      m.castShadow = cast;
      this.root.add(m);
    }

    this.shoulderBar = new THREE.Mesh(shoulderBarGeo, this.teeClothMat);
    this.shoulderBar.castShadow = cast;
    this.root.add(this.shoulderBar);

    this.neckMesh = new THREE.Mesh(neckGeo, this.skinMat);
    this.neckMesh.castShadow = cast;
    this.root.add(this.neckMesh);

    // 3. Single-Piece Contoured Head + Angled Brows + Nose + Ears + Tapered Hair Fade + Emblem Headband
    const headGeo = buildLatheProfile(
      [
        [0.0, -0.36],
        [0.185, -0.31],
        [0.285, -0.19],
        [0.34, -0.02],
        [0.352, 0.14],
        [0.308, 0.29],
        [0.185, 0.38],
        [0.0, 0.41],
      ],
      22
    );
    const browGeo = new THREE.BoxGeometry(0.13, 0.036, 0.065);
    const noseGeo = new THREE.BoxGeometry(0.056, 0.125, 0.088);
    const earGeo = new THREE.SphereGeometry(0.074, 10, 8);
    const hairGeo = new THREE.SphereGeometry(0.372, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const fadeGeo = new THREE.CylinderGeometry(0.358, 0.326, 0.15, 18, 1, true);
    const sideburnGeo = new THREE.BoxGeometry(0.04, 0.16, 0.12);
    const bandGeo = new THREE.TorusGeometry(0.368, 0.042, 8, 24);
    bandGeo.rotateX(Math.PI * 0.5);
    const emblemGeo = new THREE.BoxGeometry(0.09, 0.05, 0.03);
    const tailGeo = new THREE.BoxGeometry(0.072, 0.024, 0.34);
    tailGeo.translate(0, 0, 0.17);
    this.geometriesToDispose.push(
      headGeo,
      browGeo,
      noseGeo,
      earGeo,
      hairGeo,
      fadeGeo,
      sideburnGeo,
      bandGeo,
      emblemGeo,
      tailGeo
    );

    this.headMesh = new THREE.Mesh(headGeo, this.skinMat);
    this.headMesh.scale.set(0.94, 1.04, 1.0);
    this.headMesh.castShadow = cast;
    this.headGroup.add(this.headMesh);

    this.browL = new THREE.Mesh(browGeo, this.hairMat);
    this.browL.position.set(-0.1, 0.05, -0.315);
    this.browL.rotation.set(-0.08, 0.18, 0.12);
    this.headGroup.add(this.browL);

    this.browR = new THREE.Mesh(browGeo, this.hairMat);
    this.browR.position.set(0.1, 0.05, -0.315);
    this.browR.rotation.set(-0.08, -0.18, -0.12);
    this.headGroup.add(this.browR);

    this.noseBridge = new THREE.Mesh(noseGeo, this.skinMat);
    this.noseBridge.position.set(0, -0.05, -0.325);
    this.noseBridge.rotation.x = 0.24;
    this.headGroup.add(this.noseBridge);

    this.earL = new THREE.Mesh(earGeo, this.skinMat);
    this.earL.position.set(-0.325, -0.03, 0.02);
    this.earL.scale.set(0.42, 1.02, 0.7);
    this.headGroup.add(this.earL);

    this.earR = new THREE.Mesh(earGeo, this.skinMat);
    this.earR.position.set(0.325, -0.03, 0.02);
    this.earR.scale.set(0.42, 1.02, 0.7);
    this.headGroup.add(this.earR);

    this.hairCap = new THREE.Mesh(hairGeo, this.hairMat);
    this.hairCap.position.y = 0.075;
    this.hairCap.scale.set(0.95, 1.05, 1.0);
    this.headGroup.add(this.hairCap);

    this.hairFade = new THREE.Mesh(fadeGeo, this.hairMat);
    this.hairFade.position.set(0, 0.175, 0.01);
    this.hairFade.scale.set(0.94, 1, 0.99);
    this.headGroup.add(this.hairFade);

    this.hairSideL = new THREE.Mesh(sideburnGeo, this.hairMat);
    this.hairSideL.position.set(-0.312, 0.055, -0.04);
    this.headGroup.add(this.hairSideL);

    this.hairSideR = new THREE.Mesh(sideburnGeo, this.hairMat);
    this.hairSideR.position.set(0.312, 0.055, -0.04);
    this.headGroup.add(this.hairSideR);

    this.headbandMesh = new THREE.Mesh(bandGeo, this.headbandMat);
    this.headbandMesh.position.y = 0.14;
    this.headbandMesh.scale.set(0.95, 1, 1.0);
    this.headGroup.add(this.headbandMesh);

    this.headbandEmblem = new THREE.Mesh(emblemGeo, this.shoeMidMat);
    this.headbandEmblem.position.set(0, 0.142, -0.372);
    this.headGroup.add(this.headbandEmblem);

    this.headbandTailL = new THREE.Mesh(tailGeo, this.headbandMat);
    this.headbandTailL.position.set(-0.07, 0.13, 0.355);
    this.headbandTailL.rotation.set(-0.28, -0.24, 0);
    this.headGroup.add(this.headbandTailL);

    this.headbandTailR = new THREE.Mesh(tailGeo, this.headbandMat);
    this.headbandTailR.position.set(0.07, 0.13, 0.355);
    this.headbandTailR.rotation.set(-0.22, 0.26, 0);
    this.headGroup.add(this.headbandTailR);

    // Sports Visor & Protective Pro Goggles (toggled via avatarCustomisation)
    const visorShieldGeo = new THREE.CylinderGeometry(
      0.365,
      0.365,
      0.115,
      20,
      1,
      true,
      Math.PI - 0.86,
      1.72
    );
    const visorFrameGeo = new THREE.CylinderGeometry(
      0.372,
      0.372,
      0.024,
      20,
      1,
      true,
      Math.PI - 0.88,
      1.76
    );
    const goggleRimGeo = new THREE.TorusGeometry(0.086, 0.016, 8, 18);
    const goggleLensGeo = new THREE.CircleGeometry(0.08, 16);
    const goggleBridgeGeo = new THREE.BoxGeometry(0.08, 0.024, 0.024);
    const goggleStrapGeo = new THREE.TorusGeometry(0.354, 0.018, 6, 24);
    goggleStrapGeo.rotateX(Math.PI * 0.5);
    this.geometriesToDispose.push(
      visorShieldGeo,
      visorFrameGeo,
      goggleRimGeo,
      goggleLensGeo,
      goggleBridgeGeo,
      goggleStrapGeo
    );

    const visorShield = new THREE.Mesh(visorShieldGeo, this.visorLensMat);
    visorShield.position.set(0, 0.012, 0);
    const visorTopRim = new THREE.Mesh(visorFrameGeo, this.accentMat);
    visorTopRim.position.set(0, 0.07, 0);
    this.visorGroup.add(visorShield, visorTopRim);
    this.visorGroup.visible = false;
    this.headGroup.add(this.visorGroup);

    const goggleRimL = new THREE.Mesh(goggleRimGeo, this.accentMat);
    goggleRimL.position.set(-0.12, 0.008, -0.342);
    goggleRimL.rotation.y = 0.22;
    const goggleLensL = new THREE.Mesh(goggleLensGeo, this.visorLensMat);
    goggleLensL.position.set(-0.12, 0.008, -0.344);
    goggleLensL.rotation.y = Math.PI + 0.22;

    const goggleRimR = new THREE.Mesh(goggleRimGeo, this.accentMat);
    goggleRimR.position.set(0.12, 0.008, -0.342);
    goggleRimR.rotation.y = -0.22;
    const goggleLensR = new THREE.Mesh(goggleLensGeo, this.visorLensMat);
    goggleLensR.position.set(0.12, 0.008, -0.344);
    goggleLensR.rotation.y = Math.PI - 0.22;

    const goggleBridge = new THREE.Mesh(goggleBridgeGeo, this.accentMat);
    goggleBridge.position.set(0, 0.012, -0.356);
    const goggleStrap = new THREE.Mesh(goggleStrapGeo, this.sleeveMat);
    goggleStrap.position.set(0, 0.01, 0);
    goggleStrap.scale.set(0.95, 1, 1.0);

    this.gogglesGroup.add(
      goggleRimL,
      goggleLensL,
      goggleRimR,
      goggleLensR,
      goggleBridge,
      goggleStrap
    );
    this.gogglesGroup.visible = false;
    this.headGroup.add(this.gogglesGroup);

    this.headGroup.scale.setScalar(1.1);
    this.root.add(this.headGroup);

    // 4. Sculpted Athletic Limb Segments + Tailored Shorts Sleeves + Striped Crew Socks + Shooter Sleeve
    const thighGeo = buildLatheProfile(
      [
        [0.182, -0.5],
        [0.205, -0.2],
        [0.232, 0.12],
        [0.245, 0.38],
        [0.23, 0.5],
      ],
      16
    );
    // Tailored shorts sleeve: top tucked tightly inside pelvis/hip joint (rTop = 0.205), gentle drape to knee (rBot = 0.268)
    const shortsLegPts = [
      [0.268, -0.5],
      [0.258, -0.18],
      [0.24, 0.16],
      [0.205, 0.5],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const shortsLegGeo = new THREE.LatheGeometry(shortsLegPts, 20, -Math.PI * 0.5, Math.PI * 2);
    const shinGeo = buildLatheProfile(
      [
        [0.114, -0.5],
        [0.126, -0.22],
        [0.176, 0.14],
        [0.168, 0.34],
        [0.146, 0.5],
      ],
      16
    );
    const sockGeo = buildLatheProfile(
      [
        [0.126, -0.5],
        [0.134, 0.0],
        [0.146, 0.42],
        [0.15, 0.5],
      ],
      14
    );
    const upperArmGeo = buildLatheProfile(
      [
        [0.128, -0.5],
        [0.152, -0.08],
        [0.172, 0.22],
        [0.178, 0.42],
        [0.154, 0.5],
      ],
      14
    );
    const forearmGeo = buildLatheProfile(
      [
        [0.094, -0.5],
        [0.11, -0.08],
        [0.136, 0.26],
        [0.124, 0.5],
      ],
      14
    );
    const armSleeveUpperGeo = new THREE.CylinderGeometry(0.162, 0.134, 1, 14);
    const armSleeveForeGeo = new THREE.CylinderGeometry(0.14, 0.106, 1, 14);
    const armSleeveBandGeo = new THREE.CylinderGeometry(0.164, 0.16, 0.065, 14);

    const jointGeo = new THREE.SphereGeometry(1, 12, 10);
    const kneeSleeveGeo = new THREE.CylinderGeometry(0.168, 0.154, 0.34, 14);
    const cuffGeo = new THREE.CylinderGeometry(0.112, 0.112, 0.16, 14);
    this.geometriesToDispose.push(
      thighGeo,
      shortsLegGeo,
      shinGeo,
      sockGeo,
      upperArmGeo,
      forearmGeo,
      armSleeveUpperGeo,
      armSleeveForeGeo,
      armSleeveBandGeo,
      jointGeo,
      kneeSleeveGeo,
      cuffGeo
    );

    this.thighL = new THREE.Mesh(thighGeo, this.skinMat);
    this.thighR = new THREE.Mesh(thighGeo, this.skinMat);
    this.shortsLegL = new THREE.Mesh(shortsLegGeo, this.shortsMeshMat);
    this.shortsLegR = new THREE.Mesh(shortsLegGeo, this.shortsMeshMat);
    this.shinL = new THREE.Mesh(shinGeo, this.skinMat);
    this.shinR = new THREE.Mesh(shinGeo, this.skinMat);
    this.sockL = new THREE.Mesh(sockGeo, this.sockMat);
    this.sockR = new THREE.Mesh(sockGeo, this.sockMat);

    this.upperArmL = new THREE.Mesh(upperArmGeo, this.skinMat);
    this.upperArmR = new THREE.Mesh(upperArmGeo, this.skinMat);
    this.forearmL = new THREE.Mesh(forearmGeo, this.skinMat);
    this.forearmR = new THREE.Mesh(forearmGeo, this.skinMat);

    this.sleeveUpperR = new THREE.Mesh(armSleeveUpperGeo, this.sleeveMat);
    this.sleeveForeR = new THREE.Mesh(armSleeveForeGeo, this.sleeveMat);
    this.sleeveBandR = new THREE.Mesh(armSleeveBandGeo, this.accentMat);

    for (const m of [
      this.thighL,
      this.thighR,
      this.shortsLegL,
      this.shortsLegR,
      this.shinL,
      this.shinR,
      this.sockL,
      this.sockR,
      this.upperArmL,
      this.upperArmR,
      this.forearmL,
      this.forearmR,
      this.sleeveUpperR,
      this.sleeveForeR,
      this.sleeveBandR,
    ]) {
      m.castShadow = cast;
      this.root.add(m);
    }

    this.hipJointL = new THREE.Mesh(jointGeo, this.shortsMat);
    this.hipJointR = new THREE.Mesh(jointGeo, this.shortsMat);
    this.hipJointL.scale.setScalar(0.235);
    this.hipJointR.scale.setScalar(0.235);

    this.kneeSleeveL = new THREE.Mesh(kneeSleeveGeo, this.sleeveMat);
    this.kneeSleeveR = new THREE.Mesh(kneeSleeveGeo, this.sleeveMat);

    this.shoulderJointL = new THREE.Mesh(jointGeo, this.teeClothMat);
    this.shoulderJointR = new THREE.Mesh(jointGeo, this.teeClothMat);
    this.shoulderJointL.scale.set(0.198, 0.224, 0.198);
    this.shoulderJointR.scale.set(0.198, 0.224, 0.198);

    this.elbowJointL = new THREE.Mesh(jointGeo, this.skinMat);
    this.elbowJointR = new THREE.Mesh(jointGeo, this.sleeveMat);
    this.elbowJointL.scale.setScalar(0.128);
    this.elbowJointR.scale.setScalar(0.136);

    this.wristBandL = new THREE.Mesh(cuffGeo, this.accentMat);
    this.wristBandR = new THREE.Mesh(cuffGeo, this.accentMat);

    for (const m of [
      this.hipJointL,
      this.hipJointR,
      this.kneeSleeveL,
      this.kneeSleeveR,
      this.shoulderJointL,
      this.shoulderJointR,
      this.elbowJointL,
      this.elbowJointR,
      this.wristBandL,
      this.wristBandR,
    ]) {
      m.castShadow = cast;
      this.root.add(m);
    }

    // 5. Articulated 5-Fingered Hands + Wrist Cock & Gooseneck Follow-Through Snap
    const palmGeo = new THREE.BoxGeometry(0.17, 0.068, 0.17);
    const thumbGeo = new THREE.BoxGeometry(0.044, 0.048, 0.13);
    const fingerGeo = new THREE.CylinderGeometry(0.017, 0.014, 0.145, 6);
    fingerGeo.rotateX(Math.PI * 0.5);
    fingerGeo.translate(0, 0, -0.072);
    this.geometriesToDispose.push(palmGeo, thumbGeo, fingerGeo);

    const buildHand = (sideSign: -1 | 1): { group: THREE.Group; fingers: THREE.Group } => {
      const group = new THREE.Group();
      const palm = new THREE.Mesh(palmGeo, this.skinMat);
      palm.castShadow = cast;
      group.add(palm);

      const thumb = new THREE.Mesh(thumbGeo, this.skinMat);
      thumb.position.set(-sideSign * 0.095, -0.01, -0.045);
      thumb.rotation.y = sideSign * 0.52;
      group.add(thumb);

      const fingers = new THREE.Group();
      fingers.position.set(0, 0.005, -0.08);
      const offsets = [-0.056, -0.018, 0.02, 0.056];
      const lengths = [0.92, 1.04, 1.0, 0.84];
      for (let i = 0; i < 4; i++) {
        const fMesh = new THREE.Mesh(fingerGeo, this.skinMat);
        fMesh.position.set(offsets[i], 0, 0);
        fMesh.rotation.y = -offsets[i] * 1.4;
        fMesh.scale.set(1, 1, lengths[i]);
        fingers.add(fMesh);
      }
      group.add(fingers);
      return { group, fingers };
    };

    const builtHandL = buildHand(-1);
    const builtHandR = buildHand(1);
    this.handL = builtHandL.group;
    this.fingersL = builtHandL.fingers;
    this.handR = builtHandR.group;
    this.fingersR = builtHandR.fingers;
    this.root.add(this.handL, this.handR);

    // 6. Sculpted Composite Basketball Sneakers (Curved Vamp, Toe Cap, High Collar, Heel Counter, Midsole, Outsole)
    const vampGeo = new THREE.BoxGeometry(0.26, 0.15, 0.42);
    const toeCapGeo = new THREE.SphereGeometry(0.135, 14, 10);
    const shoeCollarGeo = new THREE.CylinderGeometry(0.132, 0.148, 0.17, 14);
    const tongueGeo = new THREE.BoxGeometry(0.15, 0.13, 0.06);
    const heelCounterGeo = new THREE.BoxGeometry(0.275, 0.14, 0.13);
    const sideStripeGeo = new THREE.BoxGeometry(0.28, 0.042, 0.28);
    const midShoeGeo = new THREE.BoxGeometry(0.295, 0.075, 0.58);
    const soleShoeGeo = new THREE.BoxGeometry(0.305, 0.042, 0.6);
    this.geometriesToDispose.push(
      vampGeo,
      toeCapGeo,
      shoeCollarGeo,
      tongueGeo,
      heelCounterGeo,
      sideStripeGeo,
      midShoeGeo,
      soleShoeGeo
    );

    const buildSneaker = () => {
      const g = new THREE.Group();
      const vamp = new THREE.Mesh(vampGeo, this.shoeUpperMat);
      vamp.position.set(0, 0.04, -0.14);
      vamp.castShadow = cast;

      const toeCap = new THREE.Mesh(toeCapGeo, this.shoeUpperMat);
      toeCap.position.set(0, 0.015, -0.35);
      toeCap.scale.set(0.98, 0.68, 1.18);
      toeCap.castShadow = cast;

      const collar = new THREE.Mesh(shoeCollarGeo, this.shoeUpperMat);
      collar.position.set(0, 0.14, 0.02);
      collar.castShadow = cast;

      const tongue = new THREE.Mesh(tongueGeo, this.shoeMidMat);
      tongue.position.set(0, 0.18, -0.09);
      tongue.rotation.x = 0.25;

      const heelCounter = new THREE.Mesh(heelCounterGeo, this.accentMat);
      heelCounter.position.set(0, 0.055, 0.04);

      const stripe = new THREE.Mesh(sideStripeGeo, this.accentMat);
      stripe.position.set(0, 0.04, -0.16);
      stripe.rotation.x = -0.09;

      const mid = new THREE.Mesh(midShoeGeo, this.shoeMidMat);
      mid.position.set(0, -0.04, -0.18);
      mid.castShadow = cast;

      const sole = new THREE.Mesh(soleShoeGeo, this.shoeSoleMat);
      sole.position.set(0, -0.095, -0.18);

      g.add(vamp, toeCap, collar, tongue, heelCounter, stripe, mid, sole);
      return g;
    };

    this.shoeGroupL = buildSneaker();
    this.shoeGroupR = buildSneaker();
    this.root.add(this.shoeGroupL, this.shoeGroupR);

    // 7. Held / Dribbling 3D Basketball + Shadow + Bounce Ripple
    const ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 24, 20);
    const shadowPlaneGeo = new THREE.PlaneGeometry(1, 1);
    shadowPlaneGeo.rotateX(-Math.PI * 0.5);
    const rippleGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    rippleGeo.rotateX(-Math.PI * 0.5);
    const auraGeo = new THREE.RingGeometry(0.86, 1.02, 32);
    auraGeo.rotateX(-Math.PI * 0.5);
    this.geometriesToDispose.push(ballGeo, shadowPlaneGeo, rippleGeo, auraGeo);

    this.ballMesh = new THREE.Mesh(ballGeo, this.ballMat);
    this.ballMesh.castShadow = cast;
    this.ballGroup.add(this.ballMesh);
    this.root.add(this.ballGroup);

    const shadowTex = getContactShadowTexture();
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: this.isGhost ? 0.34 : 0.52,
      depthWrite: false,
    });
    const ballShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.materialsToDispose.push(contactShadowMat, ballShadowMat);

    this.contactShadow = new THREE.Mesh(shadowPlaneGeo, contactShadowMat);
    this.root.add(this.contactShadow);

    this.ballShadow = new THREE.Mesh(shadowPlaneGeo, ballShadowMat);
    this.root.add(this.ballShadow);

    this.auraRing = new THREE.Mesh(auraGeo, this.auraMat);
    this.auraRing.visible = false;
    this.root.add(this.auraRing);

    this.rippleRing = new THREE.Mesh(rippleGeo, this.rippleMat);
    this.rippleRing.visible = false;
    this.root.add(this.rippleRing);

    this.ballDribbleRipple = new THREE.Mesh(rippleGeo, this.dribbleRippleMat);
    this.ballDribbleRipple.visible = false;
    this.root.add(this.ballDribbleRipple);

    // 8. Sprint speed streaks
    const streakGeo = new THREE.BoxGeometry(0.035, 0.035, 1);
    this.geometriesToDispose.push(streakGeo);
    for (let i = 0; i < 3; i++) {
      const sMesh = new THREE.Mesh(streakGeo, this.streakMat);
      sMesh.visible = false;
      this.speedStreaks.push(sMesh);
      this.root.add(sMesh);
    }

    // 9. Ghost rising wisps
    const wispGeo = new THREE.SphereGeometry(0.08, 8, 8);
    this.geometriesToDispose.push(wispGeo);
    for (let i = 0; i < 8; i++) {
      const wMesh = new THREE.Mesh(wispGeo, this.wispMat);
      wMesh.visible = false;
      this.ghostWisps.push(wMesh);
      this.root.add(wMesh);
    }

    // 10. 5+ Streak orbiting particle flares (pooled core orbs + elongated comet tails)
    const flareOrbGeo = new THREE.SphereGeometry(0.11, 8, 8);
    const flareTailGeo = new THREE.SphereGeometry(0.085, 8, 6);
    this.geometriesToDispose.push(flareOrbGeo, flareTailGeo);
    for (let i = 0; i < 10; i++) {
      const orb = new THREE.Mesh(flareOrbGeo, this.flareCoreMat);
      orb.visible = false;
      this.flareOrbs.push(orb);
      this.root.add(orb);

      const tail = new THREE.Mesh(flareTailGeo, this.flareTailMat);
      tail.visible = false;
      this.flareTails.push(tail);
      this.root.add(tail);
    }

    // 11. Dynamic streak heat-signature shimmer shells & rising thermal plume shroud
    const heatPlumeGeo = new THREE.CylinderGeometry(0.92, 1.32, 4.4, 28, 12, true);
    this.geometriesToDispose.push(heatPlumeGeo);

    this.heatPelvisShell = new THREE.Mesh(pelvisGeo, this.heatShimmerMat);
    this.heatPelvisShell.visible = false;
    this.root.add(this.heatPelvisShell);

    this.heatTorsoShell = new THREE.Mesh(chestGeo, this.heatShimmerMat);
    this.heatTorsoShell.scale.set(1.22, 1.06, 0.86);
    this.heatTorsoShell.visible = false;
    this.torsoGroup.add(this.heatTorsoShell);

    this.heatHeadShell = new THREE.Mesh(headGeo, this.heatShimmerMat);
    this.heatHeadShell.scale.set(1.09, 1.16, 1.14);
    this.heatHeadShell.visible = false;
    this.headGroup.add(this.heatHeadShell);

    this.heatPlumeMesh = new THREE.Mesh(heatPlumeGeo, this.heatPlumeMat);
    this.heatPlumeMesh.visible = false;
    this.root.add(this.heatPlumeMesh);
  }

  public update(params: ThreeAthleteParams): void {
    const {
      pos,
      z: sz,
      facing,
      runPhase = 0,
      runBlend,
      isMoving,
      isDribbling = false,
      dribbleBlend,
      gatherAmount,
      followThroughAmount: ft,
      landingSquat = 0,
      ballPickupBlend = 0,
      isHoldingShot,
      meterValue,
      streak,
      clockTime,
      accentColor,
      heldBall,
      ballSkin = 'classic_leather',
      celebrationPose = null,
      celebrationProgress = 0,
      celebrationStrength = 0,
      avatarCustomisation,
      shooterName,
    } = params;

    const jerseyNum = (avatarCustomisation?.jerseyNumber || '3').replace(/\D/g, '').slice(0, 2) || '3';
    const rawName =
      avatarCustomisation?.jerseyName?.trim() ||
      shooterName?.trim() ||
      (this.isGhost ? 'RIVAL' : 'METRO');
    const jerseyName =
      rawName
        .replace(/^@/, '')
        .toUpperCase()
        .replace(/[^A-Z0-9 _.-]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 14) || (this.isGhost ? 'RIVAL' : 'METRO');

    if (
      accentColor !== this.lastAccentHex ||
      jerseyNum !== this.lastJerseyNum ||
      jerseyName !== this.lastJerseyName
    ) {
      this.lastAccentHex = accentColor;
      this.lastJerseyNum = jerseyNum;
      this.lastJerseyName = jerseyName;
      this.accentMat.color.set(accentColor);
      this.accentMat.emissive.set(accentColor);
      this.headbandMat.color.set(accentColor);
      this.headbandMat.emissive.set(accentColor);
      this.shoeSoleMat.color.set(accentColor);
      this.shoeSoleMat.emissive.set(accentColor);
      this.visorLensMat.emissive.set(accentColor);
      this.jerseyMat.map = getJerseyTexture(
        accentColor,
        this.isGhost,
        this.maxAniso,
        jerseyNum,
        jerseyName
      );
      this.jerseyMat.needsUpdate = true;
      this.shortsMeshMat.map = getShortsTexture(accentColor, this.isGhost, this.maxAniso);
      this.shortsMeshMat.needsUpdate = true;
      this.sockMat.map = getSockTexture(accentColor, this.isGhost, this.maxAniso);
      this.sockMat.needsUpdate = true;
    }

    const sx = pos.x;
    const sy = pos.y;

    const rawFx = facing ? facing.x : -sx;
    const rawFy = facing ? facing.y : -sy;
    const len = Math.hypot(rawFx, rawFy) || 1;
    const fx = rawFx / len;
    const fy = rawFy / len;
    const rx = fy;
    const ry = -fx;

    const runMix = isMoving
      ? Math.max(0.18, Math.min(1, runBlend ?? 1))
      : Math.max(0, Math.min(1, runBlend ?? 0));
    const isSprinting = runMix > 0.04;

    // Smooth lateral curve lean when turning along the 3-point perimeter arc
    const crossTurn = this.prevFacingX * fy - this.prevFacingY * fx;
    this.prevFacingX = fx;
    this.prevFacingY = fy;
    const targetBank = isSprinting ? Math.max(-0.28, Math.min(0.28, -crossTurn * 4.5)) * runMix : 0;
    this.smoothedTurnLean += (targetBank - this.smoothedTurnLean) * 0.22;

    const celebProgress = Math.max(0, Math.min(1, celebrationProgress));
    const celebEnv =
      celebProgress < 0.16
        ? celebProgress / 0.16
        : celebProgress > 0.8
          ? (1 - celebProgress) / 0.2
          : 1;
    const celebSmooth = celebEnv * celebEnv * (3 - 2 * celebEnv);
    const celebWeight =
      celebrationPose && !isHoldingShot && ft <= 0.08 && sz <= 0.12
        ? Math.max(0, Math.min(1, celebrationStrength * celebSmooth))
        : 0;
    const activeCelebration = celebWeight > 0.04 ? celebrationPose : null;

    const effectiveDribbling = isDribbling && celebWeight < 0.28;
    const dribbleWeight = effectiveDribbling
      ? Math.max(0.28, Math.min(1, (dribbleBlend ?? 1) * (1 - celebWeight)))
      : 0;

    const dribbleMotion = computeDribbleMotion(
      clockTime,
      streak,
      effectiveDribbling,
      dribbleWeight
    );
    const dribbleTier = dribbleMotion.tier;
    const dribblePhase = dribbleMotion.phase;
    const dribbleBounce = dribbleMotion.bounce;
    const dribbleLat = dribbleMotion.lat;
    const dribbleFwd = dribbleMotion.fwd;
    const dribblePeakZ = dribbleMotion.peakZ;
    const dribbleStartSide = dribbleMotion.startSide;
    const dribbleEndSide = dribbleMotion.endSide;
    const dribbleLatVel = dribbleMotion.latVel;
    const dribbleTweenAmt = dribbleMotion.tweenAmt;
    const dribbleScissorDir = dribbleMotion.scissorDir;
    const dribbleKneeDip = dribbleMotion.kneeDip;
    const dribbleHipGroove = effectiveDribbling ? dribbleMotion.hipGrooveZ : 0;
    const dribbleFootRock = effectiveDribbling ? dribbleMotion.footRock : 0;
    const dribbleWeightShift = dribbleMotion.weightShift;

    const activePhase = isSprinting ? runPhase : 0;
    const contraDrive = isSprinting ? Math.cos(activePhase - 0.14) : 0;
    const strideFloat = isSprinting ? Math.cos(activePhase * 2 + 0.65) : 0;
    const runBounce = isSprinting ? runMix * (0.09 + strideFloat * 0.21) : 0;

    // 4-phase jump-shot kinematics
    const clampedGather = Math.max(0, Math.min(1, gatherAmount));
    const gatherEase = clampedGather * clampedGather * (3 - 2 * clampedGather);
    const shotDipWave = isHoldingShot
      ? Math.sin(Math.min(1, meterValue / 0.42) * Math.PI)
      : 0;
    const shotRiseProgress = isHoldingShot
      ? 1 - Math.pow(1 - Math.max(0, Math.min(1, (meterValue - 0.14) / 0.56)), 2.2)
      : ft > 0
        ? 1
        : 0;
    const preJumpLift =
      !isSprinting && sz <= 0.06 && isHoldingShot && meterValue > 0.56
        ? Math.min(0.28, ((meterValue - 0.56) / 0.2) * 0.28)
        : 0;
    const landBounce =
      landingSquat > 0 ? Math.sin(Math.min(1, landingSquat) * Math.PI * 0.5) : 0;

    const shootCrouch = isHoldingShot
      ? Math.max(gatherEase * 0.28, shotDipWave * 0.78 * (1 - shotRiseProgress * 0.72))
      : landBounce * 0.72 + ballPickupBlend * 0.34;
    const crouch = isSprinting
      ? (0.26 + Math.max(0, -strideFloat) * 0.09) * runMix + shootCrouch * (1 - runMix)
      : Math.max(shootCrouch, dribbleKneeDip);
    const breath = isSprinting || sz > 0.1 || effectiveDribbling ? 0 : Math.sin(clockTime * 2.8) * 0.04;
    const jumpKick = sz > 0.08 ? Math.min(0.64, sz * 0.46) : 0;
    const jumpSwayFwd = sz > 0.08 ? Math.min(0.28, sz * 0.18) : 0;
    const heelLift =
      !isSprinting && sz <= 0.06 && isHoldingShot && meterValue > 0.24
        ? Math.min(0.58, ((meterValue - 0.24) / 0.36) * 0.58)
        : 0;
    const shootTorque = isHoldingShot
      ? 0.15 + shotRiseProgress * 0.18
      : ft > 0
        ? 0.26 * Math.min(1, ft * 1.85)
        : effectiveDribbling
          ? (dribbleMotion.isCrossoverBeat || dribbleTier >= 1
              ? dribbleLat * (0.18 + dribbleTweenAmt * 0.08)
              : 0.1 + (1 - dribbleBounce) * 0.08) * dribbleWeight
          : 0;

    // Ground Contact Shadow & Streak / Ghost Floor Rings
    const airFactor = Math.max(
      0.45,
      1 - (sz + preJumpLift + Math.max(0, runBounce) * 0.45) * 0.22
    );
    const shadowScale = 2.35 * airFactor;
    this.contactShadow.position.set(sx, 0.02, -sy);
    this.contactShadow.scale.set(shadowScale, 1, shadowScale);

    const ghostAuraPower = this.isGhost ? Math.min(1, streak / 9) : 0;
    const ghostColorHex =
      streak >= 9
        ? '#FDE047'
        : streak >= 6
          ? '#FBBF24'
          : streak >= 3
            ? '#F59E0B'
            : '#60A5FA';

    if (this.isGhost) {
      const pulseSpeed = 3.2 + Math.min(streak, 10) * 0.75;
      const pulse = 0.72 + 0.28 * Math.sin(clockTime * pulseSpeed);
      const baseRadius = (1.3 + ghostAuraPower * 0.8) * airFactor;
      this.auraRing.visible = true;
      this.auraRing.position.set(sx, 0.026, -sy);
      this.auraRing.scale.set(baseRadius, 1, baseRadius);
      this.auraMat.color.set(ghostColorHex);
      this.auraMat.opacity = (0.28 + ghostAuraPower * 0.52) * pulse;

      if (streak >= 2) {
        const wave = (clockTime * (1.1 + ghostAuraPower * 0.9)) % 1;
        const rRadius = baseRadius + wave * (0.5 + ghostAuraPower * 0.7);
        this.rippleRing.visible = true;
        this.rippleRing.position.set(sx, 0.028, -sy);
        this.rippleRing.scale.set(rRadius, 1, rRadius);
        this.rippleMat.color.set(ghostColorHex);
        this.rippleMat.opacity = (1 - wave) * (0.3 + ghostAuraPower * 0.48);
      } else {
        this.rippleRing.visible = false;
      }

      const activeWisps = streak >= 2 ? Math.min(this.ghostWisps.length, 3 + streak) : 0;
      for (let i = 0; i < this.ghostWisps.length; i++) {
        const wm = this.ghostWisps[i];
        if (i >= activeWisps) {
          wm.visible = false;
          continue;
        }
        wm.visible = true;
        const wPhase = (clockTime * (0.9 + ghostAuraPower * 1.1) + i / activeWisps) % 1;
        const angle = i * 2.39996 + clockTime * 1.8;
        const spread = (0.62 + ghostAuraPower * 0.6) * (1 - wPhase * 0.35);
        wm.position.set(
          sx + Math.cos(angle) * spread,
          0.4 + wPhase * (4.5 + ghostAuraPower * 2.5),
          -sy + Math.sin(angle) * spread
        );
        const ws = Math.max(0.4, (1 - wPhase) * (0.9 + ghostAuraPower * 0.6));
        wm.scale.setScalar(ws);
      }
      this.wispMat.color.set(ghostColorHex);
      this.wispMat.opacity = 0.45 + ghostAuraPower * 0.4;
    } else if (streak >= 1) {
      const heatPower = Math.min(1, streak / 12);
      const pulse = 0.72 + 0.28 * Math.sin(clockTime * (5.2 + heatPower * 6.5));
      const streakRadius = (1.35 + heatPower * 0.65) * airFactor;
      sampleHeatColor(heatPower, _heatTmp);
      this.auraRing.visible = true;
      this.auraRing.position.set(sx, 0.026, -sy);
      this.auraRing.scale.set(streakRadius, 1, streakRadius);
      this.auraMat.color.copy(_heatTmp);
      this.auraMat.opacity = (0.16 + heatPower * 0.66) * pulse;
      this.rippleRing.visible = false;
    } else {
      this.auraRing.visible = false;
      this.rippleRing.visible = false;
    }

    // Dynamic Heat Signature Shimmer on shooter body & thermal envelope (faint orange -> brilliant white)
    if (!this.isGhost && streak >= 1) {
      const heatPower = Math.min(1, streak / 12);
      const shimmerWave =
        0.78 +
        0.22 * Math.sin(clockTime * (6.0 + heatPower * 11.0)) * Math.cos(clockTime * 3.7);
      sampleHeatColor(heatPower, this.heatShimmerMat.uniforms.uColorEdge.value as THREE.Color);
      sampleHeatColor(
        Math.min(1, heatPower + 0.18),
        this.heatShimmerMat.uniforms.uColorCore.value as THREE.Color
      );
      this.heatShimmerMat.uniforms.uTime.value = clockTime;
      this.heatShimmerMat.uniforms.uHeat.value = heatPower;

      (this.heatPlumeMat.uniforms.uColorEdge.value as THREE.Color).copy(
        this.heatShimmerMat.uniforms.uColorEdge.value as THREE.Color
      );
      (this.heatPlumeMat.uniforms.uColorCore.value as THREE.Color).copy(
        this.heatShimmerMat.uniforms.uColorCore.value as THREE.Color
      );
      this.heatPlumeMat.uniforms.uTime.value = clockTime;
      this.heatPlumeMat.uniforms.uHeat.value = heatPower;

      this.heatPelvisShell.visible = true;
      this.heatTorsoShell.visible = true;
      this.heatHeadShell.visible = true;
      this.heatPlumeMesh.visible = true;

      const plumeScale = 0.94 + heatPower * 0.24 + Math.sin(clockTime * 5.8) * 0.03;
      this.heatPlumeMesh.position.set(sx, sz + 3.55, -sy);
      this.heatPlumeMesh.scale.set(plumeScale, 0.92 + heatPower * 0.22, plumeScale);
      this.heatPlumeMesh.rotation.y = clockTime * (0.55 + heatPower * 0.85);

      const shellExpand = 1.0 + heatPower * 0.07 + Math.sin(clockTime * 8.0) * 0.015;
      this.heatTorsoShell.scale.set(1.2 * shellExpand, 1.05 * shellExpand, 0.85 * shellExpand);
      this.heatHeadShell.scale.set(1.08 * shellExpand, 1.15 * shellExpand, 1.13 * shellExpand);

      // Subtle thermal emissive shimmer on the jersey/shorts/sleeves/skin scaling with streak
      const clothEmissive = (0.04 + Math.pow(heatPower, 1.15) * 0.68) * shimmerWave;
      const skinEmissive = (0.02 + Math.pow(heatPower, 1.3) * 0.36) * shimmerWave;
      const heatTint = this.heatShimmerMat.uniforms.uColorCore.value as THREE.Color;

      this.jerseyMat.emissive.copy(heatTint);
      this.jerseyMat.emissiveIntensity = clothEmissive;
      this.teeClothMat.emissive.copy(heatTint);
      this.teeClothMat.emissiveIntensity = clothEmissive;
      this.shortsMat.emissive.copy(heatTint);
      this.shortsMat.emissiveIntensity = clothEmissive * 0.72;
      this.shortsMeshMat.emissive.copy(heatTint);
      this.shortsMeshMat.emissiveIntensity = clothEmissive * 0.72;
      this.sleeveMat.emissive.copy(heatTint);
      this.sleeveMat.emissiveIntensity = clothEmissive * 0.85;
      this.skinMat.emissive.copy(heatTint);
      this.skinMat.emissiveIntensity = skinEmissive;

      if (heatPower > 0.65) {
        const whiteShift = (heatPower - 0.65) / 0.35;
        _heatTmp.set(this.lastAccentHex).lerp(_heatStop4, whiteShift * 0.75);
        this.accentMat.emissive.copy(_heatTmp);
        this.accentMat.emissiveIntensity = 0.26 + whiteShift * 0.55 * shimmerWave;
        this.headbandMat.emissive.copy(_heatTmp);
        this.headbandMat.emissiveIntensity = 0.34 + whiteShift * 0.58 * shimmerWave;
      } else {
        this.accentMat.emissive.set(this.lastAccentHex);
        this.accentMat.emissiveIntensity = 0.26;
        this.headbandMat.emissive.set(this.lastAccentHex);
        this.headbandMat.emissiveIntensity = 0.34;
      }
    } else {
      this.heatPelvisShell.visible = false;
      this.heatTorsoShell.visible = false;
      this.heatHeadShell.visible = false;
      this.heatPlumeMesh.visible = false;
      if (!this.isGhost) {
        this.jerseyMat.emissive.setHex(0x000000);
        this.jerseyMat.emissiveIntensity = 0;
        this.teeClothMat.emissive.setHex(0x000000);
        this.teeClothMat.emissiveIntensity = 0;
        this.shortsMat.emissive.setHex(0x000000);
        this.shortsMat.emissiveIntensity = 0;
        this.shortsMeshMat.emissive.setHex(0x000000);
        this.shortsMeshMat.emissiveIntensity = 0;
        this.sleeveMat.emissive.setHex(0x000000);
        this.sleeveMat.emissiveIntensity = 0;
        this.skinMat.emissive.setHex(0x000000);
        this.skinMat.emissiveIntensity = 0;
        this.accentMat.emissive.set(this.lastAccentHex);
        this.accentMat.emissiveIntensity = 0.26;
        this.headbandMat.emissive.set(this.lastAccentHex);
        this.headbandMat.emissiveIntensity = 0.34;
      }
    }

    // Orbiting particle effect flare for streaks of 5+ shots (high-performance mode)
    if (!this.isGhost && streak >= 5) {
      const flareIntensity = Math.min(1, (streak - 5) / 6);
      const orbitCenterY = sz + 3.45;
      this.flareCoreMat.color.set(streak >= 9 ? '#FFFBEB' : '#FEF08A');
      this.flareCoreMat.opacity = 0.85 + flareIntensity * 0.15;
      this.flareTailMat.color.set(streak >= 9 ? '#FBBF24' : streak >= 7 ? '#F59E0B' : '#FB923C');
      this.flareTailMat.opacity = 0.58 + flareIntensity * 0.24;

      const count = this.flareOrbs.length;
      for (let i = 0; i < count; i++) {
        const orb = this.flareOrbs[i];
        const tail = this.flareTails[i];
        const ring = i % 2;
        const slot = Math.floor(i / 2);
        const slotFrac = (slot / 5) * Math.PI * 2;
        const dirSign = ring === 0 ? 1 : -1;
        const omega = dirSign * ((ring === 0 ? 3.8 : 3.2) + flareIntensity * 1.65);
        const angle = slotFrac + clockTime * omega;
        const baseRad = (ring === 0 ? 1.56 : 1.82) + 0.14 * Math.sin(clockTime * 3.6 + i * 1.3);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const tiltHeight = ring === 0 ? 0.68 * sinA : -0.78 * cosA;
        const bob = Math.sin(clockTime * 4.5 + i * 1.7) * 0.22;

        const px = sx + cosA * baseRad;
        const py = orbitCenterY + (ring === 0 ? 0.18 : -0.15) + tiltHeight + bob;
        const pz = -sy + sinA * baseRad;

        // Orbital tangent direction (derivative w.r.t. angle scaled by dirSign)
        const tx = -sinA * baseRad * omega;
        const ty = (ring === 0 ? 0.68 * cosA : 0.78 * sinA) * omega;
        const tz = cosA * baseRad * omega;
        _vDir.set(tx, ty, tz);
        const tLen = _vDir.length();
        if (tLen > 0.0001) {
          _vDir.divideScalar(tLen);
        } else {
          _vDir.set(1, 0, 0);
        }

        const pulseScale = 0.78 + 0.36 * Math.sin(clockTime * 9.5 + i * 2.1) + flareIntensity * 0.26;
        orb.visible = true;
        orb.position.set(px, py, pz);
        orb.scale.setScalar(pulseScale);

        const tailLen = 2.6 + flareIntensity * 1.5;
        tail.visible = true;
        tail.position.set(
          px - _vDir.x * 0.22,
          py - _vDir.y * 0.22,
          pz - _vDir.z * 0.22
        );
        tail.quaternion.setFromUnitVectors(_upY, _vDir);
        tail.scale.set(0.72 * pulseScale, tailLen * pulseScale, 0.72 * pulseScale);
      }
    } else {
      for (let i = 0; i < this.flareOrbs.length; i++) {
        this.flareOrbs[i].visible = false;
        this.flareTails[i].visible = false;
      }
    }

    // World joint positions (2-bone biomechanical leg & arm IK)
    const hipSway = isSprinting
      ? -contraDrive * 0.11 * runMix + this.smoothedTurnLean * 0.55
      : dribbleWeightShift;
    const bodyZ = sz + preJumpLift + runBounce;
    const hipWorld: Vec3 = {
      x: sx + rx * hipSway + fx * (crouch * 0.05 + runMix * 0.1 + jumpSwayFwd - jumpKick * 0.16),
      y: sy + ry * hipSway + fy * (crouch * 0.05 + runMix * 0.1 + jumpSwayFwd - jumpKick * 0.16),
      z: bodyZ + 3.24 - crouch * 0.62 + dribbleHipGroove + breath * 0.3 + heelLift * 0.68,
    };

    const THIGH_LEN = 1.67;
    const SHIN_LEN = 1.65;

    const computeRunLeg = (legPhase: number, sideSign: -1 | 1, idleLead: number) => {
      const hipSocket: Vec3 = {
        x: hipWorld.x + rx * (0.29 * sideSign),
        y: hipWorld.y + ry * (0.29 * sideSign),
        z: hipWorld.z - 0.07,
      };
      const kneePole: Vec3 = {
        x: fx + rx * ((isSprinting ? 0.14 : 0.16 + dribbleTweenAmt * 0.22) * sideSign),
        y: fy + ry * ((isSprinting ? 0.14 : 0.16 + dribbleTweenAmt * 0.22) * sideSign),
        z: isSprinting ? 0.56 * runMix + 0.24 * (1 - runMix) : 0.28 + dribbleTweenAmt * 0.08,
      };

      if (!isSprinting) {
        const shooterStagger =
          isHoldingShot || ft > 0 ? (sideSign > 0 ? 0.24 : -0.1) : 0;
        const dribbleStanceLat = effectiveDribbling
          ? (0.09 + dribbleTweenAmt * 0.24) * dribbleWeight
          : 0;
        const celebStanceLat = activeCelebration ? 0.14 * celebWeight : 0;
        const dribbleFootShift = effectiveDribbling
          ? dribbleWeightShift * 0.34 * sideSign
          : 0;
        // Split-scissor stance during tween cross: receiving leg steps forward (+0.38), pushing leg drops back (-0.64)
        const tweenScissorTarget = sideSign * dribbleScissorDir * 0.5 - 0.13 * dribbleTweenAmt;
        const baseLead =
          idleLead * (1 - dribbleTweenAmt) + tweenScissorTarget * dribbleTweenAmt;
        const sideLead =
          baseLead +
          shooterStagger +
          dribbleFootShift +
          jumpSwayFwd +
          jumpKick * (sideSign > 0 ? 1.15 : 0.65);

        // Heel-to-toe rhythmic rock for fluid dribble weight transfer
        const rockBias = effectiveDribbling
          ? dribbleFootRock * sideSign * (0.045 + dribbleTweenAmt * 0.05) * dribbleWeight
          : 0;
        const heelRockLift = Math.max(0, rockBias);
        const toeRockLift = Math.max(0, -rockBias) * 0.65;

        const ankleTarget: Vec3 = {
          x: sx + rx * ((0.44 + dribbleStanceLat + celebStanceLat) * sideSign) + fx * sideLead,
          y: sy + ry * ((0.44 + dribbleStanceLat + celebStanceLat) * sideSign) + fy * sideLead,
          z: Math.max(
            0.22,
            sz +
              preJumpLift * 0.85 +
              0.24 +
              heelRockLift +
              heelLift * (sideSign > 0 ? 0.96 : 0.8) -
              sz * (sideSign > 0 ? 0.18 : 0.11)
          ),
        };
        const solved = solveTwoBoneLimb(hipSocket, ankleTarget, THIGH_LEN, SHIN_LEN, kneePole);
        const toeDrop = sz > 0.1 ? Math.min(0.34, sz * 0.3) : 0;
        const toeWorld: Vec3 = {
          x: solved.end.x + fx * 0.52,
          y: solved.end.y + fy * 0.52,
          z: Math.max(
            0.04,
            solved.end.z - 0.18 - heelRockLift * 0.7 + toeRockLift - heelLift * 0.78 - toeDrop
          ),
        };
        return { hipSocket, kneeWorld: solved.mid, ankleWorld: solved.end, toeWorld };
      }

      // Upgraded 2-phase sprint gait (stance roll + explosive toe-off + high knee swing)
      const u = (((legPhase / (Math.PI * 2)) % 1) + 1) % 1;
      let footFwd = 0;
      let ankleZ = 0.24;
      let toeOffsetZ = -0.19;
      let toeOffsetFwd = 0.52;

      if (u < 0.39) {
        const st = u / 0.39;
        footFwd = 1.38 - st * 2.82;
        if (st < 0.18) {
          // Crisp heel strike dorsiflexion
          const strike = 1 - st / 0.18;
          ankleZ = 0.24 + strike * 0.12;
          toeOffsetZ = -0.17 + strike * 0.22;
        } else if (st > 0.52) {
          // Strong plantarflexion push-off
          const push = (st - 0.52) / 0.48;
          const pushEase = push * push;
          ankleZ = 0.24 + pushEase * 0.56;
          toeOffsetZ = -0.19 - pushEase * 0.31;
          toeOffsetFwd = 0.52 - pushEase * 0.2;
        }
      } else {
        const sw = (u - 0.39) / 0.61;
        if (sw < 0.32) {
          // Heel kick recovery under glutes
          const k = sw / 0.32;
          const smoothK = k * k * (3 - 2 * k);
          footFwd = -1.44 + smoothK * 0.64;
          ankleZ = 0.8 + Math.sin(k * Math.PI * 0.5) * 1.32;
          toeOffsetZ = -0.4;
          toeOffsetFwd = 0.34;
        } else if (sw < 0.76) {
          // Athletic high-knee drive forward
          const m = (sw - 0.32) / 0.44;
          const smoothM = m * m * (3 - 2 * m);
          footFwd = -0.8 + smoothM * 1.66;
          ankleZ = 2.12 - smoothM * 1.02;
          toeOffsetZ = -0.18 + smoothM * 0.22;
          toeOffsetFwd = 0.5;
        } else {
          // Paw-back preparation before strike
          const t = (sw - 0.76) / 0.24;
          const smoothT = 1 - Math.pow(1 - t, 2);
          footFwd = 0.86 + smoothT * 0.52;
          ankleZ = 1.1 - smoothT * 0.74;
          toeOffsetZ = 0.04;
          toeOffsetFwd = 0.52;
        }
      }

      const blendedFwd = footFwd * runMix + idleLead * (1 - runMix);
      const blendedAnkleZ = sz + ankleZ * runMix + 0.24 * (1 - runMix);
      const ankleTarget: Vec3 = {
        x: sx + rx * ((0.35 - 0.06 * runMix) * sideSign + hipSway * 0.45) + fx * blendedFwd,
        y: sy + ry * ((0.35 - 0.06 * runMix) * sideSign + hipSway * 0.45) + fy * blendedFwd,
        z: blendedAnkleZ,
      };

      const solved = solveTwoBoneLimb(hipSocket, ankleTarget, THIGH_LEN, SHIN_LEN, kneePole);
      const toeWorld: Vec3 = {
        x: solved.end.x + fx * (toeOffsetFwd * runMix + 0.5 * (1 - runMix)),
        y: solved.end.y + fy * (toeOffsetFwd * runMix + 0.5 * (1 - runMix)),
        z: Math.max(0.04, solved.end.z + toeOffsetZ * runMix - 0.19 * (1 - runMix)),
      };
      return { hipSocket, kneeWorld: solved.mid, ankleWorld: solved.end, toeWorld };
    };

    const legL = computeRunLeg(activePhase, -1, -0.14);
    const legR = computeRunLeg(activePhase + Math.PI, 1, 0.26);

    const celebTorsoChestOut =
      activeCelebration === 'FLEX_CROWN' || activeCelebration === 'FIST_PUMP'
        ? -0.24 * celebWeight
        : activeCelebration === 'BOW_ARROW'
          ? -0.1 * celebWeight
          : 0;
    const torsoLean = isSprinting
      ? (0.8 + Math.max(0, strideFloat) * 0.11) * runMix + crouch * 0.22 * (1 - runMix)
      : effectiveDribbling
        ? (0.28 + (1 - dribbleBounce) * 0.12 + dribbleTweenAmt * 0.34) * dribbleWeight +
          crouch * 0.16
        : crouch * 0.24 + jumpSwayFwd * 0.45 - ft * 0.2 - Math.min(0.16, sz * 0.14) + celebTorsoChestOut;
    const celebTwist =
      activeCelebration === 'BOW_ARROW'
        ? -0.28 * celebWeight
        : activeCelebration === 'FIST_PUMP'
          ? (celebProgress < 0.45 ? 0.18 : -0.12) * celebWeight
          : activeCelebration === 'ICE_IN_VEINS'
            ? -0.14 * celebWeight
            : 0;
    const torsoTwist = isSprinting
      ? contraDrive * 0.24 * runMix + (shootTorque + celebTwist) * (1 - runMix)
      : shootTorque + celebTwist;
    const shoulderRollZ = isSprinting
      ? contraDrive * 0.09 * runMix + this.smoothedTurnLean * 0.55
      : effectiveDribbling
        ? (-dribbleLat * 0.11 * (1 - dribbleBounce * 0.32) + dribbleFootRock * 0.03) *
          dribbleWeight
        : activeCelebration === 'FIST_PUMP'
          ? 0.16 * celebWeight
          : 0;
    const shoulderZ =
      bodyZ +
      5.18 -
      crouch * 0.66 +
      dribbleHipGroove * 1.05 +
      breath +
      heelLift * 0.74 +
      (isSprinting ? -0.12 * runMix : 0);
    const shoulderCenterWorld: Vec3 = {
      x: sx + rx * (hipSway * 0.45 + this.smoothedTurnLean * 0.75) + fx * torsoLean,
      y: sy + ry * (hipSway * 0.45 + this.smoothedTurnLean * 0.75) + fy * torsoLean,
      z: shoulderZ,
    };
    const releaseShoulderLift = ft > 0 ? Math.min(1, ft * 2.15) * 0.34 : 0;
    const shoulderRWorld: Vec3 = {
      x:
        sx +
        rx * (0.64 + hipSway * 0.45 + this.smoothedTurnLean * 0.75) +
        fx * (torsoLean + torsoTwist),
      y:
        sy +
        ry * (0.64 + hipSway * 0.45 + this.smoothedTurnLean * 0.75) +
        fy * (torsoLean + torsoTwist),
      z: shoulderZ - 0.06 + shoulderRollZ + (isHoldingShot ? 0.16 : 0) + releaseShoulderLift,
    };
    const shoulderLWorld: Vec3 = {
      x:
        sx +
        rx * (-0.64 + hipSway * 0.45 + this.smoothedTurnLean * 0.75) +
        fx * (torsoLean - torsoTwist),
      y:
        sy +
        ry * (-0.64 + hipSway * 0.45 + this.smoothedTurnLean * 0.75) +
        fy * (torsoLean - torsoTwist),
      z: shoulderZ - 0.06 - shoulderRollZ,
    };

    const dribbleHeadBob = effectiveDribbling
      ? (dribbleBounce - 0.5) * 0.08 * dribbleWeight + dribbleHipGroove * 0.85
      : 0;
    const headWorld: Vec3 = {
      x:
        sx +
        rx * (hipSway * 0.2 + this.smoothedTurnLean * 0.95) +
        fx * (torsoLean + 0.3 * runMix + 0.08 * (1 - runMix)),
      y:
        sy +
        ry * (hipSway * 0.2 + this.smoothedTurnLean * 0.95) +
        fy * (torsoLean + 0.3 * runMix + 0.08 * (1 - runMix)),
      z:
        bodyZ +
        5.9 -
        crouch * 0.62 +
        breath * 1.1 +
        dribbleHeadBob +
        heelLift * 0.76 -
        (isSprinting ? strideFloat * 0.04 * runMix : 0),
    };

    const UPPER_ARM_LEN = 1.24;
    const FOREARM_LEN = 1.18;

    let handRWorld: Vec3;
    let wristRWorld: Vec3;
    let elbowRWorld: Vec3;
    let handLWorld: Vec3;
    let wristLWorld: Vec3;
    let elbowLWorld: Vec3;

    if (isSprinting) {
      const armDriveR = contraDrive;
      const armDriveL = -contraDrive;

      const buildSprintArm = (
        shoulderPos: Vec3,
        drive: number,
        sideSign: -1 | 1
      ): { elbow: Vec3; wrist: Vec3; hand: Vec3 } => {
        const fwdSwing = Math.max(0, drive);
        const backSwing = Math.max(0, -drive);
        const wristTarget: Vec3 = {
          x:
            shoulderPos.x -
            rx * sideSign * (0.08 + fwdSwing * 0.28) +
            fx * (0.5 + fwdSwing * 0.82 - backSwing * 0.62) * runMix,
          y:
            shoulderPos.y -
            ry * sideSign * (0.08 + fwdSwing * 0.28) +
            fy * (0.5 + fwdSwing * 0.82 - backSwing * 0.62) * runMix,
          z: shoulderPos.z - 0.42 + fwdSwing * 1.06 - backSwing * 0.34,
        };
        const armPole: Vec3 = {
          x: -fx * 0.86 + rx * sideSign * 0.26,
          y: -fy * 0.86 + ry * sideSign * 0.26,
          z: -0.78,
        };
        const solved = solveTwoBoneLimb(
          shoulderPos,
          wristTarget,
          UPPER_ARM_LEN,
          FOREARM_LEN,
          armPole
        );
        const hand: Vec3 = {
          x: solved.end.x - rx * sideSign * 0.06 + fx * 0.14,
          y: solved.end.y - ry * sideSign * 0.06 + fy * 0.14,
          z: solved.end.z + 0.16 + fwdSwing * 0.12,
        };
        return { elbow: solved.mid, wrist: solved.end, hand };
      };

      const armR = buildSprintArm(shoulderRWorld, armDriveR, 1);
      const armL = buildSprintArm(shoulderLWorld, armDriveL, -1);
      elbowRWorld = armR.elbow;
      wristRWorld = armR.wrist;
      handRWorld = armR.hand;
      elbowLWorld = armL.elbow;
      wristLWorld = armL.wrist;
      handLWorld = armL.hand;

      // Triumphant raised right fist pump while sprinting to next rack after Money Ball make
      if (activeCelebration && celebWeight > 0.08) {
        const sprintPumpW = Math.min(1, celebWeight * 0.9);
        const pumpPunch = Math.sin(celebProgress * Math.PI * 3) * 0.22;
        const pumpWrist: Vec3 = {
          x:
            shoulderRWorld.x +
            rx * 0.38 +
            fx * 0.26,
          y:
            shoulderRWorld.y +
            ry * 0.38 +
            fy * 0.26,
          z: shoulderRWorld.z + 1.55 + pumpPunch,
        };
        const pumpPole: Vec3 = {
          x: fx * 0.4 + rx * 0.85,
          y: fy * 0.4 + ry * 0.85,
          z: -0.25,
        };
        const pumpSolved = solveTwoBoneLimb(
          shoulderRWorld,
          pumpWrist,
          UPPER_ARM_LEN,
          FOREARM_LEN,
          pumpPole
        );
        elbowRWorld = {
          x: elbowRWorld.x + (pumpSolved.mid.x - elbowRWorld.x) * sprintPumpW,
          y: elbowRWorld.y + (pumpSolved.mid.y - elbowRWorld.y) * sprintPumpW,
          z: elbowRWorld.z + (pumpSolved.mid.z - elbowRWorld.z) * sprintPumpW,
        };
        wristRWorld = {
          x: wristRWorld.x + (pumpSolved.end.x - wristRWorld.x) * sprintPumpW,
          y: wristRWorld.y + (pumpSolved.end.y - wristRWorld.y) * sprintPumpW,
          z: wristRWorld.z + (pumpSolved.end.z - wristRWorld.z) * sprintPumpW,
        };
        handRWorld = {
          x: wristRWorld.x + fx * 0.08,
          y: wristRWorld.y + fy * 0.08,
          z: wristRWorld.z + 0.16,
        };
      }
    } else if (activeCelebration && celebWeight > 0.08) {
      // Dynamic Post-Shot Celebration Pose Library (Money Ball / Buzzer-Beater)
      let wristRTarget: Vec3;
      let elbowRPole: Vec3;
      let handROffset: Vec3;
      let wristLTarget: Vec3;
      let elbowLPole: Vec3;
      let handLOffset: Vec3;

      if (activeCelebration === 'THREE_GOGGLES') {
        // Twin circular "3-Goggles" framing both eyes
        wristRTarget = {
          x: headWorld.x + rx * 0.46 + fx * 0.4,
          y: headWorld.y + ry * 0.46 + fy * 0.4,
          z: headWorld.z - 0.14,
        };
        elbowRPole = {
          x: rx * 0.94 - fx * 0.16,
          y: ry * 0.94 - fy * 0.16,
          z: -0.22,
        };
        handROffset = { x: -rx * 0.12 + fx * 0.04, y: -ry * 0.12 + fy * 0.04, z: 0.14 };

        wristLTarget = {
          x: headWorld.x - rx * 0.46 + fx * 0.4,
          y: headWorld.y - ry * 0.46 + fy * 0.4,
          z: headWorld.z - 0.14,
        };
        elbowLPole = {
          x: -rx * 0.94 - fx * 0.16,
          y: -ry * 0.94 - fy * 0.16,
          z: -0.22,
        };
        handLOffset = { x: rx * 0.12 + fx * 0.04, y: ry * 0.12 + fy * 0.04, z: 0.14 };
      } else if (activeCelebration === 'ICE_IN_VEINS') {
        // Left arm extended diagonally out-front; right hand taps rhythmically onto left inner forearm
        const tapDip = Math.abs(Math.sin(celebProgress * Math.PI * 5.0)) * 0.26;
        wristLTarget = {
          x: shoulderLWorld.x - rx * 0.25 + fx * 1.48,
          y: shoulderLWorld.y - ry * 0.25 + fy * 1.48,
          z: shoulderLWorld.z - 0.22,
        };
        elbowLPole = { x: -rx * 0.72 + fx * 0.25, y: -ry * 0.72 + fy * 0.25, z: -0.6 };
        handLOffset = { x: -rx * 0.06 + fx * 0.16, y: -ry * 0.06 + fy * 0.16, z: 0.04 };

        wristRTarget = {
          x: shoulderCenterWorld.x - rx * 0.34 + fx * 0.95,
          y: shoulderCenterWorld.y - ry * 0.34 + fy * 0.95,
          z: shoulderCenterWorld.z - 0.04 - tapDip,
        };
        elbowRPole = { x: rx * 0.8 + fx * 0.2, y: ry * 0.8 + fy * 0.2, z: -0.45 };
        handROffset = { x: -rx * 0.14 + fx * 0.08, y: -ry * 0.14 + fy * 0.08, z: -0.14 };
      } else if (activeCelebration === 'FIST_PUMP') {
        // Explosive skyward punch then crisp yank down past chest
        const pullPhase = Math.max(0, Math.min(1, (celebProgress - 0.42) / 0.28));
        const pullEase = pullPhase * pullPhase * (3 - 2 * pullPhase);
        wristRTarget = {
          x: shoulderRWorld.x + rx * (0.28 - pullEase * 0.08) + fx * (0.36 + pullEase * 0.24),
          y: shoulderRWorld.y + ry * (0.28 - pullEase * 0.08) + fy * (0.36 + pullEase * 0.24),
          z: shoulderRWorld.z + 1.82 - pullEase * 1.98,
        };
        elbowRPole = { x: rx * 0.85 - fx * 0.25, y: ry * 0.85 - fy * 0.25, z: -0.45 };
        handROffset = { x: fx * 0.06, y: fy * 0.06, z: 0.16 };

        wristLTarget = {
          x: shoulderLWorld.x - rx * 0.32 + fx * 0.38,
          y: shoulderLWorld.y - ry * 0.32 + fy * 0.38,
          z: shoulderLWorld.z - 1.12,
        };
        elbowLPole = { x: -rx * 0.8 - fx * 0.35, y: -ry * 0.8 - fy * 0.35, z: -0.45 };
        handLOffset = { x: fx * 0.12, y: fy * 0.12, z: -0.1 };
      } else if (activeCelebration === 'BOW_ARROW') {
        // Archer draw & release aimed straight downcourt toward the rim
        const releaseT = Math.max(0, Math.min(1, (celebProgress - 0.56) / 0.22));
        const releaseEase = releaseT * releaseT * (3 - 2 * releaseT);
        const drawDepth = 1 - releaseEase;
        wristLTarget = {
          x: shoulderLWorld.x + rx * 0.18 + fx * 1.92,
          y: shoulderLWorld.y + ry * 0.18 + fy * 1.92,
          z: shoulderLWorld.z + 0.16,
        };
        elbowLPole = { x: -rx * 0.72 + fx * 0.18, y: -ry * 0.72 + fy * 0.18, z: -0.55 };
        handLOffset = { x: fx * 0.16, y: fy * 0.16, z: 0.08 };

        wristRTarget = {
          x: shoulderRWorld.x + rx * (0.14 + releaseEase * 0.45) + fx * (0.28 - drawDepth * 0.22 - releaseEase * 0.38),
          y: shoulderRWorld.y + ry * (0.14 + releaseEase * 0.45) + fy * (0.28 - drawDepth * 0.22 - releaseEase * 0.38),
          z: headWorld.z - 0.12 + releaseEase * 0.1,
        };
        elbowRPole = { x: rx * 0.92 - fx * 0.45, y: ry * 0.92 - fy * 0.45, z: -0.1 };
        handROffset = { x: fx * 0.14, y: fy * 0.14, z: 0.04 };
      } else {
        // FLEX_CROWN: Twin double-bicep flex with chest proud
        const flexPulse = Math.sin(celebProgress * Math.PI * 2) * 0.08;
        wristRTarget = {
          x: headWorld.x + rx * (0.76 - flexPulse) + fx * 0.14,
          y: headWorld.y + ry * (0.76 - flexPulse) + fy * 0.14,
          z: headWorld.z + 0.18,
        };
        elbowRPole = { x: rx * 0.96 - fx * 0.1, y: ry * 0.96 - fy * 0.1, z: -0.52 };
        handROffset = { x: -rx * 0.14, y: -ry * 0.14, z: 0.14 };

        wristLTarget = {
          x: headWorld.x - rx * (0.76 - flexPulse) + fx * 0.14,
          y: headWorld.y - ry * (0.76 - flexPulse) + fy * 0.14,
          z: headWorld.z + 0.18,
        };
        elbowLPole = { x: -rx * 0.96 - fx * 0.1, y: -ry * 0.96 - fy * 0.1, z: -0.52 };
        handLOffset = { x: rx * 0.14, y: ry * 0.14, z: 0.14 };
      }

      const solvedCR = solveTwoBoneLimb(
        shoulderRWorld,
        wristRTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        elbowRPole
      );
      const solvedCL = solveTwoBoneLimb(
        shoulderLWorld,
        wristLTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        elbowLPole
      );
      elbowRWorld = solvedCR.mid;
      wristRWorld = solvedCR.end;
      handRWorld = {
        x: wristRWorld.x + handROffset.x,
        y: wristRWorld.y + handROffset.y,
        z: wristRWorld.z + handROffset.z,
      };
      elbowLWorld = solvedCL.mid;
      wristLWorld = solvedCL.end;
      handLWorld = {
        x: wristLWorld.x + handLOffset.x,
        y: wristLWorld.y + handLOffset.y,
        z: wristLWorld.z + handLOffset.z,
      };
    } else if (effectiveDribbling) {
      const ballZ = BALL_RADIUS + dribbleBounce * dribblePeakZ;
      const ballApexTopZ = sz + BALL_RADIUS * 2 + dribblePeakZ;
      const contactBlend = Math.pow(dribbleBounce, 1.12);
      const waitPalmZ = Math.min(
        shoulderCenterWorld.z - 1.02,
        ballApexTopZ - 0.26 - dribbleTweenAmt * 0.2
      );
      const ballTopPalmZ = ballZ + BALL_RADIUS * 0.98;
      const activePalmZ = waitPalmZ * (1 - contactBlend) + ballTopPalmZ * contactBlend;

      const isCrossoverBeat = dribbleMotion.isCrossoverBeat;
      const isTweenBeat = dribbleMotion.isTweenBeat;
      const pickupDip = ballPickupBlend * 0.45;
      const ballTrackX = sx + rx * dribbleLat + fx * dribbleFwd;
      const ballTrackY = sy + ry * dribbleLat + fy * dribbleFwd;

      // Release-frame anchor (phase = 0.48) so the pushing hand smoothly retracts without snapping at 0.5
      const relCrossU = smoothstep01(0.5 - 0.5 * Math.cos(0.48 * Math.PI));
      const relSweepAmp = isTweenBeat ? 0.96 : 1.04;
      const relLat = (dribbleStartSide + (dribbleEndSide - dribbleStartSide) * relCrossU) * relSweepAmp;
      const relUnderCurve = Math.sin(0.48 * Math.PI);
      const relFwd = isTweenBeat
        ? 0.92 - relUnderCurve * relUnderCurve * 0.88
        : 0.98 + relUnderCurve * 0.18;
      const relBounce = Math.max(0, 1 - Math.pow(0.48 * 2, 1.8));
      const relContact = Math.pow(relBounce, 1.12);
      const relPalmZ =
        waitPalmZ * (1 - relContact) + (BALL_RADIUS + relBounce * dribblePeakZ + BALL_RADIUS * 0.98) * relContact;
      const relLowZ = isTweenBeat ? Math.sin(0.48 * Math.PI) * 0.22 : 0;

      const dribblePoleR: Vec3 = {
        x: -fx * (0.48 + dribbleTweenAmt * 0.24) + rx * 0.84,
        y: -fy * (0.48 + dribbleTweenAmt * 0.24) + ry * 0.84,
        z: -0.34,
      };
      const dribblePoleL: Vec3 = {
        x: -fx * (0.48 + dribbleTweenAmt * 0.24) - rx * 0.84,
        y: -fy * (0.48 + dribbleTweenAmt * 0.24) - ry * 0.84,
        z: -0.34,
      };

      const computeDribbleHandPose = (sideSign: -1 | 1, shoulderPos: Vec3, pole: Vec3) => {
        const pickupLat = sideSign > 0 ? ballPickupBlend * 0.25 : 0;
        const shieldX =
          sx + rx * (sideSign * (0.48 + dribbleTier * 0.07)) + fx * (0.66 - dribbleTweenAmt * 0.14);
        const shieldY =
          sy + ry * (sideSign * (0.48 + dribbleTier * 0.07)) + fy * (0.66 - dribbleTweenAmt * 0.14);
        const shieldZ = sz + 3.85 - crouch * 0.48 + dribbleHipGroove * 0.65 - pickupDip * 0.5 + breath;

        const trackFwdOffset = isTweenBeat
          ? dribblePhase < 0.5
            ? -0.04
            : -0.09
          : -0.13;
        const tweenLowZ = isTweenBeat ? Math.sin(dribblePhase * Math.PI) * 0.22 : 0;
        const trackTarget: Vec3 = {
          x: ballTrackX + fx * trackFwdOffset + rx * pickupLat,
          y: ballTrackY + fy * trackFwdOffset + ry * pickupLat,
          z: Math.max(sz + 1.4, activePalmZ + 0.11 - pickupDip * 0.45 - tweenLowZ),
        };

        let wristTarget: Vec3;
        let ballHandBlend = 0;

        if (!isCrossoverBeat) {
          if (sideSign === dribbleStartSide) {
            wristTarget = trackTarget;
            ballHandBlend = 1;
          } else {
            wristTarget = { x: shieldX, y: shieldY, z: shieldZ };
            ballHandBlend = 0;
          }
        } else if (sideSign === dribbleStartSide) {
          // Pushing hand: tracks ball down through 0.48, then smoothly retracts back into shield posture
          if (dribblePhase <= 0.48) {
            wristTarget = trackTarget;
            ballHandBlend = 1;
          } else {
            const retractU = smoothstep01((dribblePhase - 0.48) / 0.46);
            const relX = sx + rx * (relLat + pickupLat) + fx * (relFwd + (isTweenBeat ? -0.04 : -0.13));
            const relY = sy + ry * (relLat + pickupLat) + fy * (relFwd + (isTweenBeat ? -0.04 : -0.13));
            const relZ = Math.max(sz + 1.4, relPalmZ + 0.11 - pickupDip * 0.45 - relLowZ);
            wristTarget = {
              x: relX + (shieldX - relX) * retractU,
              y: relY + (shieldY - relY) * retractU,
              z: relZ + (shieldZ - relZ) * retractU,
            };
            ballHandBlend = 1 - retractU;
          }
        } else {
          // Receiving hand: glides from shield down into low catch pocket (0..0.5), then cushions rebound (0.5..1)
          const readyCatchFwd = isTweenBeat ? 0.34 : 0.86;
          const readyCatchLat = sideSign * (isTweenBeat ? 0.84 : 0.9);
          const readyCatchZ = isTweenBeat
            ? Math.max(sz + 1.56, waitPalmZ - 0.28)
            : waitPalmZ + 0.04;
          const readyCatchX = sx + rx * readyCatchLat + fx * readyCatchFwd;
          const readyCatchY = sy + ry * readyCatchLat + fy * readyCatchFwd;

          if (dribblePhase < 0.5) {
            const anticipateU = smoothstep01(dribblePhase / 0.48);
            wristTarget = {
              x: shieldX + (readyCatchX - shieldX) * anticipateU,
              y: shieldY + (readyCatchY - shieldY) * anticipateU,
              z: shieldZ + (readyCatchZ - shieldZ) * anticipateU,
            };
            ballHandBlend = anticipateU * 0.82;
          } else {
            const catchU = smoothstep01((dribblePhase - 0.5) / 0.38);
            wristTarget = {
              x: readyCatchX + (trackTarget.x - readyCatchX) * catchU,
              y: readyCatchY + (trackTarget.y - readyCatchY) * catchU,
              z: readyCatchZ + (trackTarget.z - readyCatchZ) * catchU,
            };
            ballHandBlend = 0.82 + 0.18 * catchU;
          }
        }

        const solved = solveTwoBoneLimb(
          shoulderPos,
          wristTarget,
          UPPER_ARM_LEN,
          FOREARM_LEN,
          pole
        );
        const pushDrop = dribblePhase < 0.48 ? (1 - dribbleBounce) * 0.11 : 0.04;
        const hand: Vec3 = {
          x:
            solved.end.x +
            fx * (isTweenBeat ? 0.08 + (1 - ballHandBlend) * 0.02 : 0.1 + ballHandBlend * 0.04) +
            rx * (dribbleLatVel * 0.025 * ballHandBlend),
          y:
            solved.end.y +
            fy * (isTweenBeat ? 0.08 + (1 - ballHandBlend) * 0.02 : 0.1 + ballHandBlend * 0.04) +
            ry * (dribbleLatVel * 0.025 * ballHandBlend),
          z:
            solved.end.z +
            (1 - ballHandBlend) * ((1 - dribbleBounce) * 0.08) -
            ballHandBlend * (0.06 + pushDrop),
        };
        return { elbow: solved.mid, wrist: solved.end, hand };
      };

      const dArmR = computeDribbleHandPose(1, shoulderRWorld, dribblePoleR);
      const dArmL = computeDribbleHandPose(-1, shoulderLWorld, dribblePoleL);
      elbowRWorld = dArmR.elbow;
      wristRWorld = dArmR.wrist;
      handRWorld = dArmR.hand;
      elbowLWorld = dArmL.elbow;
      wristLWorld = dArmL.wrist;
      handLWorld = dArmL.hand;
    } else {
      // Two-stage jump-shot mechanics:
      // 1) Gather dip -> authentic 90-degree cocked eyebrow set-point (elbow loaded under ball)
      // 2) Explosive upward extension & high gooseneck wrist snap on release (ft > 0)
      const setPointProgress = isHoldingShot ? shotRiseProgress : ft > 0 ? 1 : 0;
      const releaseExt = ft > 0 ? Math.min(1, ft * 2.15) : 0;
      const dipDrop = isHoldingShot
        ? Math.sin(Math.min(1, meterValue / 0.36) * Math.PI) * 0.42
        : 0;
      const pickupDrop = !isHoldingShot && ft <= 0 ? ballPickupBlend * 0.68 : 0;
      const pickupSide = !isHoldingShot && ft <= 0 ? ballPickupBlend * 0.54 : 0;

      const wristRTarget: Vec3 = {
        x:
          sx +
          rx * (0.3 - setPointProgress * 0.12 + pickupSide) +
          fx * (0.56 + setPointProgress * 0.24 + releaseExt * 0.48 + jumpSwayFwd),
        y:
          sy +
          ry * (0.3 - setPointProgress * 0.12 + pickupSide) +
          fy * (0.56 + setPointProgress * 0.24 + releaseExt * 0.48 + jumpSwayFwd),
        z:
          sz +
          preJumpLift +
          4.32 +
          setPointProgress * 1.98 +
          releaseExt * 1.24 -
          dipDrop -
          pickupDrop -
          crouch * 0.44 +
          breath +
          heelLift * 0.78,
      };
      const elbowRPole: Vec3 = {
        x: fx * 0.96 + rx * 0.12,
        y: fy * 0.96 + ry * 0.12,
        z: -0.44,
      };
      const solvedR = solveTwoBoneLimb(
        shoulderRWorld,
        wristRTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        elbowRPole
      );
      elbowRWorld = solvedR.mid;
      wristRWorld = solvedR.end;
      const setPointPalmBack = isHoldingShot ? shotRiseProgress : 0;
      const releaseExtSnap = ft > 0 ? Math.min(1, ft * 2.15) : 0;
      handRWorld = {
        x: wristRWorld.x + fx * (0.1 - setPointPalmBack * 0.2 + releaseExtSnap * 0.26),
        y: wristRWorld.y + fy * (0.1 - setPointPalmBack * 0.2 + releaseExtSnap * 0.26),
        z: wristRWorld.z + (0.16 - releaseExtSnap * 0.34),
      };

      const guidePeel = ft > 0 ? 0.3 + Math.min(1, ft * 1.55) * 0.3 : 0;
      const guideHeight = Math.min(0.95, setPointProgress);
      const wristLTarget: Vec3 = {
        x: sx - rx * (0.24 + guidePeel) + fx * (0.56 + guideHeight * 0.26 + jumpSwayFwd),
        y: sy - ry * (0.24 + guidePeel) + fy * (0.56 + guideHeight * 0.26 + jumpSwayFwd),
        z:
          sz +
          preJumpLift +
          4.28 +
          guideHeight * 1.9 -
          dipDrop -
          pickupDrop * 0.65 -
          crouch * 0.44 +
          breath +
          heelLift * 0.78,
      };
      const elbowLPole: Vec3 = {
        x: fx * 0.42 - rx * 0.84,
        y: fy * 0.42 - ry * 0.84,
        z: -0.52,
      };
      const solvedL = solveTwoBoneLimb(
        shoulderLWorld,
        wristLTarget,
        UPPER_ARM_LEN,
        FOREARM_LEN,
        elbowLPole
      );
      elbowLWorld = solvedL.mid;
      wristLWorld = solvedL.end;
      handLWorld = {
        x: wristLWorld.x + fx * (0.1 - guidePeel * 0.14),
        y: wristLWorld.y + fy * (0.1 - guidePeel * 0.14),
        z: wristLWorld.z + (0.15 + guidePeel * 0.08),
      };
    }

    // Align Pelvis & Torso orientation cleanly with spine & shoulder twist
    const spineMid: Vec3 = {
      x: (hipWorld.x + shoulderCenterWorld.x) * 0.5,
      y: (hipWorld.y + shoulderCenterWorld.y) * 0.5,
      z: (hipWorld.z + shoulderCenterWorld.z) * 0.5,
    };
    const torsoSpineHeight = Math.max(
      1.2,
      Math.hypot(
        shoulderCenterWorld.x - hipWorld.x,
        shoulderCenterWorld.y - hipWorld.y,
        shoulderCenterWorld.z - hipWorld.z
      )
    );
    const sRightX = shoulderRWorld.x - shoulderLWorld.x;
    const sRightY = shoulderRWorld.y - shoulderLWorld.y;
    const sRightZ = shoulderRWorld.z - shoulderLWorld.z;
    _vRight.set(sRightX, sRightZ, -sRightY).normalize();
    _vUp.set(
      shoulderCenterWorld.x - hipWorld.x,
      shoulderCenterWorld.z - hipWorld.z,
      -(shoulderCenterWorld.y - hipWorld.y)
    ).normalize();
    _vFwd.crossVectors(_vRight, _vUp).normalize();
    _vRight.crossVectors(_vUp, _vFwd).normalize();
    _matBasis.makeBasis(_vRight, _vUp, _vFwd);
    _quat.setFromRotationMatrix(_matBasis);

    this.torsoGroup.position.set(spineMid.x, spineMid.z + 0.08, -spineMid.y);
    this.torsoGroup.quaternion.copy(_quat);
    this.torsoGroup.scale.set(1, torsoSpineHeight / 1.72, 1);

    this.pelvisMesh.position.set(hipWorld.x, hipWorld.z - 0.12, -hipWorld.y);
    this.pelvisMesh.quaternion.copy(_quat);
    this.pelvisMesh.scale.set(1.16, 1, 0.8);

    if (this.heatPelvisShell.visible) {
      this.heatPelvisShell.position.copy(this.pelvisMesh.position);
      this.heatPelvisShell.quaternion.copy(_quat);
      this.heatPelvisShell.scale.set(1.24, 1.06, 0.88);
    }

    this.pelvisTrimRing.position.set(hipWorld.x, hipWorld.z + 0.18, -hipWorld.y);
    this.pelvisTrimRing.quaternion.copy(_quat);
    this.pelvisTrimRing.scale.set(1.17, 1, 0.81);

    this.waistTieMesh.position.set(
      hipWorld.x + fx * 0.37,
      hipWorld.z + 0.07,
      -(hipWorld.y + fy * 0.37)
    );
    this.waistTieMesh.quaternion.copy(_quat);

    placeSegment(this.shoulderBar, shoulderLWorld, shoulderRWorld, 1);

    const neckBase: Vec3 = {
      x: shoulderCenterWorld.x,
      y: shoulderCenterWorld.y,
      z: shoulderCenterWorld.z + 0.02,
    };
    const neckTop: Vec3 = {
      x: headWorld.x,
      y: headWorld.y,
      z: headWorld.z - 0.14,
    };
    placeSegment(this.neckMesh, neckBase, neckTop, 1);

    // Align Head facing court forward direction with slight gaze toward rim/shoot lift
    const gazeLift = isHoldingShot ? shotRiseProgress * 0.24 : ft > 0 ? 0.3 : 0;
    _vFwd.set(-fx, -gazeLift, fy).normalize();
    _vRight.set(rx, 0, -ry).normalize();
    _vUp.crossVectors(_vFwd, _vRight).normalize();
    _vRight.crossVectors(_vUp, _vFwd).normalize();
    _matBasis.makeBasis(_vRight, _vUp, _vFwd);
    this.headGroup.position.set(headWorld.x, headWorld.z, -headWorld.y);
    this.headGroup.quaternion.setFromRotationMatrix(_matBasis);

    // Dynamic headband tie ribbons flutter with sprint cadence & airborne motion
    const flutterAmp = isSprinting ? 0.16 * runMix : sz > 0.08 ? 0.12 : 0.03;
    const flutterWave = Math.sin(
      isSprinting ? activePhase * 2.0 : clockTime * 5.2
    );
    this.headbandTailL.rotation.x = -0.22 - runMix * 0.32 + flutterWave * flutterAmp;
    this.headbandTailR.rotation.x = -0.18 - runMix * 0.32 - flutterWave * flutterAmp;
    this.headbandTailL.rotation.y = -0.22 + flutterWave * flutterAmp * 0.7;
    this.headbandTailR.rotation.y = 0.24 - flutterWave * flutterAmp * 0.7;

    // Align Legs, Tailored UV-Mapped Shorts Sleeves, Compression Knee Sleeves & Striped Crew Socks
    placeSegment(this.thighL, legL.hipSocket, legL.kneeWorld, 1);
    placeSegment(this.thighR, legR.hipSocket, legR.kneeWorld, 1);
    placeSubSegment(this.shortsLegL, legL.hipSocket, legL.kneeWorld, 0.06, 0.62, 1);
    placeSubSegment(this.shortsLegR, legR.hipSocket, legR.kneeWorld, 0.06, 0.62, 1);

    placeSegment(this.shinL, legL.kneeWorld, legL.ankleWorld, 1);
    placeSegment(this.shinR, legR.kneeWorld, legR.ankleWorld, 1);
    placeSubSegment(this.sockL, legL.kneeWorld, legL.ankleWorld, 0.64, 1.0, 1);
    placeSubSegment(this.sockR, legR.kneeWorld, legR.ankleWorld, 0.64, 1.0, 1);

    this.hipJointL.position.set(legL.hipSocket.x, legL.hipSocket.z, -legL.hipSocket.y);
    this.hipJointR.position.set(legR.hipSocket.x, legR.hipSocket.z, -legR.hipSocket.y);

    this.kneeSleeveL.position.set(legL.kneeWorld.x, legL.kneeWorld.z, -legL.kneeWorld.y);
    this.kneeSleeveL.quaternion.copy(this.shinL.quaternion);
    this.kneeSleeveR.position.set(legR.kneeWorld.x, legR.kneeWorld.z, -legR.kneeWorld.y);
    this.kneeSleeveR.quaternion.copy(this.shinR.quaternion);

    // Align Multi-Part Sneakers along ankle -> toe
    const alignSneaker = (group: THREE.Group, ankle: Vec3, toe: Vec3) => {
      toThreeVec(ankle, _vA);
      toThreeVec(toe, _vB);
      _vFwd.subVectors(_vA, _vB).normalize();
      _vRight.set(rx, 0, -ry).normalize();
      _vUp.crossVectors(_vFwd, _vRight).normalize();
      _vRight.crossVectors(_vUp, _vFwd).normalize();
      _matBasis.makeBasis(_vRight, _vUp, _vFwd);
      group.position.copy(_vA);
      group.position.y -= 0.08;
      group.quaternion.setFromRotationMatrix(_matBasis);
    };
    alignSneaker(this.shoeGroupL, legL.ankleWorld, legL.toeWorld);
    alignSneaker(this.shoeGroupR, legR.ankleWorld, legR.toeWorld);

    // Align Arms, Shooter Compression Sleeve & Joints
    placeSegment(this.upperArmL, shoulderLWorld, elbowLWorld, 1);
    placeSegment(this.upperArmR, shoulderRWorld, elbowRWorld, 1);
    placeSegment(this.forearmL, elbowLWorld, wristLWorld, 1);
    placeSegment(this.forearmR, elbowRWorld, wristRWorld, 1);

    // Short-sleeve tee sleeves & contrast hem cuffs covering upper biceps seamlessly
    placeSubSegment(this.teeSleeveL, shoulderLWorld, elbowLWorld, 0, 0.44, 1);
    placeSubSegment(this.teeSleeveR, shoulderRWorld, elbowRWorld, 0, 0.44, 1);

    toThreeVec(shoulderLWorld, _vA);
    toThreeVec(elbowLWorld, _vB);
    _vMid.copy(_vA).lerp(_vB, 0.44);
    this.teeCuffL.position.copy(_vMid);
    this.teeCuffL.quaternion.copy(this.upperArmL.quaternion);

    // Shooting sleeve emerges cleanly right under the tee short sleeve down to wrist
    placeSubSegment(this.sleeveUpperR, shoulderRWorld, elbowRWorld, 0.43, 1.0, 1.06);
    placeSubSegment(this.sleeveForeR, elbowRWorld, wristRWorld, 0, 0.88, 1.06);
    toThreeVec(shoulderRWorld, _vA);
    toThreeVec(elbowRWorld, _vB);
    _vMid.copy(_vA).lerp(_vB, 0.44);
    this.teeCuffR.position.copy(_vMid);
    this.teeCuffR.quaternion.copy(this.upperArmR.quaternion);

    _vMid.copy(_vA).lerp(_vB, 0.47);
    this.sleeveBandR.position.copy(_vMid);
    this.sleeveBandR.quaternion.copy(this.upperArmR.quaternion);

    this.shoulderJointL.position.set(shoulderLWorld.x, shoulderLWorld.z, -shoulderLWorld.y);
    this.shoulderJointL.quaternion.copy(this.upperArmL.quaternion);
    this.shoulderJointR.position.set(shoulderRWorld.x, shoulderRWorld.z, -shoulderRWorld.y);
    this.shoulderJointR.quaternion.copy(this.upperArmR.quaternion);
    this.elbowJointL.position.set(elbowLWorld.x, elbowLWorld.z, -elbowLWorld.y);
    this.elbowJointR.position.set(elbowRWorld.x, elbowRWorld.z, -elbowRWorld.y);

    this.wristBandL.position.set(wristLWorld.x, wristLWorld.z, -wristLWorld.y);
    this.wristBandL.quaternion.copy(this.forearmL.quaternion);
    this.wristBandR.position.set(wristRWorld.x, wristRWorld.z, -wristRWorld.y);
    this.wristBandR.quaternion.copy(this.forearmR.quaternion);

    // Apply player-customised accessories visibility & styling (local shooter only; ghost stays clean)
    const hbStyle = this.isGhost ? 'CLASSIC' : (avatarCustomisation?.headbandStyle ?? 'CLASSIC');
    const eyeStyle = this.isGhost ? 'NONE' : (avatarCustomisation?.eyewear ?? 'NONE');
    const sleeveStyle = this.isGhost ? 'FULL' : (avatarCustomisation?.shootingSleeve ?? 'FULL');
    const wbStyle = this.isGhost ? 'BOTH' : (avatarCustomisation?.wristbands ?? 'BOTH');
    const kneeStyle = this.isGhost ? 'BOTH' : (avatarCustomisation?.kneeSleeves ?? 'BOTH');

    this.headbandMesh.visible = hbStyle !== 'NONE';
    this.headbandEmblem.visible = hbStyle !== 'NONE';
    this.headbandMesh.scale.set(0.95, hbStyle === 'WIDE' ? 1.8 : 1.0, 1.0);
    this.headbandTailL.visible = hbStyle === 'CLASSIC';
    this.headbandTailR.visible = hbStyle === 'CLASSIC';

    this.visorGroup.visible = eyeStyle === 'VISOR';
    this.gogglesGroup.visible = eyeStyle === 'GOGGLES';

    this.sleeveUpperR.visible = this.sleeveUpperR.visible && sleeveStyle === 'FULL';
    this.sleeveBandR.visible = sleeveStyle === 'FULL';
    this.sleeveForeR.visible = this.sleeveForeR.visible && sleeveStyle !== 'NONE';
    const wantElbowMat = sleeveStyle === 'FULL' ? this.sleeveMat : this.skinMat;
    if (this.elbowJointR.material !== wantElbowMat) {
      this.elbowJointR.material = wantElbowMat;
    }

    this.wristBandL.visible = wbStyle === 'BOTH';
    this.wristBandR.visible = wbStyle !== 'NONE';

    this.kneeSleeveL.visible = kneeStyle === 'BOTH';
    this.kneeSleeveR.visible = kneeStyle !== 'NONE';

    // Align Articulated Hands using explicit palm normal (-Y local) + anatomically accurate wrist/finger flexion
    const alignHand = (
      group: THREE.Group,
      wrist: Vec3,
      hand: Vec3,
      palmWorldX: number,
      palmWorldY: number,
      palmWorldZ: number
    ) => {
      toThreeVec(wrist, _vA);
      toThreeVec(hand, _vB);
      _vFwd.subVectors(_vA, _vB);
      if (_vFwd.lengthSq() < 0.00001) {
        _vFwd.set(-fx, 0, fy);
      }
      _vFwd.normalize();
      // Back of hand (+Y local) points opposite to palm direction
      _vPalm.set(-palmWorldX, -palmWorldZ, palmWorldY);
      if (_vPalm.lengthSq() < 0.0001) {
        _vPalm.set(0, 1, 0);
      }
      _vPalm.normalize();
      _vRight.crossVectors(_vPalm, _vFwd);
      if (_vRight.lengthSq() < 0.0001) {
        _vRight.set(rx, 0, -ry);
      }
      _vRight.normalize();
      _vUp.crossVectors(_vFwd, _vRight).normalize();
      _matBasis.makeBasis(_vRight, _vUp, _vFwd);
      group.position.copy(_vB);
      group.quaternion.setFromRotationMatrix(_matBasis);
    };

    if (ft > 0.06) {
      // Textbook downward gooseneck wrist/finger snap toward rim
      const snapAmt = Math.min(1, ft * 1.95);
      alignHand(this.handR, wristRWorld, handRWorld, fx * 0.65, fy * 0.65, -0.76);
      alignHand(this.handL, wristLWorld, handLWorld, rx * 0.9, ry * 0.9, -0.2);
      this.fingersR.rotation.x = -snapAmt * 1.05;
      this.fingersL.rotation.x = -0.15;
    } else if (isHoldingShot) {
      // Shooting hand palm cradles ball from underneath (+Z world); left guide hand faces inward (+rx/+ry)
      const cockAmt = Math.min(1, shotRiseProgress * 1.1);
      alignHand(
        this.handR,
        wristRWorld,
        handRWorld,
        fx * 0.25,
        fy * 0.25,
        0.35 + cockAmt * 0.65
      );
      alignHand(this.handL, wristLWorld, handLWorld, rx * 0.95, ry * 0.95, 0.25);
      this.fingersR.rotation.x = cockAmt * 0.24;
      this.fingersL.rotation.x = -0.12;
    } else if (isSprinting) {
      // Athletic sprint hands: palms facing inward toward torso, fingers softly curled toward palm
      alignHand(this.handR, wristRWorld, handRWorld, -rx, -ry, 0);
      alignHand(this.handL, wristLWorld, handLWorld, rx, ry, 0);
      this.fingersR.rotation.x = -0.38;
      this.fingersL.rotation.x = -0.38;
    } else if (activeCelebration && celebWeight > 0.08) {
      if (activeCelebration === 'THREE_GOGGLES') {
        alignHand(this.handR, wristRWorld, handRWorld, fx * 0.8, fy * 0.8, 0.15);
        alignHand(this.handL, wristLWorld, handLWorld, fx * 0.8, fy * 0.8, 0.15);
        this.fingersR.rotation.x = -0.82;
        this.fingersL.rotation.x = -0.82;
      } else if (activeCelebration === 'ICE_IN_VEINS') {
        alignHand(this.handR, wristRWorld, handRWorld, -rx * 0.4, -ry * 0.4, -0.85);
        alignHand(this.handL, wristLWorld, handLWorld, 0, 0, 0.95);
        this.fingersR.rotation.x = -0.18;
        this.fingersL.rotation.x = 0.05;
      } else if (activeCelebration === 'FLEX_CROWN') {
        alignHand(this.handR, wristRWorld, handRWorld, -rx, -ry, 0);
        alignHand(this.handL, wristLWorld, handLWorld, rx, ry, 0);
        this.fingersR.rotation.x = -1.1;
        this.fingersL.rotation.x = -1.1;
      } else if (activeCelebration === 'BOW_ARROW') {
        alignHand(this.handR, wristRWorld, handRWorld, -rx * 0.85, -ry * 0.85, 0.1);
        alignHand(this.handL, wristLWorld, handLWorld, rx * 0.9, ry * 0.9, 0.1);
        this.fingersR.rotation.x = celebProgress > 0.56 ? 0.12 : -0.78;
        this.fingersL.rotation.x = -0.15;
      } else {
        alignHand(this.handR, wristRWorld, handRWorld, -fx * 0.8, -fy * 0.8, -0.35);
        alignHand(this.handL, wristLWorld, handLWorld, rx * 0.5, ry * 0.5, -0.7);
        this.fingersR.rotation.x = -1.05;
        this.fingersL.rotation.x = -0.35;
      }
    } else if (effectiveDribbling) {
      // Smoothly blended catch-and-push wrist orientation & protective off-arm shield (zero mid-beat snap)
      const isCross = dribbleMotion.isCrossoverBeat;
      const getHandBallControl = (sideSign: -1 | 1): number => {
        if (!isCross) return sideSign === dribbleStartSide ? 1 : 0;
        if (sideSign === dribbleStartSide) {
          return dribblePhase <= 0.48 ? 1 : 1 - smoothstep01((dribblePhase - 0.48) / 0.46);
        }
        return dribblePhase < 0.5
          ? smoothstep01(dribblePhase / 0.48) * 0.82
          : 0.82 + 0.18 * smoothstep01((dribblePhase - 0.5) / 0.38);
      };

      const ctrlR = getHandBallControl(1);
      const ctrlL = getHandBallControl(-1);
      const tilt = -dribbleLatVel * 0.14;

      const shieldNormRX = -rx * 0.72 + fx * 0.52;
      const shieldNormRY = -ry * 0.72 + fy * 0.52;
      const shieldNormLX = rx * 0.72 + fx * 0.52;
      const shieldNormLY = ry * 0.72 + fy * 0.52;

      alignHand(
        this.handR,
        wristRWorld,
        handRWorld,
        shieldNormRX * (1 - ctrlR) + rx * tilt * ctrlR,
        shieldNormRY * (1 - ctrlR) + ry * tilt * ctrlR,
        -0.45 * (1 - ctrlR) - 1.0 * ctrlR
      );
      alignHand(
        this.handL,
        wristLWorld,
        handLWorld,
        shieldNormLX * (1 - ctrlL) + rx * tilt * ctrlL,
        shieldNormLY * (1 - ctrlL) + ry * tilt * ctrlL,
        -0.45 * (1 - ctrlL) - 1.0 * ctrlL
      );

      // Wrist cocks up briefly to cushion catch near apex, snaps down smoothly during push
      const pushFlex =
        dribblePhase < 0.48
          ? -0.48 * Math.sin((dribblePhase / 0.48) * Math.PI)
          : dribblePhase > 0.72
            ? 0.26 * Math.sin(((dribblePhase - 0.72) / 0.28) * Math.PI)
            : -0.14;
      this.fingersR.rotation.x = -0.22 * (1 - ctrlR) + pushFlex * ctrlR;
      this.fingersL.rotation.x = -0.22 * (1 - ctrlL) + pushFlex * ctrlL;
    } else {
      alignHand(this.handR, wristRWorld, handRWorld, -rx * 0.4, -ry * 0.4, -0.9);
      alignHand(this.handL, wristLWorld, handLWorld, rx * 0.4, ry * 0.4, -0.9);
      this.fingersR.rotation.x = -0.14;
      this.fingersL.rotation.x = -0.14;
    }

    // Sprint Speed Streaks
    if (isSprinting && runMix > 0.35 && !this.isGhost) {
      const streakSpecs = [
        { z: bodyZ + 5.1, lat: 0.45, len: 1.55 },
        { z: bodyZ + 3.6, lat: -0.5, len: 1.95 },
        { z: bodyZ + 2.0, lat: 0.35, len: 1.35 },
      ];
      _vFwd.set(-fx, 0, fy).normalize();
      this.streakMat.opacity = 0.32 * runMix;
      for (let i = 0; i < this.speedStreaks.length; i++) {
        const sp = streakSpecs[i];
        const sm = this.speedStreaks[i];
        sm.visible = true;
        const cx = sx + rx * sp.lat - fx * (0.45 + sp.len * 0.5 * runMix);
        const cy = sy + ry * sp.lat - fy * (0.45 + sp.len * 0.5 * runMix);
        sm.position.set(cx, sp.z, -cy);
        sm.quaternion.setFromUnitVectors(_fwdZ, _vFwd);
        sm.scale.set(1, 1, sp.len * runMix);
      }
    } else {
      for (const sm of this.speedStreaks) sm.visible = false;
    }

    // Held or Procedural Dribbling 3D Basketball (hidden briefly during two-hand celebrations)
    const showHeldBall =
      Boolean(heldBall) &&
      ft <= 0.01 &&
      (isHoldingShot || sz < 0.35) &&
      !(activeCelebration && celebWeight > 0.26);
    if (showHeldBall && heldBall) {
      this.ballGroup.visible = true;
      const effectiveSkin: BallSkinId = this.isGhost ? 'classic_leather' : ballSkin;
      const texKey = `${effectiveSkin}_${heldBall.isMoney ? 'M' : 'R'}_${this.isGhost ? 'G' : 'L'}`;
      if (texKey !== this.lastBallTexKey) {
        this.lastBallTexKey = texKey;
        const bTex = getBasketballTextures(effectiveSkin, heldBall.isMoney, this.isGhost, this.maxAniso);
        this.ballMat.map = bTex.colorMap;
        this.ballMat.bumpMap = bTex.bumpMap;
        const skinCfg = getBallSkinConfig(effectiveSkin);
        if (!this.isGhost && skinCfg.alwaysTrail) {
          this.ballMat.emissive.set(skinCfg.palette.glowHex);
          this.ballMat.emissiveIntensity = 0.28;
        } else {
          this.ballMat.emissive.set('#000000');
          this.ballMat.emissiveIntensity = 0;
        }
        if (effectiveSkin === 'championship_gold' && !this.isGhost) {
          this.ballMat.metalness = 0.85;
          this.ballMat.roughness = 0.22;
        } else {
          this.ballMat.metalness = 0.08;
          this.ballMat.roughness = 0.54;
        }
        this.ballMat.needsUpdate = true;
      }

      if (effectiveDribbling) {
        const dribbleBallPos: Vec3 = {
          x: sx + rx * dribbleLat + fx * dribbleFwd,
          y: sy + ry * dribbleLat + fy * dribbleFwd,
          z: sz + BALL_RADIUS + dribbleBounce * dribblePeakZ,
        };
        const squash = dribbleBounce < 0.09 ? 1 - (0.09 - dribbleBounce) * 1.15 : 1;
        this.ballGroup.position.set(dribbleBallPos.x, dribbleBallPos.z, -dribbleBallPos.y);
        this.ballGroup.scale.set(2 - squash, squash, 2 - squash);
        this.ballMesh.rotation.x = clockTime * (5.0 + dribbleTier * 2.3);
        this.ballMesh.rotation.z = -dribbleLat * 0.45 - dribbleLatVel * 0.14;

        const proximity = 1 - dribbleBounce * 0.55;
        const bShadowScale = BALL_RADIUS * 2.45 * (0.78 + 0.32 * (1 - dribbleBounce));
        this.ballShadow.visible = true;
        this.ballShadow.position.set(dribbleBallPos.x, 0.018, -dribbleBallPos.y);
        this.ballShadow.scale.set(bShadowScale, 1, bShadowScale);
        (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = 0.56 * proximity;

        if (dribbleBounce < 0.18) {
          const rScale = BALL_RADIUS * (1.35 + (0.18 - dribbleBounce) * 2.1);
          this.ballDribbleRipple.visible = true;
          this.ballDribbleRipple.position.set(dribbleBallPos.x, 0.024, -dribbleBallPos.y);
          this.ballDribbleRipple.scale.set(rScale, 1, rScale);
          this.dribbleRippleMat.color.set(
            dribbleTier >= 3 ? '#F59E0B' : dribbleTier >= 2 ? '#F9631C' : '#FFFFFF'
          );
          this.dribbleRippleMat.opacity = (0.18 - dribbleBounce) * 2.8;
        } else {
          this.ballDribbleRipple.visible = false;
        }
      } else {
        const heldBallPos: Vec3 = {
          x: handRWorld.x * 0.56 + wristRWorld.x * 0.14 + handLWorld.x * 0.3 + fx * 0.12,
          y: handRWorld.y * 0.56 + wristRWorld.y * 0.14 + handLWorld.y * 0.3 + fy * 0.12,
          z: handRWorld.z + BALL_RADIUS * 0.85,
        };
        this.ballGroup.position.set(heldBallPos.x, heldBallPos.z, -heldBallPos.y);
        this.ballGroup.scale.set(1, 1, 1);
        this.ballMesh.rotation.x = 0.35 + (isHoldingShot ? shotRiseProgress * 0.45 : 0);
        this.ballMesh.rotation.y = Math.atan2(fx, fy);
        this.ballShadow.visible = false;
        this.ballDribbleRipple.visible = false;
      }
    } else {
      this.ballGroup.visible = false;
      this.ballShadow.visible = false;
      this.ballDribbleRipple.visible = false;
    }
  }

  public dispose(): void {
    for (const g of this.geometriesToDispose) g.dispose();
    for (const m of this.materialsToDispose) m.dispose();
  }
}
