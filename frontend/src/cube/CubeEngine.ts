import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { type Axis, type CubeSize, parseMove } from './notation';
import { type FaceDir, SimCube, formatHomeKey } from './simCube';

export type ColorKey = 'U' | 'D' | 'F' | 'B' | 'R' | 'L';

export const FACE_INFO: Record<ColorKey, { hex: number; name: string; css: string }> = {
  U: { hex: 0xffffff, name: 'Branca', css: '#f8fafc' },
  D: { hex: 0xffe600, name: 'Amarela', css: '#ffe600' },
  F: { hex: 0x00d957, name: 'Verde', css: '#22e58a' },
  B: { hex: 0x0066ff, name: 'Azul', css: '#38bdf8' },
  R: { hex: 0xff1e38, name: 'Vermelha', css: '#ff3b5c' },
  L: { hex: 0xff6d00, name: 'Laranja', css: '#ff8524' },
};

const STICKER_COLORS: Record<ColorKey, number> = {
  U: FACE_INFO.U.hex,
  D: FACE_INFO.D.hex,
  F: FACE_INFO.F.hex,
  B: FACE_INFO.B.hex,
  R: FACE_INFO.R.hex,
  L: FACE_INFO.L.hex,
};

const WORLD_FACES = [
  { key: '+x', axis: 'x' as Axis, sign: 1, normal: new Vector3(1, 0, 0) },
  { key: '-x', axis: 'x' as Axis, sign: -1, normal: new Vector3(-1, 0, 0) },
  { key: '+y', axis: 'y' as Axis, sign: 1, normal: new Vector3(0, 1, 0) },
  { key: '-y', axis: 'y' as Axis, sign: -1, normal: new Vector3(0, -1, 0) },
  { key: '+z', axis: 'z' as Axis, sign: 1, normal: new Vector3(0, 0, 1) },
  { key: '-z', axis: 'z' as Axis, sign: -1, normal: new Vector3(0, 0, -1) },
];

const DEFAULT_THETA = Math.PI / 4;
const DEFAULT_PHI = 0.96;

const TURN_MS = 185;
const FAST_TURN_MS = 105;

const BASE_EMISSIVE = 0.14;
const COMPLETED_EMISSIVE = 0.3;

interface StickerRef {
  mesh: Mesh;
  mat: MeshPhysicalMaterial;
  cubieObj: Group;
  homeKey: string;
  colorKey: ColorKey;
  localNormal: Vector3;
}

interface Cubie {
  obj: Group;
  home: Vector3;
}

interface TurnAnimation {
  pivot: Object3D;
  axis: Axis;
  target: number;
  start: number;
  duration: number;
}

interface FaceFlashEffect {
  start: number;
  duration: number;
  stickers: Array<{ ref: StickerRef; delay: number }>;
  halo: Mesh;
  haloMat: MeshBasicMaterial;
  haloBasePos: Vector3;
  normal: Vector3;
}

interface SparkleBurst {
  start: number;
  duration: number;
  points: Points;
  geom: BufferGeometry;
  mat: PointsMaterial;
  positions: Float32Array;
  velocities: Float32Array;
  drag: number;
}

export interface FaceCompletedEvent {
  colorKey: ColorKey;
  faceName: string;
  cssColor: string;
  completedCount: number;
}

export interface PickResult {
  /** posição do cubie tocado (inteiros no 3x3, ±0.5 no 2x2) */
  cubie: Vector3;
  /** normal da face tocada (eixo unitário) */
  normal: Vector3;
  /** ponto de contato no espaço local do cubo */
  point: Vector3;
}

function createStickerGeometry(size: number, radius: number): ExtrudeGeometry {
  const s = size / 2;
  const r = radius;
  const shape = new Shape();
  shape.moveTo(-s + r, -s);
  shape.lineTo(s - r, -s);
  shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r);
  shape.quadraticCurveTo(s, s, s - r, s);
  shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r);
  shape.lineTo(-s, -s + r);
  shape.quadraticCurveTo(-s, -s, -s + r, -s);

  return new ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 4,
  });
}

function createHaloTexture(): CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  // Soft outer glow rounded square
  const pad = 34;
  const rad = 28;
  const drawRoundRect = (p: number, r: number) => {
    const w = size - p * 2;
    ctx.beginPath();
    ctx.moveTo(p + r, p);
    ctx.lineTo(p + w - r, p);
    ctx.quadraticCurveTo(p + w, p, p + w, p + r);
    ctx.lineTo(p + w, p + w - r);
    ctx.quadraticCurveTo(p + w, p + w, p + w - r, p + w);
    ctx.lineTo(p + r, p + w);
    ctx.quadraticCurveTo(p, p + w, p, p + w - r);
    ctx.lineTo(p, p + r);
    ctx.quadraticCurveTo(p, p, p + r, p);
    ctx.closePath();
  };

  // Ambient inner wash
  const grad = ctx.createRadialGradient(size / 2, size / 2, 16, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Outer bloom stroke
  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
  ctx.shadowBlur = 24;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.lineWidth = 10;
  drawRoundRect(pad, rad);
  ctx.stroke();

  // Crisp inner bright rim
  ctx.shadowBlur = 8;
  ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
  ctx.lineWidth = 4;
  drawRoundRect(pad, rad);
  ctx.stroke();
  ctx.restore();

  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSparkleTexture(): CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.85)');
  grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curva suave para giro de cubo: arrancada responsiva e desaceleração magnética sedosa.
 */
function easeTurn(k: number): number {
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  // Blend suave entre ease-out-quart e ease-in-out-cubic (resposta imediata + parada macia)
  const outQuart = 1 - Math.pow(1 - k, 4);
  const inOutCubic = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  return outQuart * 0.65 + inOutCubic * 0.35;
}

function normalizeAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Renderiza o cubo mágico (2x2 ou 3x3), anima os giros com física suave,
 * câmera com inércia/transições fluidas e efeitos visuais de brilho ao completar lados.
 */
export class CubeEngine {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(38, 1, 0.1, 100);
  private renderer: WebGLRenderer;
  private cubeRoot = new Group();
  private cubies: Cubie[] = [];
  private stickers: StickerRef[] = [];
  private queue: string[] = [];
  private anim: TurnAnimation | null = null;
  private frameRequested = false;
  private lastFrameTime = 0;
  private raycaster = new Raycaster();

  // Câmera com suavização e inércia
  private theta = DEFAULT_THETA;
  private phi = DEFAULT_PHI;
  private targetTheta = DEFAULT_THETA;
  private targetPhi = DEFAULT_PHI;
  private velTheta = 0;
  private velPhi = 0;
  private isOrbiting = false;
  private baseRadius = 10;
  private radiusScale = 1;
  private targetRadiusScale = 1;
  private viewOffsetY = 0;
  private targetViewOffsetY = 0;
  private gameViewShiftY = 0;

  // Animação de entrada / celebração / modo vitrine (Home)
  private showcaseMode = false;
  private cubeScale = 1;
  private scaleVel = 0;
  private scaleBounce = 0;
  private _size: CubeSize = 3;
  private simState: SimCube;

  // Rastreamento de faces completas e efeitos visuais 3D
  private completedFaceKeys = new Set<string>();
  private completedStickers = new Set<StickerRef>();
  private faceFlashes: FaceFlashEffect[] = [];
  private sparkleBursts: SparkleBurst[] = [];
  private haloTexture: CanvasTexture;
  private sparkleTexture: CanvasTexture;
  private haloGeo = new PlaneGeometry(1, 1);

  // Guias visuais 3D (modo treino: destaque de peças + seta direcional da camada)
  private highlightedHomeKeys = new Set<string>();
  private hintArrowRoot: Group | null = null;
  private hintArrowMat: MeshBasicMaterial | null = null;
  private hintArrowAxis: Axis = 'y';
  private hintArrowDirSign: 1 | -1 = 1;
  private currentHintMove: string | null = null;

  /** chamado quando cada movimento animado começa */
  onTurnStart?: (move: string) => void;
  /** chamado quando uma nova face é completada após um movimento */
  onFaceCompleted?: (event: FaceCompletedEvent) => void;
  /** chamado quando a fila de animações esvazia */
  onIdle?: () => void;

  constructor(private canvas: HTMLCanvasElement, initialSize: CubeSize = 3) {
    this._size = initialSize;
    this.simState = new SimCube(initialSize);
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.haloTexture = createHaloTexture();
    this.sparkleTexture = createSparkleTexture();

    this.scene.add(this.cubeRoot);
    this.setupLights();
    this.build();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  get size(): CubeSize {
    return this._size;
  }

  setSize(size: CubeSize): void {
    if (this._size === size) return;
    this._size = size;
    this.simState = new SimCube(size);
    this.clearHintVisuals();
    this.clearCubies();
    this.build();
    this.resize();
    this.pulsePop(0.84);
  }

  /** Retorna um clone do estado lógico atual (incluindo movimentos ainda na fila). */
  getSimCube(): SimCube {
    return this.simState.clone();
  }

  /** Desloca suavemente o cubo para cima durante a partida (ex.: quando o card de dicas está aberto). */
  setGameViewShift(shiftUpPx: number): void {
    this.gameViewShiftY = shiftUpPx;
    this.updateShowcaseTargets();
    this.invalidate();
  }

  /**
   * Ativa ou desativa o modo vitrine (página inicial):
   * o cubo flutua suavemente no topo da tela e gira devagar; ao entrar no jogo,
   * desliza suavemente para o centro da tela.
   */
  setShowcaseMode(enabled: boolean): void {
    if (this.showcaseMode === enabled) return;
    this.showcaseMode = enabled;
    this.velTheta = 0;
    this.velPhi = 0;
    this.updateShowcaseTargets();
    if (!enabled) {
      // Volta suavemente para o ângulo padrão pelo caminho mais curto
      this.targetTheta = this.theta + normalizeAngleDelta(this.theta, DEFAULT_THETA);
      this.targetPhi = DEFAULT_PHI;
    } else {
      this.targetPhi = 1.02;
    }
    this.invalidate();
  }

  /** Efeito elástico suave de entrada (troca de tamanho ou embaralhamento). */
  pulsePop(fromScale = 0.88): void {
    this.cubeScale = fromScale;
    this.scaleVel = 0;
    this.invalidate();
  }

  private updateShowcaseTargets(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (!this.showcaseMode) {
      this.targetViewOffsetY = this.gameViewShiftY;
      this.targetRadiusScale = this.gameViewShiftY > 0 ? 1.08 : 1;
      return;
    }

    const hero = document.querySelector<HTMLElement>('.home-hero-stage');
    if (hero) {
      const canvasRect = this.canvas.getBoundingClientRect();
      const heroRect = hero.getBoundingClientRect();
      if (heroRect.height > 40 && canvasRect.height > 0) {
        // Centraliza o cubo na área útil acima da pílula "Arraste para girar o cubo"
        const usableH = Math.max(80, heroRect.height - 28);
        const heroCenterY = heroRect.top - canvasRect.top + usableH * 0.5;
        const canvasCenterY = canvasRect.height * 0.5;
        this.targetViewOffsetY = Math.round(canvasCenterY - heroCenterY);

        // Garante que o cubo caiba com folga dentro da altura do hero em qualquer viewport (mobile ou desktop)
        const vFov = (this.camera.fov * Math.PI) / 180;
        const extent = this._size === 2 ? 2.05 : 2.75;
        const desiredFraction = Math.min(0.74, (usableH / canvasRect.height) * 0.82);
        const neededRadius = extent / (Math.tan(vFov / 2) * Math.max(0.22, desiredFraction));
        this.targetRadiusScale = Math.max(1.28, neededRadius / this.baseRadius);
        return;
      }
    }

    // Fallback seguro caso o hero não esteja mensurável
    const aspect = w / Math.max(1, h);
    this.targetViewOffsetY = Math.round(h * (aspect > 0.8 ? 0.2 : 0.25));
    this.targetRadiusScale = aspect > 0.8 ? 1.85 : h < 700 ? 1.52 : 1.38;
  }

  private setupLights(): void {
    const hemi = new HemisphereLight(0xf8fafc, 0x1e293b, 1.35);
    this.scene.add(hemi);

    const key = new DirectionalLight(0xffffff, 1.85);
    key.position.set(6, 10, 8);
    this.scene.add(key);

    const fill = new DirectionalLight(0xcbd5e1, 0.85);
    fill.position.set(-7, -4, 6);
    this.scene.add(fill);

    const rim = new DirectionalLight(0x93c5fd, 0.72);
    rim.position.set(-4, 6, -8);
    this.scene.add(rim);
  }

  // ---------- Construção ----------

  private clearEffects(): void {
    for (const f of this.faceFlashes) {
      this.cubeRoot.remove(f.halo);
      f.haloMat.dispose();
    }
    this.faceFlashes = [];

    for (const s of this.sparkleBursts) {
      this.cubeRoot.remove(s.points);
      s.geom.dispose();
      s.mat.dispose();
    }
    this.sparkleBursts = [];
  }

  private clearCubies(): void {
    this.queue = [];
    if (this.anim) this.finishAnimation(false);
    this.clearEffects();
    for (const s of this.stickers) {
      s.mat.dispose();
    }
    this.stickers = [];
    for (const c of this.cubies) {
      this.cubeRoot.remove(c.obj);
    }
    this.cubies = [];
    this.completedFaceKeys.clear();
    this.completedStickers.clear();
  }

  private build(): void {
    const body = new RoundedBoxGeometry(0.96, 0.96, 0.96, 4, 0.11);
    const bodyMat = new MeshStandardMaterial({
      color: 0x14171f,
      roughness: 0.42,
      metalness: 0.12,
    });
    const stickerGeo = createStickerGeometry(0.76, 0.1);

    const coords = this._size === 2 ? [-0.5, 0.5] : [-1, 0, 1];
    const maxCoord = this._size === 2 ? 0.5 : 1;
    const off = 0.478;

    for (const x of coords) {
      for (const y of coords) {
        for (const z of coords) {
          if (this._size === 3 && x === 0 && y === 0 && z === 0) continue;
          const obj = new Group();
          const homeKey = formatHomeKey(x, y, z);
          obj.add(new Mesh(body, bodyMat));
          const add = (
            face: ColorKey,
            pos: [number, number, number],
            rot: [number, number],
            normal: [number, number, number],
          ) => {
            const c = STICKER_COLORS[face];
            const mat = new MeshPhysicalMaterial({
              color: c,
              emissive: c,
              emissiveIntensity: BASE_EMISSIVE,
              roughness: 0.18,
              metalness: 0.0,
              clearcoat: 0.45,
              clearcoatRoughness: 0.16,
            });
            const m = new Mesh(stickerGeo, mat);
            m.position.set(...pos);
            m.rotation.set(rot[0], rot[1], 0);
            obj.add(m);
            this.stickers.push({
              mesh: m,
              mat,
              cubieObj: obj,
              homeKey,
              colorKey: face,
              localNormal: new Vector3(...normal),
            });
          };
          if (x === maxCoord) add('R', [off, 0, 0], [0, Math.PI / 2], [1, 0, 0]);
          if (x === -maxCoord) add('L', [-off, 0, 0], [0, -Math.PI / 2], [-1, 0, 0]);
          if (y === maxCoord) add('U', [0, off, 0], [-Math.PI / 2, 0], [0, 1, 0]);
          if (y === -maxCoord) add('D', [0, -off, 0], [Math.PI / 2, 0], [0, -1, 0]);
          if (z === maxCoord) add('F', [0, 0, off], [0, 0], [0, 0, 1]);
          if (z === -maxCoord) add('B', [0, 0, -off], [0, Math.PI], [0, 0, -1]);
          obj.position.set(x, y, z);
          obj.userData.cubie = true;
          this.cubeRoot.add(obj);
          this.cubies.push({ obj, home: new Vector3(x, y, z) });
        }
      }
    }
    this.syncCompletedFacesBaseline(false);
  }

  /** Volta todas as peças para o estado resolvido (sem animação). */
  reset(): void {
    this.queue = [];
    if (this.anim) this.finishAnimation(false);
    this.clearEffects();
    this.simState = new SimCube(this._size);
    for (const c of this.cubies) {
      c.obj.position.copy(c.home);
      c.obj.quaternion.identity();
    }
    this.syncCompletedFacesBaseline(false);
    this.invalidate();
  }

  // ---------- Câmera ----------

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const vFov = (this.camera.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const fov = Math.min(vFov, hFov);
    const extent = this._size === 2 ? 2.05 : 2.75;
    this.baseRadius = (extent / Math.sin(fov / 2)) * 1.1;
    this.updateShowcaseTargets();
    this.updateCamera();
  }

  orbit(dx: number, dy: number): void {
    this.isOrbiting = true;
    const dTheta = -dx * 0.0082;
    const dPhi = -dy * 0.0082;
    this.targetTheta += dTheta;
    this.targetPhi = Math.min(Math.PI - 0.2, Math.max(0.2, this.targetPhi + dPhi));
    // Velocidade suavizada para inércia natural ao soltar o dedo
    this.velTheta = this.velTheta * 0.55 + dTheta * 28 * 0.45;
    this.velPhi = this.velPhi * 0.55 + dPhi * 28 * 0.45;
    this.invalidate();
  }

  endOrbit(): void {
    this.isOrbiting = false;
    // Limita a velocidade máxima de inércia
    this.velTheta = Math.max(-7, Math.min(7, this.velTheta));
    this.velPhi = Math.max(-5, Math.min(5, this.velPhi));
    this.invalidate();
  }

  resetCamera(): void {
    this.isOrbiting = false;
    this.velTheta = 0;
    this.velPhi = 0;
    this.targetTheta = this.theta + normalizeAngleDelta(this.theta, DEFAULT_THETA);
    this.targetPhi = DEFAULT_PHI;
    this.invalidate();
  }

  /** Orienta suavemente a câmera para enquadrar uma face específica (útil nas dicas e lições). */
  focusFace(face: FaceDir): void {
    this.isOrbiting = false;
    this.velTheta = 0;
    this.velPhi = 0;
    const targets: Record<FaceDir, { theta: number; phi: number }> = {
      U: { theta: DEFAULT_THETA, phi: 0.92 },
      D: { theta: DEFAULT_THETA, phi: Math.PI - 0.92 },
      F: { theta: 0.34, phi: 1.24 },
      R: { theta: Math.PI / 2 - 0.32, phi: 1.24 },
      B: { theta: Math.PI + 0.34, phi: 1.24 },
      L: { theta: -Math.PI / 2 + 0.32, phi: 1.24 },
    };
    const t = targets[face];
    this.targetTheta = this.theta + normalizeAngleDelta(this.theta, t.theta);
    this.targetPhi = t.phi;
    this.invalidate();
  }

  private updateCamera(): void {
    const radius = this.baseRadius * this.radiusScale;
    const { theta, phi } = this;
    this.camera.position.set(
      radius * Math.sin(phi) * Math.sin(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(0, 0, 0);

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w && h) {
      if (Math.abs(this.viewOffsetY) > 0.25) {
        this.camera.setViewOffset(w, h, 0, this.viewOffsetY, w, h);
      } else {
        this.camera.clearViewOffset();
      }
    }
    this.camera.updateProjectionMatrix();
  }

  /** Projeta um ponto do espaço local do cubo para coordenadas de tela (px, relativo ao canvas). */
  toScreen(p: Vector3): Vector2 {
    const world = this.cubeRoot.localToWorld(p.clone());
    const v = world.project(this.camera);
    return new Vector2(((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight);
  }

  // ---------- Picking ----------

  pick(clientX: number, clientY: number): PickResult | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const cubieRoots = this.cubies.map((c) => c.obj);
    const hit = this.raycaster.intersectObjects(cubieRoots, true)[0];
    if (!hit) return null;
    let obj: Object3D | null = hit.object;
    while (obj && !obj.userData.cubie) obj = obj.parent;
    if (!obj) return null;

    const p = this.cubeRoot.worldToLocal(hit.point.clone());
    const ax = Math.abs(p.x), ay = Math.abs(p.y), az = Math.abs(p.z);
    const normal =
      ax >= ay && ax >= az
        ? new Vector3(Math.sign(p.x), 0, 0)
        : ay >= az
          ? new Vector3(0, Math.sign(p.y), 0)
          : new Vector3(0, 0, Math.sign(p.z));

    const cubie = obj.position.clone();
    this.snapVector(cubie);
    return { cubie, normal, point: p };
  }

  private snapVector(v: Vector3): void {
    if (this._size === 2) {
      v.x = Math.round(v.x * 2) / 2;
      v.y = Math.round(v.y * 2) / 2;
      v.z = Math.round(v.z * 2) / 2;
    } else {
      v.round();
    }
  }

  private layerCoord(layer: 1 | 0 | -1): number {
    return this._size === 2 ? layer * 0.5 : layer;
  }

  // ---------- Movimentos ----------

  get busy(): boolean {
    return this.anim !== null || this.queue.length > 0;
  }

  /** Enfileira um movimento animado. */
  enqueue(move: string): void {
    this.simState.applyMove(move);
    this.queue.push(move);
    if (!this.anim) this.startNext();
  }

  /** Aplica movimentos instantaneamente (embaralhamento / retomada). */
  applyInstant(moves: string[]): void {
    for (const m of moves) {
      this.simState.applyMove(m);
      const spec = parseMove(m);
      if (this._size === 2 && (spec.layers.length > 1 || spec.layers[0] === 0)) continue;
      const pivot = this.makePivot(
        spec.axis,
        spec.layers.map((l) => this.layerCoord(l)),
      );
      pivot.rotation[spec.axis] = (spec.quarters * Math.PI) / 2;
      this.releasePivot(pivot);
    }
    this.syncCompletedFacesBaseline(true);
    this.invalidate();
  }

  private makePivot(axis: Axis, coords: number[]): Object3D {
    const pivot = new Object3D();
    this.cubeRoot.add(pivot);
    for (const c of this.cubies) {
      if (coords.some((coord) => Math.abs(c.obj.position[axis] - coord) < 0.1)) pivot.attach(c.obj);
    }
    return pivot;
  }

  private releasePivot(pivot: Object3D): void {
    pivot.updateMatrixWorld(true);
    const m = new Matrix4();
    for (const child of [...pivot.children]) {
      this.cubeRoot.attach(child);
      this.snapVector(child.position);
      m.makeRotationFromQuaternion(child.quaternion);
      const e = m.elements;
      for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[i] = Math.round(e[i]);
      child.quaternion.setFromRotationMatrix(m);
    }
    this.cubeRoot.remove(pivot);
  }

  private startNext(): void {
    const move = this.queue.shift();
    if (!move) {
      this.onIdle?.();
      return;
    }
    const spec = parseMove(move);
    if (this._size === 2 && (spec.layers.length > 1 || spec.layers[0] === 0)) {
      this.startNext();
      return;
    }
    const base = this.queue.length > 0 ? FAST_TURN_MS : TURN_MS;
    this.anim = {
      pivot: this.makePivot(
        spec.axis,
        spec.layers.map((l) => this.layerCoord(l)),
      ),
      axis: spec.axis,
      target: (spec.quarters * Math.PI) / 2,
      start: performance.now(),
      duration: Math.abs(spec.quarters) === 2 ? base * 1.45 : base,
    };
    this.onTurnStart?.(move);
    this.invalidate();
  }

  private finishAnimation(checkEffects = true): void {
    if (!this.anim) return;
    const { pivot, axis, target } = this.anim;
    pivot.rotation[axis] = target;
    this.releasePivot(pivot);
    this.anim = null;

    if (checkEffects) {
      this.detectAndCelebrateCompletedFaces();
    }
  }

  /**
   * Resolvido = todas as peças compartilham a mesma orientação e estão na
   * posição original girada por essa orientação.
   */
  isSolved(): boolean {
    if (this.cubies.length === 0) return false;
    const q0 = this.cubies[0].obj.quaternion;
    const expected = new Vector3();
    return this.cubies.every((c) => {
      if (Math.abs(c.obj.quaternion.dot(q0)) < 0.9999) return false;
      expected.copy(c.home).applyQuaternion(q0);
      return c.obj.position.distanceToSquared(expected) < 1e-6;
    });
  }

  // ---------- Detecção de Lados Completados & Efeitos Visuais ----------

  private inspectWorldFaces(): Map<
    string,
    { colorKey: ColorKey; stickers: StickerRef[]; normal: Vector3; completed: boolean }
  > {
    const expectedCount = this._size * this._size;
    const tempNormal = new Vector3();
    const groups = new Map<string, { stickers: StickerRef[]; normal: Vector3 }>();
    for (const wf of WORLD_FACES) {
      groups.set(wf.key, { stickers: [], normal: wf.normal });
    }

    for (const s of this.stickers) {
      tempNormal.copy(s.localNormal).applyQuaternion(s.cubieObj.quaternion);
      for (const wf of WORLD_FACES) {
        if (tempNormal.dot(wf.normal) > 0.9) {
          groups.get(wf.key)!.stickers.push(s);
          break;
        }
      }
    }

    const result = new Map<
      string,
      { colorKey: ColorKey; stickers: StickerRef[]; normal: Vector3; completed: boolean }
    >();

    for (const [key, g] of groups) {
      if (g.stickers.length === expectedCount) {
        const firstColor = g.stickers[0].colorKey;
        const allSame = g.stickers.every((st) => st.colorKey === firstColor);
        result.set(key, {
          colorKey: firstColor,
          stickers: g.stickers,
          normal: g.normal,
          completed: allSame,
        });
      }
    }
    return result;
  }

  /** Sincroniza quais faces já estão completas sem disparar brilho (ex: após embaralhar). */
  private syncCompletedFacesBaseline(showSubtleSheen: boolean): void {
    const faces = this.inspectWorldFaces();
    this.completedFaceKeys.clear();
    this.completedStickers.clear();

    for (const [key, info] of faces) {
      if (info.completed) {
        this.completedFaceKeys.add(`${key}:${info.colorKey}`);
        if (showSubtleSheen) {
          for (const st of info.stickers) this.completedStickers.add(st);
        }
      }
    }
    this.applyBaseStickerEmissive();
  }

  private applyBaseStickerEmissive(): void {
    const hasHighlights = this.highlightedHomeKeys.size > 0;
    for (const st of this.stickers) {
      if (hasHighlights) {
        if (this.highlightedHomeKeys.has(st.homeKey)) {
          st.mat.emissiveIntensity = 0.52;
        } else {
          st.mat.emissiveIntensity = this.completedStickers.has(st) ? COMPLETED_EMISSIVE * 0.72 : BASE_EMISSIVE * 0.5;
        }
      } else {
        st.mat.emissiveIntensity = this.completedStickers.has(st) ? COMPLETED_EMISSIVE : BASE_EMISSIVE;
      }
    }
  }

  // ---------- Guias Visuais 3D (Dicas & Tutorial) ----------

  /** Destaca um conjunto de peças (por homeKey) com pulso luminoso suave. */
  setHighlightedCubies(homeKeys: Iterable<string> | null): void {
    this.highlightedHomeKeys.clear();
    if (homeKeys) {
      for (const k of homeKeys) this.highlightedHomeKeys.add(k);
    }
    this.applyBaseStickerEmissive();
    this.invalidate();
  }

  /** Exibe ou remove a seta curva neon 3D indicando qual camada girar e em que direção. */
  setHintMove(move: string | null): void {
    if (move === this.currentHintMove) return;
    this.currentHintMove = move;
    this.disposeHintArrow();
    if (!move) {
      this.invalidate();
      return;
    }

    const spec = parseMove(move);
    if (this._size === 2 && (spec.layers.length > 1 || spec.layers[0] === 0)) {
      this.invalidate();
      return;
    }

    const dirSign: 1 | -1 = spec.quarters >= 0 ? 1 : -1;
    const isDouble = Math.abs(spec.quarters) === 2;
    const layerCoord = this.layerCoord(spec.layers[0]);
    const radius = this._size === 2 ? 1.54 : 2.18;
    const bandHalfWidth = this._size === 2 ? 0.11 : 0.14;

    const root = new Group();
    const mat = new MeshBasicMaterial({
      color: new Color(isDouble ? 0xffd600 : 0x00f0ff),
      transparent: true,
      opacity: 0.9,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });

    // Base ortonormal (u, v, n) onde ângulo crescente gira no sentido positivo em torno de +axis
    const n = new Vector3();
    const u = new Vector3();
    const v = new Vector3();
    if (spec.axis === 'x') {
      n.set(1, 0, 0);
      u.set(0, 1, 0);
      v.set(0, 0, 1);
    } else if (spec.axis === 'y') {
      n.set(0, 1, 0);
      u.set(0, 0, 1);
      v.set(1, 0, 0);
    } else {
      n.set(0, 0, 1);
      u.set(1, 0, 0);
      v.set(0, 1, 0);
    }

    // Cria duas setas curvas simétricas no perímetro da camada (visíveis de qualquer ângulo da câmera)
    const arcSpan = isDouble ? 1.05 : 0.82;
    const headSpan = 0.25;
    const shaftSpan = arcSpan - headSpan;
    const segments = 16;

    const ptOnCyl = (angle: number, axialOffset: number, rad = radius): Vector3 =>
      new Vector3()
        .addScaledVector(n, layerCoord + axialOffset)
        .addScaledVector(u, Math.cos(angle) * rad)
        .addScaledVector(v, Math.sin(angle) * rad);

    for (const baseAngle of [0.32, 0.32 + Math.PI]) {
      const positions: number[] = [];
      const startAngle = baseAngle - (arcSpan * 0.5) * dirSign;

      // Haste curva (faixa cilíndrica)
      for (let i = 0; i < segments; i++) {
        const a0 = startAngle + (shaftSpan * (i / segments)) * dirSign;
        const a1 = startAngle + (shaftSpan * ((i + 1) / segments)) * dirSign;
        const p00 = ptOnCyl(a0, -bandHalfWidth);
        const p01 = ptOnCyl(a0, bandHalfWidth);
        const p10 = ptOnCyl(a1, -bandHalfWidth);
        const p11 = ptOnCyl(a1, bandHalfWidth);

        positions.push(
          p00.x, p00.y, p00.z,
          p10.x, p10.y, p10.z,
          p11.x, p11.y, p11.z,
          p00.x, p00.y, p00.z,
          p11.x, p11.y, p11.z,
          p01.x, p01.y, p01.z,
        );
      }

      // Ponta(s) triangular(es) na direção do giro
      const addHead = (tipBaseAngle: number) => {
        const tipAngle = tipBaseAngle + headSpan * dirSign;
        const headHalf = bandHalfWidth * 2.25;
        const b0 = ptOnCyl(tipBaseAngle, -headHalf, radius + 0.015);
        const b1 = ptOnCyl(tipBaseAngle, headHalf, radius + 0.015);
        const tip = ptOnCyl(tipAngle, 0, radius + 0.02);
        positions.push(
          b0.x, b0.y, b0.z,
          b1.x, b1.y, b1.z,
          tip.x, tip.y, tip.z,
        );
      };

      const headStart = startAngle + shaftSpan * dirSign;
      addHead(headStart);
      if (isDouble) {
        addHead(headStart + 0.2 * dirSign);
      }

      const geom = new BufferGeometry();
      geom.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
      const mesh = new Mesh(geom, mat);
      mesh.raycast = () => {};
      root.add(mesh);
    }

    this.cubeRoot.add(root);
    this.hintArrowRoot = root;
    this.hintArrowMat = mat;
    this.hintArrowAxis = spec.axis;
    this.hintArrowDirSign = dirSign;
    this.invalidate();
  }

  /** Remove todas as marcações de dica/tutorial (setas e destaques). */
  clearHintVisuals(): void {
    this.currentHintMove = null;
    this.disposeHintArrow();
    if (this.highlightedHomeKeys.size > 0) {
      this.highlightedHomeKeys.clear();
      this.applyBaseStickerEmissive();
    }
    this.invalidate();
  }

  private disposeHintArrow(): void {
    if (!this.hintArrowRoot) return;
    this.cubeRoot.remove(this.hintArrowRoot);
    for (const child of this.hintArrowRoot.children) {
      if (child instanceof Mesh) {
        child.geometry.dispose();
      }
    }
    this.hintArrowRoot = null;
    if (this.hintArrowMat) {
      this.hintArrowMat.dispose();
      this.hintArrowMat = null;
    }
  }

  private detectAndCelebrateCompletedFaces(): void {
    const faces = this.inspectWorldFaces();
    const nextKeys = new Set<string>();
    const newlyCompleted: Array<{
      colorKey: ColorKey;
      stickers: StickerRef[];
      normal: Vector3;
    }> = [];

    this.completedStickers.clear();

    for (const [key, info] of faces) {
      if (!info.completed) continue;
      const token = `${key}:${info.colorKey}`;
      nextKeys.add(token);
      for (const st of info.stickers) this.completedStickers.add(st);

      if (!this.completedFaceKeys.has(token)) {
        newlyCompleted.push({
          colorKey: info.colorKey,
          stickers: info.stickers,
          normal: info.normal,
        });
      }
    }

    this.completedFaceKeys = nextKeys;
    this.applyBaseStickerEmissive();

    if (newlyCompleted.length === 0) return;

    const solvedNow = this.isSolved();
    const totalCompleted = nextKeys.size;

    if (solvedNow) {
      this.triggerSolvedCelebration();
      return;
    }

    const now = performance.now();
    newlyCompleted.forEach((f, idx) => {
      this.spawnFaceFlash(f.normal, f.colorKey, f.stickers, now + idx * 55, true);
      const meta = FACE_INFO[f.colorKey];
      this.onFaceCompleted?.({
        colorKey: f.colorKey,
        faceName: meta.name,
        cssColor: meta.css,
        completedCount: totalCompleted,
      });
    });
    this.invalidate();
  }

  /** Efeito luminoso completo quando o cubo inteiro é resolvido! */
  triggerSolvedCelebration(): void {
    const faces = this.inspectWorldFaces();
    const now = performance.now();
    let idx = 0;
    for (const [, info] of faces) {
      if (info.completed) {
        this.spawnFaceFlash(info.normal, info.colorKey, info.stickers, now + idx * 55, false);
        idx++;
      }
    }
    this.spawnVictorySparkles(now);
    this.scaleBounce = 1;
    // Giro suave de celebração na câmera
    this.targetTheta += 0.62;
    this.invalidate();
  }

  private spawnFaceFlash(
    normal: Vector3,
    colorKey: ColorKey,
    stickers: StickerRef[],
    startTime: number,
    withFaceSparkles: boolean,
  ): void {
    const faceColorHex = colorKey === 'U' ? 0x67f5ff : FACE_INFO[colorKey].hex;
    const faceExtent = this._size === 2 ? 2.15 : 3.15;
    const halfOffset = this._size === 2 ? 1.02 : 1.52;

    const haloMat = new MeshBasicMaterial({
      map: this.haloTexture,
      color: new Color(faceColorHex),
      transparent: true,
      opacity: 0,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });

    const halo = new Mesh(this.haloGeo, haloMat);
    halo.scale.set(faceExtent, faceExtent, 1);

    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), normal);
    halo.quaternion.copy(q);

    const basePos = normal.clone().multiplyScalar(halfOffset);
    halo.position.copy(basePos);
    this.cubeRoot.add(halo);

    // Ripple stagger from face center outward
    const staggered = stickers.map((ref) => {
      const p = ref.cubieObj.position;
      // Distância no plano perpendicular à normal
      const planeDist = Math.sqrt(
        (normal.x === 0 ? p.x * p.x : 0) +
          (normal.y === 0 ? p.y * p.y : 0) +
          (normal.z === 0 ? p.z * p.z : 0),
      );
      return { ref, delay: planeDist * 65 };
    });

    this.faceFlashes.push({
      start: startTime,
      duration: 940,
      stickers: staggered,
      halo,
      haloMat,
      haloBasePos: basePos,
      normal: normal.clone(),
    });

    if (withFaceSparkles) {
      this.spawnFaceSparkles(normal, faceColorHex, startTime);
    }
  }

  private spawnFaceSparkles(normal: Vector3, colorHex: number, startTime: number): void {
    const count = 24;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    const halfOffset = this._size === 2 ? 1.05 : 1.55;
    const spread = this._size === 2 ? 0.95 : 1.42;

    // Cria dois eixos ortogonais à normal
    const tangentA = Math.abs(normal.y) < 0.9 ? new Vector3(0, 1, 0).cross(normal).normalize() : new Vector3(1, 0, 0);
    const tangentB = new Vector3().crossVectors(normal, tangentA).normalize();

    const p = new Vector3();
    const v = new Vector3();
    for (let i = 0; i < count; i++) {
      const u = (Math.random() * 2 - 1) * spread;
      const w = (Math.random() * 2 - 1) * spread;
      p.copy(normal)
        .multiplyScalar(halfOffset)
        .addScaledVector(tangentA, u)
        .addScaledVector(tangentB, w);

      const radial = new Vector3().addScaledVector(tangentA, u).addScaledVector(tangentB, w);
      if (radial.lengthSq() > 0.001) radial.normalize();

      v.copy(normal)
        .multiplyScalar(1.4 + Math.random() * 1.9)
        .addScaledVector(radial, 0.7 + Math.random() * 1.3);

      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
      velocities[i * 3] = v.x;
      velocities[i * 3 + 1] = v.y;
      velocities[i * 3 + 2] = v.z;
    }

    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(positions, 3));
    const mat = new PointsMaterial({
      map: this.sparkleTexture,
      color: new Color(colorHex),
      size: 0.34,
      transparent: true,
      opacity: 1,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const points = new Points(geom, mat);
    this.cubeRoot.add(points);

    this.sparkleBursts.push({
      start: startTime,
      duration: 860,
      points,
      geom,
      mat,
      positions,
      velocities,
      drag: 2.6,
    });
  }

  private spawnVictorySparkles(startTime: number): void {
    const count = 64;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [0x00f0ff, 0xff2e93, 0xffd600, 0x22e58a, 0x9d5cff, 0xffffff];
    const tmpColor = new Color();

    const rBase = this._size === 2 ? 1.15 : 1.65;
    for (let i = 0; i < count; i++) {
      // Distribuição esférica uniforme
      const z = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      const dx = r * Math.cos(a);
      const dy = z;
      const dz = r * Math.sin(a);

      positions[i * 3] = dx * rBase;
      positions[i * 3 + 1] = dy * rBase;
      positions[i * 3 + 2] = dz * rBase;

      const speed = 2.1 + Math.random() * 2.8;
      velocities[i * 3] = dx * speed;
      velocities[i * 3 + 1] = dy * speed + 0.45;
      velocities[i * 3 + 2] = dz * speed;

      tmpColor.setHex(palette[i % palette.length]);
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }

    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(positions, 3));
    geom.setAttribute('color', new BufferAttribute(colors, 3));
    const mat = new PointsMaterial({
      map: this.sparkleTexture,
      vertexColors: true,
      size: 0.42,
      transparent: true,
      opacity: 1,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const points = new Points(geom, mat);
    this.cubeRoot.add(points);

    this.sparkleBursts.push({
      start: startTime,
      duration: 1450,
      points,
      geom,
      mat,
      positions,
      velocities,
      drag: 1.85,
    });
  }

  // ---------- Loop de render sob demanda ----------

  invalidate(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame((t) => this.frame(t));
  }

  private frame(now: number): void {
    this.frameRequested = false;
    const dt = this.lastFrameTime > 0 ? Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000)) : 0.016;
    this.lastFrameTime = now;

    let keepGoing = false;

    // 1. Modo vitrine (Home): rotação orbital suave + flutuação leve
    if (this.showcaseMode) {
      if (!this.isOrbiting) {
        this.targetTheta += dt * 0.36;
      }
      const floatY = Math.sin(now * 0.0017) * 0.085;
      this.cubeRoot.position.y += (floatY - this.cubeRoot.position.y) * (1 - Math.exp(-8 * dt));
      keepGoing = true;
    } else if (Math.abs(this.cubeRoot.position.y) > 0.001) {
      this.cubeRoot.position.y *= Math.exp(-12 * dt);
      if (Math.abs(this.cubeRoot.position.y) <= 0.001) this.cubeRoot.position.y = 0;
      else keepGoing = true;
    }

    // 2. Inércia da câmera ao soltar órbita
    if (!this.isOrbiting && (Math.abs(this.velTheta) > 0.002 || Math.abs(this.velPhi) > 0.002)) {
      this.targetTheta += this.velTheta * dt;
      this.targetPhi = Math.min(Math.PI - 0.2, Math.max(0.2, this.targetPhi + this.velPhi * dt));
      const decay = Math.exp(-7.5 * dt);
      this.velTheta *= decay;
      this.velPhi *= decay;
      if (Math.abs(this.velTheta) < 0.002) this.velTheta = 0;
      if (Math.abs(this.velPhi) < 0.002) this.velPhi = 0;
      keepGoing = true;
    }

    // 3. Suavização da câmera (theta, phi, zoom e offset vertical)
    const camLerp = 1 - Math.exp(-13 * dt);
    const transLerp = 1 - Math.exp(-8.5 * dt);

    const dTheta = this.targetTheta - this.theta;
    const dPhi = this.targetPhi - this.phi;
    const dRadius = this.targetRadiusScale - this.radiusScale;
    const dOffset = this.targetViewOffsetY - this.viewOffsetY;

    if (
      Math.abs(dTheta) > 0.0005 ||
      Math.abs(dPhi) > 0.0005 ||
      Math.abs(dRadius) > 0.0005 ||
      Math.abs(dOffset) > 0.2
    ) {
      this.theta += dTheta * camLerp;
      this.phi += dPhi * camLerp;
      this.radiusScale += dRadius * transLerp;
      this.viewOffsetY += dOffset * transLerp;
      keepGoing = true;
    } else {
      this.theta = this.targetTheta;
      this.phi = this.targetPhi;
      this.radiusScale = this.targetRadiusScale;
      this.viewOffsetY = this.targetViewOffsetY;
    }
    this.updateCamera();

    // 4. Escala elástica (pop de entrada / celebração)
    if (this.scaleBounce > 0.001) {
      this.scaleBounce *= Math.exp(-4.5 * dt);
      const s = 1 + Math.sin(this.scaleBounce * Math.PI) * 0.085;
      this.cubeRoot.scale.setScalar(s);
      if (this.scaleBounce <= 0.002) {
        this.scaleBounce = 0;
        this.cubeRoot.scale.setScalar(1);
      } else {
        keepGoing = true;
      }
    } else if (Math.abs(1 - this.cubeScale) > 0.0008 || Math.abs(this.scaleVel) > 0.001) {
      // Mola amortecida para 1.0
      const stiffness = 170;
      const damping = 18;
      const force = (1 - this.cubeScale) * stiffness;
      this.scaleVel += (force - this.scaleVel * damping) * dt;
      this.cubeScale += this.scaleVel * dt;
      this.cubeRoot.scale.setScalar(this.cubeScale);
      keepGoing = true;
    } else if (this.cubeRoot.scale.x !== 1) {
      this.cubeScale = 1;
      this.scaleVel = 0;
      this.cubeRoot.scale.setScalar(1);
    }

    // 5. Animação de giro de face
    if (this.anim) {
      const a = this.anim;
      const k = Math.min(1, Math.max(0, (now - a.start) / a.duration));
      a.pivot.rotation[a.axis] = a.target * easeTurn(k);
      if (k >= 1) {
        this.finishAnimation(true);
        this.startNext();
      }
      keepGoing = true;
    }

    // 6. Efeitos de brilho de face completada
    if (this.faceFlashes.length > 0) {
      const stillActive: FaceFlashEffect[] = [];
      for (const f of this.faceFlashes) {
        const elapsed = now - f.start;
        if (elapsed < 0) {
          stillActive.push(f);
          continue;
        }
        const t = elapsed / f.duration;
        if (t >= 1) {
          // Restaura emissive base dos stickers
          for (const item of f.stickers) {
            item.ref.mat.emissiveIntensity = this.completedStickers.has(item.ref)
              ? COMPLETED_EMISSIVE
              : BASE_EMISSIVE;
          }
          this.cubeRoot.remove(f.halo);
          f.haloMat.dispose();
          continue;
        }

        // Atualiza halo 3D: sobe rápido e desvanece expandindo para fora
        const haloT = Math.min(1, elapsed / 760);
        const haloAlpha = haloT < 0.16 ? haloT / 0.16 : Math.pow(1 - (haloT - 0.16) / 0.84, 1.8);
        const easeOut = 1 - Math.pow(1 - haloT, 3);
        const faceExtent = this._size === 2 ? 2.12 : 3.12;
        const scale = faceExtent * (0.9 + easeOut * 0.32);
        f.halo.scale.set(scale, scale, 1);
        f.halo.position.copy(f.haloBasePos).addScaledVector(f.normal, easeOut * 0.24);
        f.haloMat.opacity = Math.max(0, haloAlpha * 0.92);

        // Atualiza onda luminosa nos stickers da face
        for (const item of f.stickers) {
          const stElapsed = elapsed - item.delay;
          const baseEm = this.completedStickers.has(item.ref) ? COMPLETED_EMISSIVE : BASE_EMISSIVE;
          if (stElapsed <= 0) {
            item.ref.mat.emissiveIntensity = baseEm;
            continue;
          }
          const stT = Math.min(1, stElapsed / (f.duration - item.delay));
          // Curva senoidal brilhante com cauda suave
          const peak = stT < 0.24 ? Math.sin((stT / 0.24) * (Math.PI / 2)) : Math.pow(1 - (stT - 0.24) / 0.76, 1.9);
          item.ref.mat.emissiveIntensity = baseEm + peak * 1.4;
        }

        stillActive.push(f);
      }
      this.faceFlashes = stillActive;
      if (this.faceFlashes.length > 0) keepGoing = true;
    }

    // 7. Partículas cintilantes 3D
    if (this.sparkleBursts.length > 0) {
      const stillActive: SparkleBurst[] = [];
      for (const b of this.sparkleBursts) {
        const elapsed = now - b.start;
        if (elapsed < 0) {
          stillActive.push(b);
          continue;
        }
        const t = elapsed / b.duration;
        if (t >= 1) {
          this.cubeRoot.remove(b.points);
          b.geom.dispose();
          b.mat.dispose();
          continue;
        }
        const dragFactor = Math.exp(-b.drag * dt);
        for (let i = 0; i < b.positions.length; i += 3) {
          b.positions[i] += b.velocities[i] * dt;
          b.positions[i + 1] += b.velocities[i + 1] * dt;
          b.positions[i + 2] += b.velocities[i + 2] * dt;
          b.velocities[i] *= dragFactor;
          b.velocities[i + 1] *= dragFactor;
          b.velocities[i + 2] *= dragFactor;
        }
        (b.geom.attributes.position as BufferAttribute).needsUpdate = true;
        b.mat.opacity = t < 0.14 ? t / 0.14 : Math.pow(1 - (t - 0.14) / 0.86, 1.6);
        stillActive.push(b);
      }
      this.sparkleBursts = stillActive;
      if (this.sparkleBursts.length > 0) keepGoing = true;
    }

    // 8. Animação sutil das guias visuais 3D (seta direcional + pulso nas peças destacadas)
    if (this.hintArrowRoot && this.hintArrowMat) {
      if (this.anim) {
        this.hintArrowRoot.visible = false;
      } else {
        this.hintArrowRoot.visible = true;
        const wave = Math.sin(now * 0.0052);
        const angle = wave * 0.11 * this.hintArrowDirSign;
        this.hintArrowRoot.rotation.set(
          this.hintArrowAxis === 'x' ? angle : 0,
          this.hintArrowAxis === 'y' ? angle : 0,
          this.hintArrowAxis === 'z' ? angle : 0,
        );
        this.hintArrowMat.opacity = 0.72 + (wave * 0.5 + 0.5) * 0.26;
      }
      keepGoing = true;
    }

    if (this.highlightedHomeKeys.size > 0 && this.faceFlashes.length === 0) {
      const pulse = 0.42 + (Math.sin(now * 0.0055) * 0.5 + 0.5) * 0.36;
      for (const st of this.stickers) {
        if (this.highlightedHomeKeys.has(st.homeKey)) {
          st.mat.emissiveIntensity = pulse;
        }
      }
      keepGoing = true;
    }

    this.renderer.render(this.scene, this.camera);

    if (keepGoing) {
      this.invalidate();
    } else {
      this.lastFrameTime = 0;
    }
  }
}
