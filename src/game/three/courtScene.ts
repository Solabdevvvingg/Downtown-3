import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getBallSkinConfig } from '../ballSkins';
import {
  BACKBOARD_BOTTOM_Z,
  BACKBOARD_TOP_Z,
  BACKBOARD_WIDTH,
  BACKBOARD_Y,
  BALL_RADIUS,
  getRackBallCount,
  getSlotIndex,
  HOOP_POS,
  RACK_CONFIGS,
  RIM_RADIUS,
  STAMINA_EXHAUSTED_THRESHOLD,
} from '../constants';
import { CourtThemeConfig, getCourtThemeConfig } from '../courts';
import { RenderState } from '../renderer';
import { BallSkinId, CourtThemeId, Vec3 } from '../types';
import { ThreeAthleteRig } from './athleteMesh';
import {
  COURT_MIN_Y,
  COURT_WORLD_LENGTH,
  COURT_WORLD_WIDTH,
  disposeAllProceduralTextures,
  getBasketballTextures,
  getContactShadowTexture,
  getCourtTextures,
} from './textures';

const MAX_ACTIVE_BALLS = 8;
const MAX_TRAIL_INSTANCES = 192;
const MAX_PARTICLE_INSTANCES = 260;
const MAX_TRAJ_DOTS = 56;
const CROWD_INSTANCE_COUNT = 264;
const NET_STRANDS = 12;
const NET_TIERS = 4; // rim ring -> upper mid -> lower mid -> bottom exit

const _dummyObj = new THREE.Object3D();
const _colorTmp = new THREE.Color();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);
const _quatTmp = new THREE.Quaternion();
const _baseRimColor = new THREE.Color('#7dd3fc');
const _clutchRimColor = new THREE.Color('#fb7185');
const _clutchKeyColor = new THREE.Color('#ffd09b');
const _baseBgColor = new THREE.Color('#090d16');
const _clutchBgColor = new THREE.Color('#030408');
const _clutchStandColor = new THREE.Color('#05070c');
const _baseApronColor = new THREE.Color('#ffffff');
const _clutchApronColor = new THREE.Color('#5b6478');
const _clutchConeGold = new THREE.Color('#f59e0b');
const _clutchConeCrimson = new THREE.Color('#ef4444');
const _clutchSpotGold = new THREE.Color('#fbbf24');
const _clutchSpotCrimson = new THREE.Color('#f97316');
const _tmpConeColor = new THREE.Color();
let activeEngineCount = 0;

interface CrowdSeatSpec {
  x: number;
  y: number;
  z: number;
  rotY: number;
  phase: number;
  baseScaleY: number;
  colorHex: number;
}

interface ActiveBallVisual {
  group: THREE.Group;
  ballMesh: THREE.Mesh;
  ballMat: THREE.MeshStandardMaterial;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  shadowMesh: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  currentTexKey: string;
}

interface RackVisual {
  group: THREE.Group;
  frameMat: THREE.MeshStandardMaterial;
  spotRing: THREE.Mesh;
  spotRingMat: THREE.MeshBasicMaterial;
  balls: {
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    texKey: string;
  }[];
}

export function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rawRenderer = String(
      dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) ?? ''
    );
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rawRenderer);
  } catch {
    return false;
  }
}

export class ThreeCourtEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly isSoftwareGl: boolean;
  public readonly maxAnisotropy: number;

  private readonly container: HTMLElement;
  private readonly envRT: THREE.WebGLRenderTarget | null = null;
  private readonly fog: THREE.Fog;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly clutchSpotLight: THREE.SpotLight;
  private readonly baseKeyColor = new THREE.Color('#fff2dc');
  private readonly baseStandColor = new THREE.Color('#141c2b');
  private readonly baseConePrimary = new THREE.Color('#ffe0b2');
  private readonly baseConeSecondary = new THREE.Color('#7dd3fc');

  // Court & Arena
  private readonly courtMesh: THREE.Mesh;
  private readonly courtMat: THREE.MeshStandardMaterial;
  private readonly apronMesh: THREE.Mesh;
  private readonly apronMat: THREE.MeshStandardMaterial;
  private readonly heatBeaconRing: THREE.Mesh;
  private readonly heatBeaconMat: THREE.MeshBasicMaterial;
  private readonly stadiumGroup: THREE.Group;
  private readonly standTierMat: THREE.MeshStandardMaterial;
  private readonly fenceGroup: THREE.Group;
  private readonly spotlightCones: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    baseRotZ: number;
    phase: number;
  }[] = [];

  // Instanced crowd & flashbulbs
  private readonly crowdMesh: THREE.InstancedMesh;
  private readonly crowdSeats: CrowdSeatSpec[] = [];
  private readonly flashMesh: THREE.InstancedMesh;

  // Hoop Stanchion & Dynamic Net
  private readonly hoopRoot: THREE.Group;
  private readonly stanchionMat: THREE.MeshStandardMaterial;
  private readonly backboardGlassMat: THREE.MeshPhysicalMaterial;
  private readonly backboardTrimMat: THREE.MeshStandardMaterial;
  private readonly rimMesh: THREE.Mesh;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly rimBraceMat: THREE.MeshStandardMaterial;
  private readonly netPositions: Float32Array;
  private readonly netGeo: THREE.BufferGeometry;
  private readonly netMat: THREE.LineBasicMaterial;
  private readonly netLines: THREE.LineSegments;

  // Racks & Pending Rack Balls
  private readonly racksGroup: THREE.Group;
  private readonly rackVisuals: RackVisual[] = [];

  // Athletes
  private readonly shooterRig: ThreeAthleteRig;
  private readonly ghostRig: ThreeAthleteRig;

  // Active Balls, Trails, Trajectory, Particles
  private readonly activeBallPool: ActiveBallVisual[] = [];
  private readonly trailInstanced: THREE.InstancedMesh;
  private readonly particleInstanced: THREE.InstancedMesh;
  private readonly trajDotsInstanced: THREE.InstancedMesh;
  private readonly trajRimRing: THREE.Mesh;
  private readonly trajRimRingMat: THREE.MeshBasicMaterial;

  // Shared Geometries for cleanup
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];

  private currentThemeId: CourtThemeId | null = null;
  private currentWidth = 0;
  private currentHeight = 0;
  private currentDpr = 1;
  private disposed = false;
  private contextLost = false;
  private hasCompiled = false;
  private completedRenderFrames = 0;
  private softwareRenderInFlight = false;
  private softwareFinishTimer = 0;

  private readonly handleWebGLContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.contextLost = true;
    this.softwareRenderInFlight = false;
  };

  private readonly handleWebGLContextRestored = (): void => {
    this.contextLost = false;
    this.hasCompiled = false;
    this.completedRenderFrames = 0;
    this.currentThemeId = null;
    this.currentWidth = 0;
    this.currentHeight = 0;
    this.softwareRenderInFlight = false;
  };

  constructor(container: HTMLElement, isMobilePerf = false) {
    activeEngineCount += 1;
    this.container = container;

    // 1. Create WebGLRenderer (initial antialias; re-tuned if software GL detected)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isMobilePerf,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.isSoftwareGl = detectSoftwareWebGL(this.renderer);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAnisotropy = this.isSoftwareGl
      ? 1
      : Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);

    this.renderer.setClearColor('#090d16', 1);

    const dom = this.renderer.domElement;
    dom.style.position = 'absolute';
    dom.style.inset = '0';
    dom.style.display = 'block';
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.pointerEvents = 'none';
    dom.addEventListener('webglcontextlost', this.handleWebGLContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleWebGLContextRestored, false);
    this.container.appendChild(dom);

    // 2. Scene, Fog & Camera
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#090d16');
    this.fog = new THREE.Fog('#090d16', 58, 155);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.8, 260);

    // 3. Studio PBR Environment via PMREM + RoomEnvironment (non-fatal on restricted mobile GPUs)
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = pmrem.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRT.texture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      this.envRT = null;
      this.scene.environment = null;
    }

    // 4. Studio Arena Lighting
    this.hemiLight = new THREE.HemisphereLight('#a5c8ff', '#1b2030', 0.65);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff2dc', 2.45);
    this.keyLight.position.set(16, 36, -6);
    this.keyLight.target.position.set(0, 0, -12);
    this.scene.add(this.keyLight.target);
    if (!this.isSoftwareGl) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(isMobilePerf ? 1024 : 2048, isMobilePerf ? 1024 : 2048);
      this.keyLight.shadow.camera.left = -30;
      this.keyLight.shadow.camera.right = 30;
      this.keyLight.shadow.camera.top = 34;
      this.keyLight.shadow.camera.bottom = -34;
      this.keyLight.shadow.camera.near = 6;
      this.keyLight.shadow.camera.far = 90;
      this.keyLight.shadow.bias = -0.0005;
      this.keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#7dd3fc', 0.95);
    this.rimLight.position.set(-18, 20, 26);
    this.scene.add(this.rimLight);

    this.clutchSpotLight = new THREE.SpotLight('#fbbf24', 0, 78, Math.PI / 5, 0.72, 1.35);
    this.clutchSpotLight.position.set(0, 32, -8);
    this.clutchSpotLight.target.position.set(0, 1.5, -7);
    this.scene.add(this.clutchSpotLight.target);
    this.scene.add(this.clutchSpotLight);

    // 5. Floor Apron + Court Plane
    const apronGeo = new THREE.PlaneGeometry(190, 190);
    this.sharedGeos.push(apronGeo);
    this.apronMat = new THREE.MeshStandardMaterial({
      color: '#141c2b',
      roughness: 0.84,
      metalness: 0.04,
    });
    this.sharedMats.push(this.apronMat);
    this.apronMesh = new THREE.Mesh(apronGeo, this.apronMat);
    this.apronMesh.rotation.x = -Math.PI / 2;
    this.apronMesh.position.set(0, 0, -18);
    this.apronMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(this.apronMesh);

    const courtGeo = new THREE.PlaneGeometry(COURT_WORLD_WIDTH, COURT_WORLD_LENGTH);
    this.sharedGeos.push(courtGeo);
    this.courtMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.34,
      metalness: 0.05,
    });
    this.sharedMats.push(this.courtMat);
    this.courtMesh = new THREE.Mesh(courtGeo, this.courtMat);
    this.courtMesh.rotation.x = -Math.PI / 2;
    // Game Y in [-4.2, 42.8] maps to Three.js Z in [-42.8, +4.2], center Z = -19.3
    this.courtMesh.position.set(0, 0.015, -(COURT_MIN_Y + COURT_WORLD_LENGTH * 0.5));
    this.courtMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(this.courtMesh);

    // Heat Check floor beacon under shifting hoop
    const beaconGeo = new THREE.RingGeometry(1.02, 1.24, 32);
    this.sharedGeos.push(beaconGeo);
    this.heatBeaconMat = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.sharedMats.push(this.heatBeaconMat);
    this.heatBeaconRing = new THREE.Mesh(beaconGeo, this.heatBeaconMat);
    this.heatBeaconRing.rotation.x = -Math.PI / 2;
    this.heatBeaconRing.position.set(0, 0.035, 0);
    this.heatBeaconRing.visible = false;
    this.scene.add(this.heatBeaconRing);

    // 6. Stadium Bowl, Rafters, Spotlights & Chain-Link Fence
    this.stadiumGroup = new THREE.Group();
    this.standTierMat = new THREE.MeshStandardMaterial({
      color: '#0d111a',
      roughness: 0.88,
      metalness: 0.08,
    });
    this.sharedMats.push(this.standTierMat);
    this.buildStadiumBowl();
    this.scene.add(this.stadiumGroup);

    this.fenceGroup = new THREE.Group();
    this.buildChainLinkFence();
    this.fenceGroup.visible = false;
    this.scene.add(this.fenceGroup);

    // 7. Instanced Cheering Crowd & Camera Flashbulbs
    const crowdGeo = new THREE.CapsuleGeometry(0.44, 0.85, 4, 8);
    this.sharedGeos.push(crowdGeo);
    const crowdMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.78,
      metalness: 0.04,
    });
    this.sharedMats.push(crowdMat);
    this.crowdMesh = new THREE.InstancedMesh(crowdGeo, crowdMat, CROWD_INSTANCE_COUNT);
    this.crowdMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.populateCrowdSeats();
    this.scene.add(this.crowdMesh);

    const flashGeo = new THREE.OctahedronGeometry(0.42, 0);
    this.sharedGeos.push(flashGeo);
    const flashMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sharedMats.push(flashMat);
    this.flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, 16);
    this.flashMesh.count = 0;
    this.flashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.flashMesh);

    // 8. Composite Hoop Stanchion, Glass Backboard, Breakaway Rim & Dynamic 3D Net
    this.hoopRoot = new THREE.Group();
    this.stanchionMat = new THREE.MeshStandardMaterial({
      color: '#181d29',
      roughness: 0.42,
      metalness: 0.56,
    });
    this.backboardGlassMat = new THREE.MeshPhysicalMaterial({
      color: '#d8ecff',
      transparent: true,
      opacity: 0.34,
      roughness: 0.08,
      metalness: 0.05,
      reflectivity: 0.88,
      ior: 1.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.backboardTrimMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.25,
      metalness: 0.35,
      emissive: new THREE.Color('#000000'),
      emissiveIntensity: 0,
    });
    this.rimMat = new THREE.MeshStandardMaterial({
      color: '#f9631c',
      roughness: 0.28,
      metalness: 0.48,
    });
    this.rimBraceMat = new THREE.MeshStandardMaterial({
      color: '#e04e0d',
      roughness: 0.35,
      metalness: 0.52,
    });
    this.sharedMats.push(
      this.stanchionMat,
      this.backboardGlassMat,
      this.backboardTrimMat,
      this.rimMat,
      this.rimBraceMat
    );

    const rimGeo = new THREE.TorusGeometry(RIM_RADIUS, 0.06, 14, 36);
    this.sharedGeos.push(rimGeo);
    this.rimMesh = new THREE.Mesh(rimGeo, this.rimMat);
    this.rimMesh.rotation.x = Math.PI / 2;
    this.rimMesh.castShadow = !this.isSoftwareGl;

    // Woven 3D net segments (12 top-to-bottom strands * (NET_TIERS - 1) + horizontal rings)
    const segsPerStrand = NET_TIERS - 1;
    const totalNetSegments = NET_STRANDS * segsPerStrand * 2 + NET_STRANDS * (NET_TIERS - 1);
    this.netPositions = new Float32Array(totalNetSegments * 2 * 3);
    this.netGeo = new THREE.BufferGeometry();
    this.netGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.netPositions, 3).setUsage(THREE.DynamicDrawUsage)
    );
    this.sharedGeos.push(this.netGeo);
    this.netMat = new THREE.LineBasicMaterial({
      color: '#f8f4ec',
      transparent: true,
      opacity: 0.86,
    });
    this.sharedMats.push(this.netMat);
    this.netLines = new THREE.LineSegments(this.netGeo, this.netMat);

    this.buildCompositeHoop();
    this.scene.add(this.hoopRoot);

    // 9. 6 Composite Ball Racks + 26 Pending Basketballs
    this.racksGroup = new THREE.Group();
    this.buildBallRacks();
    this.scene.add(this.racksGroup);

    // 10. Articulated 3D Athletes (Shooter + PVP Ghost)
    this.shooterRig = new ThreeAthleteRig({
      isGhost: false,
      accentColor: '#00ffaa',
      maxAnisotropy: this.maxAnisotropy,
      castShadow: !this.isSoftwareGl,
    });
    this.scene.add(this.shooterRig.root);

    this.ghostRig = new ThreeAthleteRig({
      isGhost: true,
      accentColor: '#38bdf8',
      maxAnisotropy: this.maxAnisotropy,
      castShadow: false,
    });
    this.ghostRig.root.visible = false;
    this.scene.add(this.ghostRig.root);

    // 11. Active Balls Pool (in-air spinning 3D basketballs + halos + floor shadows)
    const ballSphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 22, 16);
    const haloGeo = new THREE.SphereGeometry(BALL_RADIUS * 1.45, 14, 10);
    const shadowPlaneGeo = new THREE.PlaneGeometry(BALL_RADIUS * 2.5, BALL_RADIUS * 2.5);
    this.sharedGeos.push(ballSphereGeo, haloGeo, shadowPlaneGeo);
    const contactShadowTex = getContactShadowTexture();

    for (let i = 0; i < MAX_ACTIVE_BALLS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const ballMat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.48,
        metalness: 0.08,
        bumpScale: 0.03,
      });
      const ballMesh = new THREE.Mesh(ballSphereGeo, ballMat);
      ballMesh.castShadow = !this.isSoftwareGl;
      group.add(ballMesh);

      const haloMat = new THREE.MeshBasicMaterial({
        color: '#f9631c',
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      haloMesh.visible = false;
      group.add(haloMesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const shadowMesh = new THREE.Mesh(shadowPlaneGeo, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      group.add(shadowMesh);

      this.sharedMats.push(ballMat, haloMat, shadowMat);
      this.scene.add(group);
      this.activeBallPool.push({
        group,
        ballMesh,
        ballMat,
        haloMesh,
        haloMat,
        shadowMesh,
        shadowMat,
        currentTexKey: '',
      });
    }

    // 12. 3D Ball Trail Beads (InstancedMesh)
    const trailGeo = new THREE.SphereGeometry(0.24, 10, 8);
    this.sharedGeos.push(trailGeo);
    const trailMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sharedMats.push(trailMat);
    this.trailInstanced = new THREE.InstancedMesh(trailGeo, trailMat, MAX_TRAIL_INSTANCES);
    this.trailInstanced.count = 0;
    this.trailInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.trailInstanced);

    // 13. 3D Particles Pool (InstancedMesh)
    const partGeo = new THREE.BoxGeometry(0.26, 0.14, 0.18);
    this.sharedGeos.push(partGeo);
    const partMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.92,
    });
    this.sharedMats.push(partMat);
    this.particleInstanced = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLE_INSTANCES);
    this.particleInstanced.count = 0;
    this.particleInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particleInstanced);

    // 14. 3D Shot Trajectory Arc Dots & Rim Cross Ring
    const trajGeo = new THREE.SphereGeometry(0.11, 10, 8);
    this.sharedGeos.push(trajGeo);
    const trajMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.88,
    });
    this.sharedMats.push(trajMat);
    this.trajDotsInstanced = new THREE.InstancedMesh(trajGeo, trajMat, MAX_TRAJ_DOTS);
    this.trajDotsInstanced.count = 0;
    this.trajDotsInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.trajDotsInstanced);

    const trajRingGeo = new THREE.TorusGeometry(0.24, 0.04, 8, 20);
    this.sharedGeos.push(trajRingGeo);
    this.trajRimRingMat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.sharedMats.push(this.trajRimRingMat);
    this.trajRimRing = new THREE.Mesh(trajRingGeo, this.trajRimRingMat);
    this.trajRimRing.rotation.x = Math.PI / 2;
    this.trajRimRing.visible = false;
    this.scene.add(this.trajRimRing);
  }

  private buildStadiumBowl(): void {
    // Raised arena perimeter wall + 3 stepped curved seating tiers along back & sides
    const tierConfigs = [
      { radius: 46, y: 1.5, h: 3.0, depth: 5.5 },
      { radius: 52, y: 4.5, h: 3.6, depth: 6.2 },
      { radius: 59, y: 8.2, h: 4.5, depth: 7.0 },
    ];
    for (const tc of tierConfigs) {
      const geo = new THREE.CylinderGeometry(tc.radius + tc.depth, tc.radius, tc.h, 36, 1, true);
      const deckGeo = new THREE.RingGeometry(tc.radius - 2.6, tc.radius + 0.4, 36);
      deckGeo.rotateX(-Math.PI * 0.5);
      this.sharedGeos.push(geo, deckGeo);
      const innerWallMat = new THREE.MeshStandardMaterial({
        color: '#0e131e',
        roughness: 0.9,
        metalness: 0.06,
        side: THREE.BackSide,
      });
      this.sharedMats.push(innerWallMat);
      const mesh = new THREE.Mesh(geo, innerWallMat);
      mesh.position.set(0, tc.y, -16);
      this.stadiumGroup.add(mesh);

      const deck = new THREE.Mesh(deckGeo, this.standTierMat);
      deck.position.set(0, tc.y - tc.h * 0.42, -16);
      this.stadiumGroup.add(deck);
    }

    // Back baseline courtside wall behind the hoop stanchion
    const dashWallGeo = new THREE.BoxGeometry(58, 2.2, 0.9);
    this.sharedGeos.push(dashWallGeo);
    const dashWallMat = new THREE.MeshStandardMaterial({
      color: '#0c111c',
      roughness: 0.72,
      metalness: 0.25,
    });
    this.sharedMats.push(dashWallMat);
    const dashWall = new THREE.Mesh(dashWallGeo, dashWallMat);
    dashWall.position.set(0, 1.1, 10.5);
    this.stadiumGroup.add(dashWall);

    // Overhead Rafters & Volumetric Spotlight Cones
    const trussGeo = new THREE.BoxGeometry(70, 0.9, 1.1);
    const housingGeo = new THREE.CylinderGeometry(0.7, 1.05, 1.1, 12);
    const coneGeo = new THREE.ConeGeometry(13.5, 42, 24, 1, true);
    this.sharedGeos.push(trussGeo, housingGeo, coneGeo);

    const trussMat = new THREE.MeshStandardMaterial({
      color: '#1b2232',
      roughness: 0.5,
      metalness: 0.65,
    });
    const housingMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      emissive: new THREE.Color('#fff5e0'),
      emissiveIntensity: 1.8,
      roughness: 0.25,
      metalness: 0.6,
    });
    this.sharedMats.push(trussMat, housingMat);

    const truss1 = new THREE.Mesh(trussGeo, trussMat);
    truss1.position.set(0, 32, -8);
    this.stadiumGroup.add(truss1);
    const truss2 = new THREE.Mesh(trussGeo, trussMat);
    truss2.position.set(0, 32, -26);
    this.stadiumGroup.add(truss2);

    const lightPositions = [
      { x: -16, y: 31.5, z: -8, rotZ: -0.24, phase: 0 },
      { x: 0, y: 32, z: -8, rotZ: 0, phase: 1.5 },
      { x: 16, y: 31.5, z: -8, rotZ: 0.24, phase: 3.1 },
    ];
    for (const lp of lightPositions) {
      const fix = new THREE.Mesh(housingGeo, housingMat);
      fix.position.set(lp.x, lp.y, lp.z);
      this.stadiumGroup.add(fix);

      const coneMat = new THREE.MeshBasicMaterial({
        color: '#ffe0b2',
        transparent: true,
        opacity: 0.055,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.sharedMats.push(coneMat);
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lp.x, lp.y - 21, lp.z);
      cone.rotation.z = lp.rotZ;
      this.stadiumGroup.add(cone);
      this.spotlightCones.push({
        mesh: cone,
        mat: coneMat,
        baseRotZ: lp.rotZ,
        phase: lp.phase,
      });
    }
  }

  private buildChainLinkFence(): void {
    const postGeo = new THREE.CylinderGeometry(0.14, 0.14, 10, 8);
    const railGeo = new THREE.CylinderGeometry(0.08, 0.08, 66, 8);
    const meshBandGeo = new THREE.PlaneGeometry(66, 9);
    this.sharedGeos.push(postGeo, railGeo, meshBandGeo);

    const fenceMetalMat = new THREE.MeshStandardMaterial({
      color: '#64748b',
      roughness: 0.45,
      metalness: 0.72,
    });
    const wireMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.5,
      metalness: 0.65,
      wireframe: true,
      transparent: true,
      opacity: 0.42,
    });
    this.sharedMats.push(fenceMetalMat, wireMat);

    // Baseline fence behind hoop (game Y = -9.5 -> Three.js Z = +9.5)
    for (let x = -30; x <= 30; x += 7.5) {
      const post = new THREE.Mesh(postGeo, fenceMetalMat);
      post.position.set(x, 5, 9.5);
      this.fenceGroup.add(post);
    }
    const topRail = new THREE.Mesh(railGeo, fenceMetalMat);
    topRail.rotation.z = Math.PI / 2;
    topRail.position.set(0, 9.8, 9.5);
    this.fenceGroup.add(topRail);

    const band = new THREE.Mesh(meshBandGeo, wireMat);
    band.position.set(0, 5, 9.5);
    this.fenceGroup.add(band);

    // Side fences along X = -31 & +31
    for (const sx of [-31, 31]) {
      for (let z = 9; z >= -48; z -= 8) {
        const post = new THREE.Mesh(postGeo, fenceMetalMat);
        post.position.set(sx, 5, z);
        this.fenceGroup.add(post);
      }
      const sideRail = new THREE.Mesh(railGeo, fenceMetalMat);
      sideRail.rotation.x = Math.PI / 2;
      sideRail.position.set(sx, 9.8, -19);
      this.fenceGroup.add(sideRail);

      const sideBand = new THREE.Mesh(meshBandGeo, wireMat);
      sideBand.rotation.y = Math.PI / 2;
      sideBand.position.set(sx, 5, -19);
      this.fenceGroup.add(sideBand);
    }
  }

  private populateCrowdSeats(): void {
    const paletteHexes = [0x334155, 0x475569, 0x1e293b, 0x64748b, 0x7c2d12, 0x1e3a8a];
    let idx = 0;
    const rows = [
      { r: 44.5, y: 2.1 },
      { r: 49.5, y: 4.8 },
      { r: 55.5, y: 8.2 },
    ];
    for (const row of rows) {
      const count = 88;
      for (let i = 0; i < count && idx < CROWD_INSTANCE_COUNT; i++) {
        const angle = (i / count) * Math.PI * 2;
        const x = Math.cos(angle) * row.r;
        const z = -16 + Math.sin(angle) * row.r;
        const seed = Math.sin(idx * 17.31) * 43758.54;
        const frac = seed - Math.floor(seed);
        const colorHex = paletteHexes[idx % paletteHexes.length];
        this.crowdSeats.push({
          x,
          y: row.y,
          z,
          rotY: Math.atan2(-x, -16 - z),
          phase: frac * Math.PI * 2,
          baseScaleY: 0.85 + frac * 0.35,
          colorHex,
        });
        _colorTmp.setHex(colorHex);
        this.crowdMesh.setColorAt(idx, _colorTmp);
        idx++;
      }
    }
    this.crowdMesh.count = idx;
    if (this.crowdMesh.instanceColor) {
      this.crowdMesh.instanceColor.needsUpdate = true;
    }
  }

  private buildCompositeHoop(): void {
    const backboardRelZ = -(BACKBOARD_Y - HOOP_POS.y); // +1.25 in Three.js Z (behind hoop)
    const stanchionZ = backboardRelZ + 3.8; // further back along +Z (game Y = -5.05)

    // 1. Padded Base Block
    const padGeo = new THREE.BoxGeometry(2.6, 4.4, 2.4);
    this.sharedGeos.push(padGeo);
    const padMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.72,
      metalness: 0.08,
    });
    this.sharedMats.push(padMat);
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.set(0, 2.2, stanchionZ + 0.4);
    padMesh.castShadow = !this.isSoftwareGl;
    padMesh.receiveShadow = !this.isSoftwareGl;
    this.hoopRoot.add(padMesh);

    // 2. Main Vertical Steel Post
    const mastGeo = new THREE.BoxGeometry(0.92, 11.4, 0.92);
    this.sharedGeos.push(mastGeo);
    const mastMesh = new THREE.Mesh(mastGeo, this.stanchionMat);
    mastMesh.position.set(0, 5.7, stanchionZ);
    mastMesh.castShadow = !this.isSoftwareGl;
    this.hoopRoot.add(mastMesh);

    // 3. Diagonal Support Brace + Horizontal Extension Boom
    const boomGeo = new THREE.BoxGeometry(0.65, 0.65, 3.8);
    const diagGeo = new THREE.BoxGeometry(0.45, 0.45, 3.6);
    this.sharedGeos.push(boomGeo, diagGeo);
    const boomMesh = new THREE.Mesh(boomGeo, this.stanchionMat);
    boomMesh.position.set(0, 11.2, backboardRelZ + 1.9);
    boomMesh.castShadow = !this.isSoftwareGl;
    this.hoopRoot.add(boomMesh);

    const diagMesh = new THREE.Mesh(diagGeo, this.stanchionMat);
    diagMesh.position.set(0, 9.7, backboardRelZ + 2.1);
    diagMesh.rotation.x = 0.68;
    this.hoopRoot.add(diagMesh);

    // 4. Tempered Glass Backboard + Outer Frame + Shooter's Square
    const bbH = BACKBOARD_TOP_Z - BACKBOARD_BOTTOM_Z;
    const bbCenterY = (BACKBOARD_TOP_Z + BACKBOARD_BOTTOM_Z) * 0.5;
    const glassGeo = new THREE.BoxGeometry(BACKBOARD_WIDTH, bbH, 0.12);
    this.sharedGeos.push(glassGeo);
    const glassMesh = new THREE.Mesh(glassGeo, this.backboardGlassMat);
    glassMesh.position.set(0, bbCenterY, backboardRelZ);
    this.hoopRoot.add(glassMesh);

    const railThick = 0.1;
    const hRailGeo = new THREE.BoxGeometry(BACKBOARD_WIDTH + railThick * 2, railThick, 0.16);
    const vRailGeo = new THREE.BoxGeometry(railThick, bbH, 0.16);
    this.sharedGeos.push(hRailGeo, vRailGeo);

    const topRail = new THREE.Mesh(hRailGeo, this.backboardTrimMat);
    topRail.position.set(0, BACKBOARD_TOP_Z, backboardRelZ);
    const botRail = new THREE.Mesh(hRailGeo, this.backboardTrimMat);
    botRail.position.set(0, BACKBOARD_BOTTOM_Z, backboardRelZ);
    const leftRail = new THREE.Mesh(vRailGeo, this.backboardTrimMat);
    leftRail.position.set(-BACKBOARD_WIDTH * 0.5, bbCenterY, backboardRelZ);
    const rightRail = new THREE.Mesh(vRailGeo, this.backboardTrimMat);
    rightRail.position.set(BACKBOARD_WIDTH * 0.5, bbCenterY, backboardRelZ);
    this.hoopRoot.add(topRail, botRail, leftRail, rightRail);

    // Shooter's inner target box (X in [-1, 1], Y in [10.0, 11.5])
    const sqHGeo = new THREE.BoxGeometry(2.06, 0.08, 0.05);
    const sqVGeo = new THREE.BoxGeometry(0.08, 1.5, 0.05);
    this.sharedGeos.push(sqHGeo, sqVGeo);
    const sqZ = backboardRelZ - 0.08;
    const sqTop = new THREE.Mesh(sqHGeo, this.backboardTrimMat);
    sqTop.position.set(0, 11.5, sqZ);
    const sqBot = new THREE.Mesh(sqHGeo, this.backboardTrimMat);
    sqBot.position.set(0, 10.0, sqZ);
    const sqL = new THREE.Mesh(sqVGeo, this.backboardTrimMat);
    sqL.position.set(-1.0, 10.75, sqZ);
    const sqR = new THREE.Mesh(sqVGeo, this.backboardTrimMat);
    sqR.position.set(1.0, 10.75, sqZ);
    this.hoopRoot.add(sqTop, sqBot, sqL, sqR);

    // 5. Rim Mounting Bracket + Rim + Dynamic 3D Net
    const braceGeo = new THREE.BoxGeometry(0.55, 0.24, backboardRelZ - RIM_RADIUS + 0.14);
    this.sharedGeos.push(braceGeo);
    const braceMesh = new THREE.Mesh(braceGeo, this.rimBraceMat);
    braceMesh.position.set(0, HOOP_POS.z, (backboardRelZ + RIM_RADIUS) * 0.5);
    this.hoopRoot.add(braceMesh);

    this.rimMesh.position.set(0, HOOP_POS.z, 0);
    this.hoopRoot.add(this.rimMesh);
    this.hoopRoot.add(this.netLines);
  }

  private buildBallRacks(): void {
    const rackBallGeo = new THREE.SphereGeometry(BALL_RADIUS, 18, 12);
    const spotRingGeo = new THREE.RingGeometry(0.95, 1.15, 28);
    const legGeo = new THREE.CylinderGeometry(0.075, 0.09, 2.68, 10);
    const footGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.12, 12);
    const skidGeo = new THREE.BoxGeometry(0.22, 0.09, 0.92);
    const saddleGeo = new THREE.BoxGeometry(0.16, 0.12, 0.54);
    const railGeo = new THREE.CylinderGeometry(0.055, 0.055, 4.18, 10);
    const tieBarGeo = new THREE.CylinderGeometry(0.048, 0.048, 4.08, 8);
    const dividerGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.42, 6);
    const endStopGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.16, 10);
    const pedBaseGeo = new THREE.CylinderGeometry(0.55, 0.65, 0.18, 16);
    const pedCollarGeo = new THREE.CylinderGeometry(0.13, 0.1, 0.16, 12);
    const pedCradleGeo = new THREE.TorusGeometry(0.28, 0.055, 8, 18);
    this.sharedGeos.push(
      rackBallGeo,
      spotRingGeo,
      legGeo,
      footGeo,
      skidGeo,
      saddleGeo,
      railGeo,
      tieBarGeo,
      dividerGeo,
      endStopGeo,
      pedBaseGeo,
      pedCollarGeo,
      pedCradleGeo
    );

    const basePadMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.78,
      metalness: 0.12,
    });
    this.sharedMats.push(basePadMat);

    const railTubeR = 0.055;
    const railOffsetZ = 0.21;
    const railBallCenterY =
      2.74 +
      Math.sqrt(
        Math.max(0.04, (BALL_RADIUS + railTubeR) * (BALL_RADIUS + railTubeR) - railOffsetZ * railOffsetZ)
      ) -
      0.008;
    const pedBallCenterY =
      2.78 +
      Math.sqrt(
        Math.max(0.04, (BALL_RADIUS + railTubeR) * (BALL_RADIUS + railTubeR) - 0.28 * 0.28)
      ) -
      0.006;

    for (let r = 0; r < RACK_CONFIGS.length; r++) {
      const rack = RACK_CONFIGS[r];
      const count = getRackBallCount(r);
      const isSinglePedestal = count === 1;
      const rx = rack.x + rack.rackOffsetX;
      const ry = rack.y + rack.rackOffsetY;

      const len = Math.hypot(rack.x, rack.y) || 1;
      const tx = -rack.y / len;
      const ty = rack.x / len;
      // Local +X rotated by rotation.y = yaw yields (cos(yaw), 0, -sin(yaw)),
      // matching Three.js tangent (tx, 0, -ty) when yaw = atan2(ty, tx).
      const yaw = Math.atan2(ty, tx);

      const group = new THREE.Group();
      const frameMat = new THREE.MeshStandardMaterial({
        color: isSinglePedestal ? '#f59e0b' : '#353e50',
        roughness: 0.36,
        metalness: 0.62,
      });
      this.sharedMats.push(frameMat);

      const frameGroup = new THREE.Group();
      frameGroup.position.set(rx, 0, -ry);
      frameGroup.rotation.y = yaw;

      if (isSinglePedestal) {
        const base = new THREE.Mesh(pedBaseGeo, basePadMat);
        base.position.set(0, 0.09, 0);
        base.receiveShadow = !this.isSoftwareGl;
        const post = new THREE.Mesh(legGeo, frameMat);
        post.position.set(0, 1.4, 0);
        post.castShadow = !this.isSoftwareGl;
        const collar = new THREE.Mesh(pedCollarGeo, basePadMat);
        collar.position.set(0, 2.72, 0);
        const cradle = new THREE.Mesh(pedCradleGeo, frameMat);
        cradle.rotation.x = Math.PI / 2;
        cradle.position.set(0, 2.78, 0);
        frameGroup.add(base, post, collar, cradle);
      } else {
        const railHalf = 2.04;
        for (const sx of [-railHalf, railHalf]) {
          // Floor T-skid + twin rubber pads
          const skid = new THREE.Mesh(skidGeo, basePadMat);
          skid.position.set(sx, 0.045, 0);
          skid.receiveShadow = !this.isSoftwareGl;
          frameGroup.add(skid);

          for (const fz of [-0.36, 0.36]) {
            const foot = new THREE.Mesh(footGeo, basePadMat);
            foot.position.set(sx, 0.06, fz);
            frameGroup.add(foot);
          }

          // Vertical upright column seated cleanly onto skid and welded into top saddle
          const leg = new THREE.Mesh(legGeo, frameMat);
          leg.position.set(sx, 1.38, 0);
          leg.castShadow = !this.isSoftwareGl;
          frameGroup.add(leg);

          // Top U-saddle crossbar joining the upright leg solidly to both horizontal rails
          const saddle = new THREE.Mesh(saddleGeo, frameMat);
          saddle.position.set(sx, 2.72, 0);
          saddle.castShadow = !this.isSoftwareGl;
          frameGroup.add(saddle);

          // Vertical end-stop caps at rail tips so balls sit cleanly within frame
          for (const sz of [-railOffsetZ, railOffsetZ]) {
            const cap = new THREE.Mesh(endStopGeo, basePadMat);
            cap.position.set(sx, 2.79, sz);
            frameGroup.add(cap);
          }
        }

        // Lower horizontal cross-brace tying left and right uprights together
        const tieBar = new THREE.Mesh(tieBarGeo, frameMat);
        tieBar.rotation.z = Math.PI / 2;
        tieBar.position.set(0, 0.72, 0);
        tieBar.castShadow = !this.isSoftwareGl;
        frameGroup.add(tieBar);

        // Twin parallel top ball rails welded across both saddles
        for (const sz of [-railOffsetZ, railOffsetZ]) {
          const topRail = new THREE.Mesh(railGeo, frameMat);
          topRail.rotation.z = Math.PI / 2;
          topRail.position.set(0, 2.74, sz);
          topRail.castShadow = !this.isSoftwareGl;
          frameGroup.add(topRail);
        }

        // Subtle cross-slot dividers separating each of the 5 balls cleanly inside the rails
        for (const dx of [-1.2, -0.4, 0.4, 1.2]) {
          const divider = new THREE.Mesh(dividerGeo, basePadMat);
          divider.rotation.x = Math.PI / 2;
          divider.position.set(dx, 2.74, 0);
          frameGroup.add(divider);
        }
      }
      group.add(frameGroup);

      // Court spot ring at shooter standing point
      const spotRingMat = new THREE.MeshBasicMaterial({
        color: '#00ffaa',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.sharedMats.push(spotRingMat);
      const spotRing = new THREE.Mesh(spotRingGeo, spotRingMat);
      spotRing.rotation.x = -Math.PI / 2;
      spotRing.position.set(rack.x, 0.03, -rack.y);
      spotRing.visible = false;
      group.add(spotRing);

      // Rack balls parented directly inside frameGroup so every ball rests aligned & flush on the rails
      const balls: RackVisual['balls'] = [];
      const ballRestY = isSinglePedestal ? pedBallCenterY : railBallCenterY;
      for (let b = 0; b < count; b++) {
        const u = (b - (count - 1) * 0.5) * 0.8;
        const mat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          roughness: 0.48,
          metalness: 0.08,
          bumpScale: 0.025,
        });
        this.sharedMats.push(mat);
        const mesh = new THREE.Mesh(rackBallGeo, mat);
        mesh.position.set(u, ballRestY, 0);
        mesh.rotation.set(b * 0.65, b * 1.1, 0);
        mesh.castShadow = !this.isSoftwareGl;
        frameGroup.add(mesh);
        balls.push({ mesh, mat, texKey: '' });
      }

      this.racksGroup.add(group);
      this.rackVisuals.push({
        group,
        frameMat,
        spotRing,
        spotRingMat,
        balls,
      });
    }
  }

  private applyTheme(theme: CourtThemeConfig): void {
    if (this.currentThemeId === theme.id) return;
    this.currentThemeId = theme.id;

    const palette = theme.palette;
    const courtTex = getCourtTextures(theme, this.maxAnisotropy);

    this.scene.background = new THREE.Color(palette.bgStops[1]);
    this.fog.color.set(palette.bgStops[1]);

    this.courtMat.map = courtTex.colorMap;
    this.courtMat.roughnessMap = courtTex.roughnessMap;
    this.courtMat.roughness = theme.id === 'street_asphalt' ? 0.92 : 0.42;
    this.courtMat.metalness = theme.id === 'neon_arena' ? 0.14 : 0.04;
    this.courtMat.needsUpdate = true;

    this.apronMat.map = courtTex.apronMap;
    this.apronMat.color.set('#ffffff');
    this.apronMat.needsUpdate = true;

    this.baseStandColor.set(palette.standBg);
    this.standTierMat.color.copy(this.baseStandColor);
    this.stanchionMat.color.set(palette.stanchionColor);
    this.rimBraceMat.color.set(palette.rimBraceColor);
    this.netMat.color.set(palette.threeArcColor === '#22D3EE' ? '#a5f3fc' : '#f8f4ec');

    this.fenceGroup.visible = Boolean(palette.isOutdoorFence);

    const [r1, g1, b1] = palette.spotlightPrimary.split(',').map((n) => Number(n.trim()) / 255);
    const [r2, g2, b2] = palette.spotlightSecondary.split(',').map((n) => Number(n.trim()) / 255);
    this.baseKeyColor.setRGB(
      Math.min(1, 0.45 + r1 * 0.55),
      Math.min(1, 0.45 + g1 * 0.55),
      Math.min(1, 0.45 + b1 * 0.55)
    );
    this.keyLight.color.copy(this.baseKeyColor);
    this.baseConePrimary.setRGB(r1, g1, b1);
    this.baseConeSecondary.setRGB(r2, g2, b2);
    for (let i = 0; i < this.spotlightCones.length; i++) {
      const cone = this.spotlightCones[i];
      if (i % 2 === 0) cone.mat.color.copy(this.baseConePrimary);
      else cone.mat.color.copy(this.baseConeSecondary);
    }
  }

  public setSize(width: number, height: number, dpr: number): void {
    if (this.disposed) return;
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    const safeDpr = this.isSoftwareGl ? 1 : Math.max(1, Math.min(2, dpr));

    if (
      this.currentWidth !== safeW ||
      this.currentHeight !== safeH ||
      Math.abs(this.currentDpr - safeDpr) > 0.01
    ) {
      this.currentWidth = safeW;
      this.currentHeight = safeH;
      this.currentDpr = safeDpr;
      this.renderer.setPixelRatio(safeDpr);
      this.renderer.setSize(safeW, safeH, false);
    }
  }

  public isContextLost(): boolean {
    if (this.disposed || this.contextLost) return true;
    try {
      const gl = this.renderer.getContext();
      return Boolean(gl && typeof gl.isContextLost === 'function' && gl.isContextLost());
    } catch {
      return true;
    }
  }

  public hasRenderedInitialScene(): boolean {
    if (this.isContextLost()) return false;
    if (!this.hasCompiled || this.completedRenderFrames < 2) return false;
    if (this.isSoftwareGl && this.softwareRenderInFlight) return false;
    return true;
  }

  /**
   * Non-blocking GPU fence check for software WebGL contexts so a slow software rasterizer
   * never accumulates deep queued frames. Returns true if safe to render this frame.
   */
  public canRenderFrame(): boolean {
    if (this.isContextLost()) return false;
    if (!this.isSoftwareGl) return true;
    if (!this.softwareRenderInFlight) return true;
    // Safety release after 120ms in case driver never signals sync object
    return performance.now() - this.softwareFinishTimer > 120;
  }

  private markRendered(): void {
    if (!this.isSoftwareGl) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function' && gl.SYNC_GPU_COMMANDS_COMPLETE !== undefined) {
      this.softwareRenderInFlight = true;
      this.softwareFinishTimer = performance.now();
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed || !sync) {
          this.softwareRenderInFlight = false;
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (
          status === gl.SIGNALED ||
          performance.now() - this.softwareFinishTimer > 120
        ) {
          gl.deleteSync(sync);
          this.softwareRenderInFlight = false;
        } else {
          setTimeout(poll, 4);
        }
      };
      setTimeout(poll, 4);
    }
  }

  private syncCamera(
    state: RenderState,
    width: number,
    height: number,
    shakePxX: number,
    shakePxY: number
  ): void {
    const cam = state.camera;
    const isPortrait = width < height;
    const baseFocal = isPortrait
      ? width >= 600
        ? Math.min(width * 0.78, height * 0.46)
        : Math.min(width * 0.86, height * 0.5)
      : Math.min(height * 0.58, width * 0.44);
    const focalPx = Math.max(12, cam.focalLength * baseFocal);
    const cy = isPortrait ? height * 0.45 : height * 0.48;

    const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan((height * 0.5) / focalPx));
    this.camera.fov = fovDeg;
    this.camera.aspect = width / height;
    this.camera.setViewOffset(
      width,
      height,
      -shakePxX,
      height * 0.5 - cy - shakePxY,
      width,
      height
    );
    this.camera.updateProjectionMatrix();

    this.camera.position.set(cam.pos.x, cam.pos.z, -cam.pos.y);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(cam.target.x, cam.target.z, -cam.target.y);
  }

  private updateLightingAndCrowd(state: RenderState): void {
    const theme = getCourtThemeConfig(state.courtTheme);
    const hypeBurst =
      state.crowdHypeTimer && state.crowdHypeDuration && state.crowdHypeTimer > 0
        ? Math.sin((state.crowdHypeTimer / state.crowdHypeDuration) * Math.PI)
        : 0;
    const isClockActive =
      state.mode !== 'HEAT_CHECK' &&
      state.mode !== 'PRACTICE' &&
      state.mode !== 'FAST_BREAK';
    const rawClutch =
      isClockActive && (state.phase === 'PLAYING' || state.phase === 'PAUSED')
        ? Math.max(0, Math.min(1, (10.0 - state.timeLeft) / 10.0))
        : 0;
    const dimFactor = Math.pow(rawClutch, 0.85);
    const finalUrgent = rawClutch > 0.5 ? Math.min(1, (rawClutch - 0.5) / 0.5) : 0;
    const clutchPulse =
      dimFactor > 0.01
        ? 0.92 + 0.08 * Math.sin(state.clockTime * (4.5 + finalUrgent * 4.5))
        : 1;

    this.keyLight.intensity = 2.45 * (1 - dimFactor * 0.34) + hypeBurst * 0.35;
    this.keyLight.color.lerpColors(this.baseKeyColor, _clutchKeyColor, dimFactor * 0.72);
    this.hemiLight.intensity = 0.65 * (1 - dimFactor * 0.68);
    this.rimLight.intensity = 0.95 * (1 - dimFactor * 0.28);
    this.rimLight.color.lerpColors(_baseRimColor, _clutchRimColor, dimFactor * 0.85);

    (this.scene.background as THREE.Color).lerpColors(
      _baseBgColor,
      _clutchBgColor,
      dimFactor * 0.88
    );
    this.fog.color.copy(this.scene.background as THREE.Color);
    this.fog.near = 58 - dimFactor * 16;
    this.fog.far = 155 - dimFactor * 36;
    this.standTierMat.color.lerpColors(
      this.baseStandColor,
      _clutchStandColor,
      dimFactor * 0.76
    );
    this.apronMat.color.lerpColors(_baseApronColor, _clutchApronColor, dimFactor * 0.55);

    this.clutchSpotLight.intensity = dimFactor * 42 * clutchPulse;
    this.clutchSpotLight.color.lerpColors(_clutchSpotGold, _clutchSpotCrimson, finalUrgent * 0.82);

    const sweep = hypeBurst > 0.02 ? Math.sin(state.clockTime * 4.5) * 0.08 * hypeBurst : 0;
    for (let i = 0; i < this.spotlightCones.length; i++) {
      const cone = this.spotlightCones[i];
      const isCenter = i === 1;
      const baseConeColor = i % 2 === 0 ? this.baseConePrimary : this.baseConeSecondary;
      if (dimFactor > 0.01) {
        _tmpConeColor.lerpColors(_clutchConeGold, _clutchConeCrimson, finalUrgent * 0.88);
        cone.mat.color.lerpColors(baseConeColor, _tmpConeColor, isCenter ? dimFactor * 0.95 : dimFactor * 0.7);
      } else {
        cone.mat.color.copy(baseConeColor);
      }

      const baseOp = isCenter
        ? (0.065 + dimFactor * 0.11) * clutchPulse
        : 0.05 * (1 - dimFactor * 0.68);
      cone.mat.opacity = baseOp + hypeBurst * 0.055;
      const coneScaleXZ = isCenter ? 1 + dimFactor * 0.16 : 1 - dimFactor * 0.15;
      cone.mesh.scale.set(coneScaleXZ, 1, coneScaleXZ);
      cone.mesh.rotation.z =
        cone.baseRotZ * (1 - dimFactor * 0.24) + (isCenter ? 0 : sweep * (i === 0 ? -1 : 1));
    }

    // Crowd bounce
    const bounceAmp =
      (0.14 + Math.min(0.45, state.streak * 0.06) + hypeBurst * 0.55) *
      (theme.id === 'street_asphalt' ? 1.15 : 1);
    const speed = 3.2 + Math.min(5, state.streak * 0.5) + hypeBurst * 5;
    for (let i = 0; i < this.crowdSeats.length; i++) {
      const seat = this.crowdSeats[i];
      const bob = Math.max(0, Math.sin(state.clockTime * speed + seat.phase)) * bounceAmp;
      _dummyObj.position.set(seat.x, seat.y + bob, seat.z);
      _dummyObj.rotation.set(0, seat.rotY, 0);
      _dummyObj.scale.set(1, seat.baseScaleY, 1);
      _dummyObj.updateMatrix();
      this.crowdMesh.setMatrixAt(i, _dummyObj.matrix);
    }
    this.crowdMesh.instanceMatrix.needsUpdate = true;

    // Flashbulbs in upper stands
    const flashCount = Math.min(16, state.flashbulbs.length);
    for (let i = 0; i < flashCount; i++) {
      const fb = state.flashbulbs[i];
      const angle = (fb.x - 0.5) * Math.PI * 1.45;
      const fx = Math.sin(angle) * 44;
      const fz = -14 - Math.cos(angle) * 32;
      const fy = 4 + (1 - fb.y) * 14;
      const t = Math.max(0, fb.life / fb.maxLife);
      const s = Math.sin(t * Math.PI) * (fb.size * 0.08);
      _dummyObj.position.set(fx, fy, fz);
      _dummyObj.rotation.set(state.clockTime * 3, state.clockTime * 2, 0);
      _dummyObj.scale.set(s, s, s);
      _dummyObj.updateMatrix();
      this.flashMesh.setMatrixAt(i, _dummyObj.matrix);
    }
    this.flashMesh.count = flashCount;
    this.flashMesh.instanceMatrix.needsUpdate = true;
  }

  private updateHoopAndNet(state: RenderState): void {
    const theme = getCourtThemeConfig(state.courtTheme);
    const hx = state.hoopPos.x;
    const hy = state.hoopPos.y;
    const oz = state.hoopPos.z - HOOP_POS.z;
    const shakeOffset = state.rimShake * Math.sin(state.clockTime * 55) * 0.06;

    this.hoopRoot.position.set(hx, oz, -hy);
    this.rimMesh.position.y = HOOP_POS.z + shakeOffset;
    this.rimMesh.rotation.z = state.rimShake * Math.sin(state.clockTime * 42) * 0.06;

    this.rimMat.color.set(state.mode === 'HEAT_CHECK' ? '#f59e0b' : theme.palette.rimColor);
    const isHeat = state.mode === 'HEAT_CHECK';
    this.backboardTrimMat.color.set(isHeat ? '#fde047' : theme.palette.threeArcColor);
    this.backboardTrimMat.emissive.set(
      isHeat ? '#f59e0b' : theme.palette.lineGlow ? theme.palette.threeArcColor : '#000000'
    );
    this.backboardTrimMat.emissiveIntensity = isHeat ? 0.55 : theme.palette.lineGlow ? 0.65 : 0;

    // Heat Check floor beacon
    if (isHeat) {
      const shiftDist = Math.hypot(hx - HOOP_POS.x, hy - HOOP_POS.y);
      const showBeacon = shiftDist > 0.15 || Math.abs(oz) > 0.1;
      this.heatBeaconRing.visible = showBeacon;
      if (showBeacon) {
        this.heatBeaconRing.position.set(hx, 0.035, -hy);
        this.heatBeaconMat.opacity = 0.42 + 0.18 * Math.sin(state.clockTime * 6);
      }
    } else {
      this.heatBeaconRing.visible = false;
    }

    // Dynamic 3D woven net vertex update (zero allocation)
    const whip = state.netWhip;
    const baseRimY = HOOP_POS.z + shakeOffset;
    let ptr = 0;

    const getNetNode = (sIdx: number, tier: number, out: THREE.Vector3) => {
      const a = (sIdx / NET_STRANDS) * Math.PI * 2;
      const tierFrac = tier / (NET_TIERS - 1);
      const swayAngle = a + tierFrac * whip * 0.28 * Math.sin(state.netWhipPhase + sIdx * 0.8);
      const radiusMult =
        tier === 0
          ? 1.0
          : tier === 1
            ? 0.8 + whip * 0.24
            : tier === 2
              ? 0.64 + whip * 0.34
              : 0.54 + whip * 0.38;
      const drop =
        tier === 0
          ? 0
          : tier === 1
            ? 0.46 - whip * 0.14
            : tier === 2
              ? 0.94 - whip * 0.28
              : 1.42 - whip * 0.42;
      const r = RIM_RADIUS * radiusMult;
      out.set(Math.cos(swayAngle) * r, baseRimY - drop, -Math.sin(swayAngle) * r);
    };

    for (let s = 0; s < NET_STRANDS; s++) {
      const sNext = (s + 1) % NET_STRANDS;
      for (let t = 0; t < NET_TIERS - 1; t++) {
        // Vertical / diagonal diamond cord 1
        getNetNode(s, t, _vA);
        getNetNode(t % 2 === 0 ? sNext : s, t + 1, _vB);
        this.netPositions[ptr++] = _vA.x;
        this.netPositions[ptr++] = _vA.y;
        this.netPositions[ptr++] = _vA.z;
        this.netPositions[ptr++] = _vB.x;
        this.netPositions[ptr++] = _vB.y;
        this.netPositions[ptr++] = _vB.z;

        // Opposing cross diamond cord 2
        getNetNode(s, t, _vA);
        getNetNode(t % 2 === 0 ? s : sNext, t + 1, _vB);
        this.netPositions[ptr++] = _vA.x;
        this.netPositions[ptr++] = _vA.y;
        this.netPositions[ptr++] = _vA.z;
        this.netPositions[ptr++] = _vB.x;
        this.netPositions[ptr++] = _vB.y;
        this.netPositions[ptr++] = _vB.z;

        // Horizontal hoop-tier cord
        getNetNode(s, t + 1, _vA);
        getNetNode(sNext, t + 1, _vB);
        this.netPositions[ptr++] = _vA.x;
        this.netPositions[ptr++] = _vA.y;
        this.netPositions[ptr++] = _vA.z;
        this.netPositions[ptr++] = _vB.x;
        this.netPositions[ptr++] = _vB.y;
        this.netPositions[ptr++] = _vB.z;
      }
    }
    const posAttr = this.netGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
  }

  private updateRacksAndRackBalls(state: RenderState): void {
    const theme = getCourtThemeConfig(state.courtTheme);
    const ballSkin: BallSkinId = state.ballSkin ?? 'classic_leather';

    for (let r = 0; r < RACK_CONFIGS.length; r++) {
      const rv = this.rackVisuals[r];
      const rackBallCount = getRackBallCount(r);
      const isSinglePedestal = rackBallCount === 1;
      const isActiveRack = state.phase !== 'TITLE' && r === state.currentRack;

      rv.frameMat.color.set(
        isActiveRack
          ? isSinglePedestal
            ? '#fde047'
            : theme.palette.rackActiveColor
          : isSinglePedestal
            ? '#f59e0b'
            : theme.palette.rackColor
      );

      if (isActiveRack && (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN')) {
        rv.spotRing.visible = true;
        const pulse = state.isMovingToRack ? 0.5 + 0.5 * Math.sin(state.clockTime * 11) : 0.72;
        rv.spotRingMat.color.set(
          state.isMovingToRack || isSinglePedestal ? '#fde047' : '#00ffaa'
        );
        rv.spotRingMat.opacity = state.isMovingToRack ? 0.38 + pulse * 0.42 : 0.55;
      } else {
        rv.spotRing.visible = false;
      }

      const startIdx = getSlotIndex(r, 0);
      for (let b = 0; b < rv.balls.length; b++) {
        const slot = state.ballsRecord[startIdx + b];
        const isCurrentlyInHands =
          isActiveRack &&
          b === state.currentBall &&
          (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN') &&
          !state.isMovingToRack;
        const rb = rv.balls[b];

        if (!slot || slot.status !== 'PENDING' || isCurrentlyInHands) {
          rb.mesh.visible = false;
          continue;
        }
        rb.mesh.visible = true;
        const key = `${ballSkin}_${slot.isMoney ? 'M' : 'R'}`;
        if (rb.texKey !== key) {
          rb.texKey = key;
          const tex = getBasketballTextures(ballSkin, slot.isMoney, false, this.maxAnisotropy);
          rb.mat.map = tex.colorMap;
          rb.mat.bumpMap = tex.bumpMap;
          rb.mat.emissive.set(
            slot.isMoney ? '#b45309' : ballSkin === 'fireball' ? '#b91c1c' : ballSkin === 'electric' ? '#0284c7' : '#000000'
          );
          rb.mat.emissiveIntensity = slot.isMoney ? 0.22 : ballSkin === 'classic_leather' ? 0 : 0.24;
          rb.mat.roughness = ballSkin === 'championship_gold' ? 0.26 : 0.52;
          rb.mat.metalness = ballSkin === 'championship_gold' ? 0.65 : 0.08;
          rb.mat.needsUpdate = true;
        }
      }
    }
  }

  private updateAthletes(state: RenderState): void {
    let heldBall: { isMoney: boolean } | null = null;
    if (state.phase === 'TITLE') {
      heldBall = { isMoney: false };
    } else if (
      (state.phase === 'PLAYING' || state.phase === 'COUNTDOWN') &&
      !state.isMovingToRack &&
      state.currentRack < RACK_CONFIGS.length &&
      state.currentBall < getRackBallCount(state.currentRack)
    ) {
      const slotIndex = getSlotIndex(state.currentRack, state.currentBall);
      const slot = state.ballsRecord[slotIndex];
      if (slot && slot.status === 'PENDING') {
        heldBall = { isMoney: slot.isMoney };
      }
    }

    const isDribbling =
      Boolean(heldBall) &&
      (state.shooterAnimState === 'DRIBBLING' ||
        (!state.isMovingToRack &&
          (state.runBlend ?? 0) < 0.1 &&
          !state.isHoldingShot &&
          state.followThroughAmount <= 0.05 &&
          state.shooterZ <= 0.08 &&
          (state.ballPickupBlend ?? 0) <= 0.05));

    this.shooterRig.update({
      pos: state.shooterPos,
      z: state.shooterZ,
      facing: state.shooterFacing,
      runPhase: state.runPhase,
      runBlend: state.runBlend,
      isMoving: state.isMovingToRack,
      isDribbling,
      dribbleBlend: state.dribbleBlend ?? (isDribbling ? 1 : 0),
      gatherAmount: state.gatherAmount,
      followThroughAmount: state.followThroughAmount,
      landingSquat: state.landingSquat ?? 0,
      ballPickupBlend: state.ballPickupBlend ?? 0,
      isHoldingShot: state.isHoldingShot,
      meterValue: state.meterValue,
      streak: state.streak,
      clockTime: state.clockTime,
      accentColor: state.avatarCustomisation?.accentColor ?? '#00ffaa',
      alpha: 1,
      heldBall,
      ballSkin: state.ballSkin ?? 'classic_leather',
      celebrationPose: state.celebrationPose ?? null,
      celebrationProgress: state.celebrationProgress ?? 0,
      celebrationStrength: state.celebrationStrength ?? 0,
      avatarCustomisation: state.avatarCustomisation,
      shooterName: state.shooterName,
      isGhost: false,
      isSoftwareGl: this.isSoftwareGl,
    });

    if (state.opponentGhost && state.opponentGhost.active) {
      this.ghostRig.root.visible = true;
      const g = state.opponentGhost;
      const ghostMoving = Boolean(g.isMoving);
      const ghostDribbling = !ghostMoving && g.z <= 0.08 && g.followThrough <= 0.05;
      this.ghostRig.update({
        pos: g.pos,
        z: g.z,
        facing: g.facing,
        runPhase: g.runPhase ?? 0,
        runBlend: g.runBlend ?? (ghostMoving ? 1 : 0),
        isMoving: ghostMoving,
        isDribbling: ghostDribbling,
        dribbleBlend: ghostDribbling ? 1 : 0,
        gatherAmount: 0,
        followThroughAmount: g.followThrough,
        isHoldingShot: false,
        meterValue: 0,
        streak: g.streak,
        clockTime: state.clockTime,
        accentColor: g.streak >= 6 ? '#fbbf24' : '#38bdf8',
        alpha: 0.58,
        heldBall: ghostDribbling ? { isMoney: false } : null,
        shooterName: g.name,
        isGhost: true,
        isSoftwareGl: this.isSoftwareGl,
      });
    } else {
      this.ghostRig.root.visible = false;
    }
  }

  private updateActiveBallsAndTrails(state: RenderState): void {
    const balls = state.activeBalls;
    let trailCount = 0;

    for (let i = 0; i < MAX_ACTIVE_BALLS; i++) {
      const av = this.activeBallPool[i];
      if (i >= balls.length) {
        av.group.visible = false;
        continue;
      }

      const b = balls[i];
      av.group.visible = true;
      const skinId: BallSkinId = b.ballSkin ?? state.ballSkin ?? 'classic_leather';
      const skinCfg = getBallSkinConfig(skinId);
      const isRemote = Boolean(b.isRemote);
      const texKey = `${skinId}_${b.isMoney ? 'M' : 'R'}_${isRemote ? 'G' : 'L'}`;
      if (av.currentTexKey !== texKey) {
        av.currentTexKey = texKey;
        const tex = getBasketballTextures(skinId, b.isMoney, isRemote, this.maxAnisotropy);
        av.ballMat.map = tex.colorMap;
        av.ballMat.bumpMap = tex.bumpMap;
        av.ballMat.transparent = isRemote;
        av.ballMat.opacity = isRemote ? 0.65 : 1;
        av.ballMat.roughness = skinId === 'championship_gold' ? 0.25 : 0.48;
        av.ballMat.metalness = skinId === 'championship_gold' ? 0.68 : 0.08;
        av.ballMat.emissive.set(
          b.isMoney
            ? '#f59e0b'
            : skinCfg.alwaysTrail
              ? skinCfg.palette.glowHex
              : '#000000'
        );
        av.ballMat.emissiveIntensity = isRemote
          ? 0.15
          : b.isMoney
            ? 0.26
            : skinCfg.alwaysTrail
              ? 0.36
              : 0;
        av.ballMat.needsUpdate = true;
      }

      const px = b.pos.x;
      const py = b.pos.z;
      const pz = -b.pos.y;
      av.ballMesh.position.set(px, py, pz);
      av.ballMesh.rotation.set(b.spinAngle, b.spinAngle * 0.22, 0);

      // Subtle glow halo for hot streaks or special ball skins
      const shotStreak = b.streakAtRelease ?? state.streak;
      const showHalo = !isRemote && (shotStreak >= 3 || skinCfg.alwaysTrail || b.isMoney);
      av.haloMesh.visible = showHalo;
      if (showHalo) {
        av.haloMesh.position.set(px, py, pz);
        av.haloMat.color.set(
          b.isMoney ? '#f59e0b' : skinCfg.alwaysTrail ? skinCfg.palette.glowHex : '#f9631c'
        );
        av.haloMat.opacity = 0.18 + 0.08 * Math.sin(state.clockTime * 14);
      }

      // Ground contact shadow beneath airborne ball
      const hFactor = Math.max(0.28, 1 - b.pos.z / 24);
      av.shadowMesh.position.set(px, 0.03, pz);
      av.shadowMesh.scale.set(hFactor * 1.4, hFactor * 1.4, 1);
      av.shadowMat.opacity = isRemote ? 0.2 : 0.46 * hFactor;

      // 3D flight trail beads along b.trail
      if (!isRemote && (shotStreak >= 3 || skinCfg.alwaysTrail) && b.trail.length >= 2) {
        const trailLen = b.trail.length;
        for (let t = 0; t < trailLen && trailCount < MAX_TRAIL_INSTANCES; t++) {
          const frac = (t + 1) / trailLen;
          const pt = b.trail[t];
          const beadScale = (0.35 + frac * 0.72) * (skinId === 'electric' ? 0.85 : 1);
          _dummyObj.position.set(pt.x, pt.z, -pt.y);
          _dummyObj.rotation.set(0, 0, 0);
          _dummyObj.scale.set(beadScale, beadScale, beadScale);
          _dummyObj.updateMatrix();
          this.trailInstanced.setMatrixAt(trailCount, _dummyObj.matrix);

          const colorHex =
            skinCfg.palette.trailParticles[t % skinCfg.palette.trailParticles.length] ??
            skinCfg.palette.glowHex;
          _colorTmp.set(colorHex);
          this.trailInstanced.setColorAt(trailCount, _colorTmp);
          trailCount++;
        }
      }
    }

    this.trailInstanced.count = trailCount;
    this.trailInstanced.instanceMatrix.needsUpdate = true;
    if (this.trailInstanced.instanceColor) {
      this.trailInstanced.instanceColor.needsUpdate = true;
    }
  }

  private updateParticles(state: RenderState): void {
    const pts = state.particles;
    let count = 0;

    for (let i = 0; i < pts.length && count < MAX_PARTICLE_INSTANCES; i++) {
      const p = pts[i];
      const t = Math.max(0, Math.min(1, p.life / p.maxLife));
      const baseScale = Math.max(0.18, p.size * 0.55 * (0.35 + 0.65 * t));

      _dummyObj.position.set(p.x, p.z, -p.y);
      if (p.shape === 'spark') {
        _vDir.set(p.vx, p.vz, -p.vy);
        if (_vDir.lengthSq() > 0.0001) {
          _vDir.normalize();
          _quatTmp.setFromUnitVectors(_upY, _vDir);
          _dummyObj.quaternion.copy(_quatTmp);
        } else {
          _dummyObj.rotation.set(0, 0, p.rot ?? 0);
        }
        _dummyObj.scale.set(baseScale * 0.45, baseScale * 2.2, baseScale * 0.45);
      } else if (p.shape === 'confetti') {
        _dummyObj.rotation.set((p.rot ?? 0) * 1.4, p.rot ?? 0, (p.rot ?? 0) * 0.7);
        _dummyObj.scale.set(baseScale * 1.4, baseScale * 0.25, baseScale * 0.9);
      } else {
        _dummyObj.rotation.set(0, 0, 0);
        _dummyObj.scale.set(baseScale, baseScale, baseScale);
      }

      _dummyObj.updateMatrix();
      this.particleInstanced.setMatrixAt(count, _dummyObj.matrix);

      // Strip rgba(...) cleanly into THREE.Color when needed
      if (p.color.startsWith('rgba(') || p.color.startsWith('rgb(')) {
        const parts = p.color.replace(/rgba?\(|\)/g, '').split(',');
        const r = (Number(parts[0]) || 244) / 255;
        const g = (Number(parts[1]) || 239) / 255;
        const b = (Number(parts[2]) || 230) / 255;
        _colorTmp.setRGB(r, g, b);
      } else {
        _colorTmp.set(p.color);
      }
      this.particleInstanced.setColorAt(count, _colorTmp);
      count++;
    }

    this.particleInstanced.count = count;
    this.particleInstanced.instanceMatrix.needsUpdate = true;
    if (this.particleInstanced.instanceColor) {
      this.particleInstanced.instanceColor.needsUpdate = true;
    }
  }

  private updateShotTrajectory(state: RenderState): void {
    const traj = state.lastShotTrajectory;
    if (!traj || traj.points.length < 2) {
      this.trajDotsInstanced.count = 0;
      this.trajRimRing.visible = false;
      return;
    }

    const fadeRemaining = traj.fadeAfter - traj.age;
    const globalFade = fadeRemaining < 0.7 ? Math.max(0, fadeRemaining / 0.7) : 1;
    if (globalFade <= 0.02) {
      this.trajDotsInstanced.count = 0;
      this.trajRimRing.visible = false;
      return;
    }

    const dotColorHex =
      traj.outcome === 'MADE'
        ? '#34d399'
        : traj.outcome === 'MISSED'
          ? '#fb7185'
          : traj.isMoney
            ? '#facc15'
            : '#38bdf8';

    // Sample evenly spaced dots along polyline points
    let count = 0;
    const pts = traj.points;
    let accum = 0;
    const spacing = 1.05;
    let nextDist = 0;

    for (let i = 0; i < pts.length - 1 && count < MAX_TRAJ_DOTS; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      if (segLen < 0.001) continue;
      while (nextDist <= accum + segLen && count < MAX_TRAJ_DOTS) {
        const localT = (nextDist - accum) / segLen;
        const wx = a.x + (b.x - a.x) * localT;
        const wy = a.y + (b.y - a.y) * localT;
        const wz = a.z + (b.z - a.z) * localT;
        const s = (0.7 + 0.35 * globalFade) * (traj.isMoney ? 1.15 : 1);
        _dummyObj.position.set(wx, wz, -wy);
        _dummyObj.rotation.set(0, 0, 0);
        _dummyObj.scale.set(s, s, s);
        _dummyObj.updateMatrix();
        this.trajDotsInstanced.setMatrixAt(count, _dummyObj.matrix);
        _colorTmp.set(dotColorHex);
        this.trajDotsInstanced.setColorAt(count, _colorTmp);
        count++;
        nextDist += spacing;
      }
      accum += segLen;
    }

    this.trajDotsInstanced.count = count;
    this.trajDotsInstanced.instanceMatrix.needsUpdate = true;
    if (this.trajDotsInstanced.instanceColor) {
      this.trajDotsInstanced.instanceColor.needsUpdate = true;
    }

    if (traj.rimCrossPoint) {
      this.trajRimRing.visible = true;
      this.trajRimRing.position.set(
        traj.rimCrossPoint.x,
        traj.rimCrossPoint.z,
        -traj.rimCrossPoint.y
      );
      this.trajRimRingMat.color.set(dotColorHex);
      this.trajRimRingMat.opacity = 0.85 * globalFade;
    } else {
      this.trajRimRing.visible = false;
    }
  }

  public render(
    width: number,
    height: number,
    dpr: number,
    state: RenderState
  ): { shakePxX: number; shakePxY: number } {
    const exhaustion =
      state.phase === 'PLAYING' && state.stamina < STAMINA_EXHAUSTED_THRESHOLD
        ? Math.max(
            0,
            Math.min(
              1,
              (STAMINA_EXHAUSTED_THRESHOLD - state.stamina) / STAMINA_EXHAUSTED_THRESHOLD
            )
          )
        : 0;

    let shakePxX = 0;
    let shakePxY = 0;
    if (state.screenShake > 0.01) {
      shakePxX += (Math.random() - 0.5) * state.screenShake * 10;
      shakePxY += (Math.random() - 0.5) * state.screenShake * 8;
    }
    if (exhaustion > 0.01) {
      const tremor = 0.35 + exhaustion * 0.65;
      shakePxX +=
        (Math.sin(state.clockTime * 19.3) * 1.45 + Math.cos(state.clockTime * 31.7) * 0.75) *
        tremor;
      shakePxY +=
        (Math.cos(state.clockTime * 16.7) * 1.15 + Math.sin(state.clockTime * 27.1) * 0.65) *
        tremor;
    }

    if (width < 2 || height < 2 || !this.canRenderFrame()) {
      return { shakePxX, shakePxY };
    }

    this.setSize(width, height, dpr);
    const theme = getCourtThemeConfig(state.courtTheme);
    this.applyTheme(theme);

    this.syncCamera(state, Math.max(1, width), Math.max(1, height), shakePxX, shakePxY);
    this.updateLightingAndCrowd(state);
    this.updateHoopAndNet(state);
    this.updateRacksAndRackBalls(state);
    this.updateAthletes(state);
    this.updateActiveBallsAndTrails(state);
    this.updateParticles(state);
    this.updateShotTrajectory(state);

    if (!this.hasCompiled) {
      this.hasCompiled = true;
      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.completedRenderFrames += 1;
    this.markRendered();

    return { shakePxX, shakePxY };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.softwareRenderInFlight = false;

    this.shooterRig.dispose();
    this.ghostRig.dispose();

    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    this.envRT?.dispose();
    activeEngineCount = Math.max(0, activeEngineCount - 1);
    if (activeEngineCount === 0) {
      disposeAllProceduralTextures();
    }

    const dom = this.renderer.domElement;
    dom.removeEventListener('webglcontextlost', this.handleWebGLContextLost, false);
    dom.removeEventListener('webglcontextrestored', this.handleWebGLContextRestored, false);
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
    this.renderer.dispose();
  }
}

export function computePredictedShotArcPoints(
  start: Vec3,
  vel: Vec3,
  wind: Vec3,
  gravity: number,
  steps = 28
): Vec3[] {
  const pts: Vec3[] = [];
  const dt = 0.055;
  let x = start.x;
  let y = start.y;
  let z = start.z;
  let vx = vel.x;
  let vy = vel.y;
  let vz = vel.z;
  for (let i = 0; i < steps; i++) {
    pts.push({ x, y, z });
    vx += wind.x * dt;
    vy += wind.y * dt;
    vz += gravity * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    if (z < 0) break;
  }
  return pts;
}
