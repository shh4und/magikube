import {
  BoxGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { type Axis, parseMove } from './notation';

const STICKER_COLORS = {
  U: 0xffffff, // branco
  D: 0xffd500, // amarelo
  F: 0x009b48, // verde
  B: 0x0046ad, // azul
  R: 0xb71234, // vermelho
  L: 0xff5800, // laranja
};

const TURN_MS = 150;
const FAST_TURN_MS = 70;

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
  /** posição (inteira) do cubie tocado */
  cubie: Vector3;
  /** normal da face tocada (eixo unitário) */
  normal: Vector3;
  /** ponto de contato no mundo */
  point: Vector3;
}

function roundedRect(size: number, radius: number): ShapeGeometry {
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
  return new ShapeGeometry(shape, 3);
}

/**
 * Renderiza o cubo 3x3 e anima os giros de face. A renderização é sob demanda:
 * só desenha quando algo muda (economiza bateria no celular).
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
  private phi = 0.95;
  private radius = 10;

  /** chamado quando a fila de animações esvazia */
  onIdle?: () => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    // Limita o DPR: telas 3x/4x não precisam disso e pesam na GPU.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.build();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // ---------- Construção ----------

  private build(): void {
    const body = new BoxGeometry(0.98, 0.98, 0.98);
    const bodyMat = new MeshBasicMaterial({ color: 0x111111 });
    const sticker = roundedRect(0.86, 0.12);
    const mats = Object.fromEntries(
      Object.entries(STICKER_COLORS).map(([k, c]) => [k, new MeshBasicMaterial({ color: c })]),
    ) as Record<keyof typeof STICKER_COLORS, MeshBasicMaterial>;

    const off = 0.491;
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue;
          const obj = new Group();
          obj.add(new Mesh(body, bodyMat));
          const add = (face: keyof typeof STICKER_COLORS, pos: [number, number, number], rot: [number, number]) => {
            const m = new Mesh(sticker, mats[face]);
            m.position.set(...pos);
            m.rotation.set(rot[0], rot[1], 0);
            obj.add(m);
          };
          if (x === 1) add('R', [off, 0, 0], [0, Math.PI / 2]);
          if (x === -1) add('L', [-off, 0, 0], [0, -Math.PI / 2]);
          if (y === 1) add('U', [0, off, 0], [-Math.PI / 2, 0]);
          if (y === -1) add('D', [0, -off, 0], [Math.PI / 2, 0]);
          if (z === 1) add('F', [0, 0, off], [0, 0]);
          if (z === -1) add('B', [0, 0, -off], [0, Math.PI]);
          obj.position.set(x, y, z);
          obj.userData.cubie = true;
          this.scene.add(obj);
          this.cubies.push({ obj, home: new Vector3(x, y, z) });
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
    // Ajusta a distância para o cubo caber tanto na vertical quanto na horizontal.
    const vFov = (this.camera.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const fov = Math.min(vFov, hFov);
    this.radius = (2.75 / Math.sin(fov / 2)) * 1.08;
    this.updateCamera();
  }

  orbit(dx: number, dy: number): void {
    this.theta -= dx * 0.008;
    this.phi = Math.min(Math.PI - 0.2, Math.max(0.2, this.phi - dy * 0.008));
    this.updateCamera();
  }

  resetCamera(): void {
    this.theta = Math.PI / 4;
    this.phi = 0.95;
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
    // A normal é o eixo dominante do ponto de contato (superfície externa em ±1.5).
    const p = hit.point;
    const ax = Math.abs(p.x), ay = Math.abs(p.y), az = Math.abs(p.z);
    const normal =
      ax >= ay && ax >= az
        ? new Vector3(Math.sign(p.x), 0, 0)
        : ay >= az
          ? new Vector3(0, Math.sign(p.y), 0)
          : new Vector3(0, 0, Math.sign(p.z));
    return { cubie: obj.position.clone().round(), normal, point: p.clone() };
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
      const pivot = this.makePivot(spec.axis, spec.layer);
      pivot.rotation[spec.axis] = (spec.quarters * Math.PI) / 2;
      this.releasePivot(pivot);
    }
    this.invalidate();
  }

  private makePivot(axis: Axis, layer: number): Object3D {
    const pivot = new Object3D();
    this.scene.add(pivot);
    for (const c of this.cubies) {
      if (Math.round(c.obj.position[axis]) === layer) pivot.attach(c.obj);
    }
    return pivot;
  }

  private releasePivot(pivot: Object3D): void {
    pivot.updateMatrixWorld(true);
    const m = new Matrix4();
    for (const child of [...pivot.children]) {
      this.scene.attach(child);
      // Remove o erro de ponto flutuante acumulado: posições inteiras, rotações em múltiplos de 90°.
      child.position.round();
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
    const base = this.queue.length > 1 ? FAST_TURN_MS : TURN_MS;
    this.anim = {
      pivot: this.makePivot(spec.axis, spec.layer),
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
   * posição original girada por essa orientação (permite rotações via M/E/S).
   */
  isSolved(): boolean {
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
      const k = Math.min(1, (now - a.start) / a.duration);
      const eased = 1 - Math.pow(1 - k, 3);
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
