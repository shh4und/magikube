import {
  ACESFilmicToneMapping,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Shape,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { type Axis, type CubeSize, parseMove } from './notation';

const STICKER_COLORS = {
  U: 0xffffff, // branco puro
  D: 0xffe600, // amarelo vivo
  F: 0x00d957, // verde vibrante
  B: 0x0066ff, // azul elétrico
  R: 0xff1e38, // vermelho vivo
  L: 0xff6d00, // laranja vibrante
};

const TURN_MS = 155;
const FAST_TURN_MS = 95;

interface Cubie {
  obj: Group;
  home: Vector3;
}

interface Animation {
  pivot: Object3D;
  axis: Axis;
  target: number;
  start: number;
  duration: number;
}

export interface PickResult {
  /** posição do cubie tocado (inteiros no 3x3, ±0.5 no 2x2) */
  cubie: Vector3;
  /** normal da face tocada (eixo unitário) */
  normal: Vector3;
  /** ponto de contato no mundo */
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

/**
 * Renderiza o cubo mágico (2x2 ou 3x3) e anima os giros de face.
 * A renderização é sob demanda: só desenha quando algo muda.
 */
export class CubeEngine {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(38, 1, 0.1, 100);
  private renderer: WebGLRenderer;
  private cubies: Cubie[] = [];
  private queue: string[] = [];
  private anim: Animation | null = null;
  private frameRequested = false;
  private raycaster = new Raycaster();
  private theta = Math.PI / 4;
  private phi = 0.96;
  private radius = 10;
  private _size: CubeSize = 3;

  /** chamado quando a fila de animações esvazia */
  onIdle?: () => void;

  constructor(private canvas: HTMLCanvasElement, initialSize: CubeSize = 3) {
    this._size = initialSize;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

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
    this.clearCubies();
    this.build();
    this.resize();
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

    const rim = new DirectionalLight(0x93c5fd, 0.7);
    rim.position.set(-4, 6, -8);
    this.scene.add(rim);
  }

  // ---------- Construção ----------

  private clearCubies(): void {
    this.queue = [];
    if (this.anim) this.finishAnimation();
    for (const c of this.cubies) {
      this.scene.remove(c.obj);
    }
    this.cubies = [];
  }

  private build(): void {
    const body = new RoundedBoxGeometry(0.96, 0.96, 0.96, 4, 0.11);
    const bodyMat = new MeshStandardMaterial({
      color: 0x14171f,
      roughness: 0.42,
      metalness: 0.12,
    });
    const sticker = createStickerGeometry(0.76, 0.1);
    const mats = Object.fromEntries(
      Object.entries(STICKER_COLORS).map(([k, c]) => [
        k,
        new MeshPhysicalMaterial({
          color: c,
          emissive: c,
          emissiveIntensity: 0.14,
          roughness: 0.18,
          metalness: 0.0,
          clearcoat: 0.45,
          clearcoatRoughness: 0.16,
        }),
      ]),
    ) as Record<keyof typeof STICKER_COLORS, MeshPhysicalMaterial>;

    const coords = this._size === 2 ? [-0.5, 0.5] : [-1, 0, 1];
    const maxCoord = this._size === 2 ? 0.5 : 1;
    const off = 0.478;

    for (const x of coords) {
      for (const y of coords) {
        for (const z of coords) {
          if (this._size === 3 && x === 0 && y === 0 && z === 0) continue;
          const obj = new Group();
          obj.add(new Mesh(body, bodyMat));
          const add = (face: keyof typeof STICKER_COLORS, pos: [number, number, number], rot: [number, number]) => {
            const m = new Mesh(sticker, mats[face]);
            m.position.set(...pos);
            m.rotation.set(rot[0], rot[1], 0);
            obj.add(m);
          };
          if (x === maxCoord) add('R', [off, 0, 0], [0, Math.PI / 2]);
          if (x === -maxCoord) add('L', [-off, 0, 0], [0, -Math.PI / 2]);
          if (y === maxCoord) add('U', [0, off, 0], [-Math.PI / 2, 0]);
          if (y === -maxCoord) add('D', [0, -off, 0], [Math.PI / 2, 0]);
          if (z === maxCoord) add('F', [0, 0, off], [0, 0]);
          if (z === -maxCoord) add('B', [0, 0, -off], [0, Math.PI]);
          obj.position.set(x, y, z);
          obj.userData.cubie = true;
          this.scene.add(obj);
          this.cubies.push({ obj, home: new Vector3(x, y, z) });
        }
      }
    }
  }

  /** Volta todas as peças para o estado resolvido (sem animação). */
  reset(): void {
    this.queue = [];
    if (this.anim) this.finishAnimation();
    for (const c of this.cubies) {
      c.obj.position.copy(c.home);
      c.obj.quaternion.identity();
    }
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
    this.radius = (extent / Math.sin(fov / 2)) * 1.1;
    this.updateCamera();
  }

  orbit(dx: number, dy: number): void {
    this.theta -= dx * 0.008;
    this.phi = Math.min(Math.PI - 0.2, Math.max(0.2, this.phi - dy * 0.008));
    this.updateCamera();
  }

  resetCamera(): void {
    this.theta = Math.PI / 4;
    this.phi = 0.96;
    this.updateCamera();
  }

  private updateCamera(): void {
    const { theta, phi, radius } = this;
    this.camera.position.set(
      radius * Math.sin(phi) * Math.sin(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.cos(theta),
    );
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Projeta um ponto do mundo para coordenadas de tela (px, relativo ao canvas). */
  toScreen(p: Vector3): Vector2 {
    const v = p.clone().project(this.camera);
    return new Vector2(((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight);
  }

  // ---------- Picking ----------

  pick(clientX: number, clientY: number): PickResult | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.scene.children, true)[0];
    if (!hit) return null;
    let obj: Object3D | null = hit.object;
    while (obj && !obj.userData.cubie) obj = obj.parent;
    if (!obj) return null;

    const p = hit.point;
    const ax = Math.abs(p.x), ay = Math.abs(p.y), az = Math.abs(p.z);
    const normal =
      ax >= ay && ax >= az
        ? new Vector3(Math.sign(p.x), 0, 0)
        : ay >= az
          ? new Vector3(0, Math.sign(p.y), 0)
          : new Vector3(0, 0, Math.sign(p.z));

    const cubie = obj.position.clone();
    this.snapVector(cubie);
    return { cubie, normal, point: p.clone() };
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
    this.queue.push(move);
    if (!this.anim) this.startNext();
  }

  /** Aplica movimentos instantaneamente (embaralhamento / retomada). */
  applyInstant(moves: string[]): void {
    for (const m of moves) {
      const spec = parseMove(m);
      if (this._size === 2 && (spec.layers.length > 1 || spec.layers[0] === 0)) continue;
      const pivot = this.makePivot(
        spec.axis,
        spec.layers.map((l) => this.layerCoord(l)),
      );
      pivot.rotation[spec.axis] = (spec.quarters * Math.PI) / 2;
      this.releasePivot(pivot);
    }
    this.invalidate();
  }

  private makePivot(axis: Axis, coords: number[]): Object3D {
    const pivot = new Object3D();
    this.scene.add(pivot);
    for (const c of this.cubies) {
      if (coords.some((coord) => Math.abs(c.obj.position[axis] - coord) < 0.1)) pivot.attach(c.obj);
    }
    return pivot;
  }

  private releasePivot(pivot: Object3D): void {
    pivot.updateMatrixWorld(true);
    const m = new Matrix4();
    for (const child of [...pivot.children]) {
      this.scene.attach(child);
      this.snapVector(child.position);
      m.makeRotationFromQuaternion(child.quaternion);
      const e = m.elements;
      for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[i] = Math.round(e[i]);
      child.quaternion.setFromRotationMatrix(m);
    }
    this.scene.remove(pivot);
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
    const base = this.queue.length > 1 ? FAST_TURN_MS : TURN_MS;
    this.anim = {
      pivot: this.makePivot(
        spec.axis,
        spec.layers.map((l) => this.layerCoord(l)),
      ),
      axis: spec.axis,
      target: (spec.quarters * Math.PI) / 2,
      start: performance.now(),
      duration: Math.abs(spec.quarters) === 2 ? base * 1.5 : base,
    };
    this.invalidate();
  }

  private finishAnimation(): void {
    if (!this.anim) return;
    const { pivot, axis, target } = this.anim;
    pivot.rotation[axis] = target;
    this.releasePivot(pivot);
    this.anim = null;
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

  // ---------- Loop de render sob demanda ----------

  invalidate(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame((t) => this.frame(t));
  }

  private frame(now: number): void {
    this.frameRequested = false;
    if (this.anim) {
      const a = this.anim;
      const k = Math.min(1, Math.max(0, (now - a.start) / a.duration));
      // Ease-in-out cúbico para partida e parada suaves.
      const eased = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      a.pivot.rotation[a.axis] = a.target * eased;
      if (k >= 1) {
        this.finishAnimation();
        this.startNext();
      }
      this.invalidate();
    }
    this.renderer.render(this.scene, this.camera);
  }
}
