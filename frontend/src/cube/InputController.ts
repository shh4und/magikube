import { Vector2, Vector3 } from 'three';
import type { CubeEngine, PickResult } from './CubeEngine';
import { type Axis, moveFromRotation } from './notation';

const DRAG_THRESHOLD_PX = 10;
const AXES: Axis[] = ['x', 'y', 'z'];

function axisVector(axis: Axis): Vector3 {
  return new Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
}

/**
 * Traduz gestos (Pointer Events: mouse + toque) em ações:
 *  - arrastar começando sobre o cubo  → gira a camada correspondente;
 *  - arrastar começando fora do cubo → orbita a câmera.
 */
export class InputController {
  enabled = false;
  /** chamado com o movimento WCA resultante de um gesto */
  onMove?: (move: string) => void;

  private pointerId: number | null = null;
  private mode: 'turn' | 'orbit' | null = null;
  private start = new Vector2();
  private last = new Vector2();
  private pick: PickResult | null = null;
  private consumed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private engine: CubeEngine,
  ) {
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.up);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.key);
  }

  private down = (e: PointerEvent): void => {
    if (this.pointerId !== null) return; // ignora multitoque
    this.pointerId = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    this.start.set(e.clientX, e.clientY);
    this.last.copy(this.start);
    this.consumed = false;
    this.pick = this.enabled ? this.engine.pick(e.clientX, e.clientY) : null;
    this.mode = this.pick ? 'turn' : 'orbit';
  };

  private move = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    const cur = new Vector2(e.clientX, e.clientY);
    if (this.mode === 'orbit') {
      this.engine.orbit(cur.x - this.last.x, cur.y - this.last.y);
    } else if (this.mode === 'turn' && !this.consumed && cur.distanceTo(this.start) > DRAG_THRESHOLD_PX) {
      this.consumed = true;
      const move = this.resolveTurn(cur.clone().sub(this.start));
      if (move) this.onMove?.(move);
    }
    this.last.copy(cur);
  };

  private up = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.mode = null;
    this.pick = null;
  };

  /**
   * Determina o giro a partir do arraste na tela: escolhe, entre os dois eixos
   * tangentes à face tocada, aquele cuja projeção na tela mais se alinha ao gesto.
   * O eixo de rotação é normal × direção; a camada é a coordenada do cubie nesse eixo.
   */
  private resolveTurn(drag: Vector2): string | null {
    const pick = this.pick;
    if (!pick) return null;
    const dragDir = drag.clone().normalize();
    const origin = this.engine.toScreen(pick.point);

    let best: { dir: Vector3; score: number } | null = null;
    for (const axis of AXES) {
      const t = axisVector(axis);
      if (Math.abs(t.dot(pick.normal)) > 0.5) continue; // eixo da normal
      const screen = this.engine.toScreen(pick.point.clone().addScaledVector(t, 0.5)).sub(origin);
      if (screen.lengthSq() < 1e-6) continue;
      const dot = dragDir.dot(screen.normalize());
      if (!best || Math.abs(dot) > Math.abs(best.score)) best = { dir: t.multiplyScalar(Math.sign(dot)), score: dot };
    }
    if (!best) return null;

    const rot = new Vector3().crossVectors(pick.normal, best.dir);
    const axis = AXES.find((a) => Math.abs(rot[a]) > 0.5);
    if (!axis) return null;
    const sign = (rot[axis] > 0 ? 1 : -1) as 1 | -1;
    const layer = Math.round(pick.cubie[axis]);
    return moveFromRotation(axis, layer, sign);
  }

  /** Atalhos de teclado no desktop: U D R L F B M E S (Shift = anti-horário). */
  private key = (e: KeyboardEvent): void => {
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const face = e.key.toUpperCase();
    if (!'UDRLFBMES'.includes(face) || face.length !== 1) return;
    e.preventDefault();
    this.onMove?.(e.shiftKey ? face + "'" : face);
  };
}
