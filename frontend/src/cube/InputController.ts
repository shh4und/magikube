import { Vector2, Vector3 } from 'three';
import type { CubeEngine, PickResult } from './CubeEngine';
import { type Axis, moveFromRotation, wideMoveFromRotation } from './notation';

const DRAG_THRESHOLD_PX = 10;
const AXES: Axis[] = ['x', 'y', 'z'];

function axisVector(axis: Axis): Vector3 {
  return new Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
}

interface PointerTrack {
  start: Vector2;
  last: Vector2;
  pick: PickResult | null;
}

/**
 * Traduz gestos (Pointer Events: mouse + toque) em ações:
 *  - 1 dedo sobre o cubo          → gira 1 camada;
 *  - 2 dedos sobre o cubo (3x3)    → gira 2 camadas adjacentes juntas (wide: u, d, r, l, f, b);
 *  - arrastar começando fora       → orbita a câmera.
 */
export class InputController {
  enabled = false;
  /** chamado com o movimento WCA resultante de um gesto */
  onMove?: (move: string) => void;

  private pointers = new Map<number, PointerTrack>();
  private mode: 'turn' | 'wide-turn' | 'orbit' | null = null;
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
    if (this.pointers.size >= 2) return;
    this.canvas.setPointerCapture(e.pointerId);
    const pos = new Vector2(e.clientX, e.clientY);
    const pick = this.enabled ? this.engine.pick(e.clientX, e.clientY) : null;
    this.pointers.set(e.pointerId, { start: pos.clone(), last: pos, pick });

    if (this.pointers.size === 1) {
      this.consumed = false;
      this.mode = pick ? 'turn' : 'orbit';
    } else if (this.pointers.size === 2 && !this.consumed) {
      const [p1, p2] = [...this.pointers.values()];
      if (p1.pick && p2.pick) {
        this.mode = 'wide-turn';
      } else {
        this.mode = null;
      }
    }
  };

  private move = (e: PointerEvent): void => {
    const entry = this.pointers.get(e.pointerId);
    if (!entry) return;
    const cur = new Vector2(e.clientX, e.clientY);
    const delta = cur.clone().sub(entry.last);
    entry.last.copy(cur);

    if (this.mode === 'orbit' && this.pointers.size === 1) {
      this.engine.orbit(delta.x, delta.y);
      return;
    }

    if (this.consumed) return;

    if (this.mode === 'turn' && this.pointers.size === 1 && entry.pick) {
      const drag = cur.clone().sub(entry.start);
      if (drag.length() > DRAG_THRESHOLD_PX) {
        this.consumed = true;
        const move = this.resolveSingleTurn(entry.pick, drag);
        if (move) this.onMove?.(move);
      }
    } else if (this.mode === 'wide-turn' && this.pointers.size === 2) {
      const [p1, p2] = [...this.pointers.values()];
      if (!p1.pick || !p2.pick) return;
      const d1 = p1.last.clone().sub(p1.start);
      const d2 = p2.last.clone().sub(p2.start);
      const avg = d1.clone().add(d2).multiplyScalar(0.5);
      if (avg.length() > DRAG_THRESHOLD_PX && d1.dot(d2) > 0) {
        this.consumed = true;
        const move = this.resolveWideTurn(p1.pick, p2.pick, avg);
        if (move) this.onMove?.(move);
      }
    }
  };

  private up = (e: PointerEvent): void => {
    const wasOrbit = this.mode === 'orbit';
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      if (wasOrbit) this.engine.endOrbit();
      this.mode = null;
      this.consumed = false;
    }
  };

  private resolveAxisAndSign(pick: PickResult, drag: Vector2): { axis: Axis; sign: 1 | -1 } | null {
    const dragDir = drag.clone().normalize();
    const origin = this.engine.toScreen(pick.point);

    let best: { dir: Vector3; score: number } | null = null;
    for (const axis of AXES) {
      const t = axisVector(axis);
      if (Math.abs(t.dot(pick.normal)) > 0.5) continue;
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
    return { axis, sign };
  }

  private resolveSingleTurn(pick: PickResult, drag: Vector2): string | null {
    const res = this.resolveAxisAndSign(pick, drag);
    if (!res) return null;
    const layer = this.engine.size === 2 ? Math.sign(pick.cubie[res.axis]) : Math.round(pick.cubie[res.axis]);
    return moveFromRotation(res.axis, layer, res.sign, this.engine.size);
  }

  private resolveWideTurn(pick1: PickResult, pick2: PickResult, drag: Vector2): string | null {
    const res = this.resolveAxisAndSign(pick1, drag);
    if (!res) return null;
    if (this.engine.size === 2) {
      const layer = Math.sign(pick1.cubie[res.axis]);
      return moveFromRotation(res.axis, layer, res.sign, 2);
    }
    const layer1 = Math.round(pick1.cubie[res.axis]);
    const layer2 = Math.round(pick2.cubie[res.axis]);
    if (layer1 === layer2) {
      return moveFromRotation(res.axis, layer1, res.sign, 3);
    }
    return wideMoveFromRotation(res.axis, layer1, layer2, res.sign);
  }

  /** Atalhos de teclado no desktop: U D R L F B M E S (Shift = anti-horário). */
  private key = (e: KeyboardEvent): void => {
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const face = e.key.toUpperCase();
    const allowed = this.engine.size === 2 ? 'UDRLFB' : 'UDRLFBMES';
    if (!allowed.includes(face) || face.length !== 1) return;
    e.preventDefault();
    this.onMove?.(e.shiftKey ? face + "'" : face);
  };
}
