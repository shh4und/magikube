// Notação WCA e mapeamento para rotações no espaço do Three.js
// (+X = direita, +Y = cima, +Z = frente). Um giro horário de uma face,
// olhando de fora para ela, é uma rotação NEGATIVA em torno do eixo que aponta para fora.

export type Axis = 'x' | 'y' | 'z';
export type Face = 'U' | 'D' | 'R' | 'L' | 'F' | 'B' | 'M' | 'E' | 'S';

interface FaceSpec {
  axis: Axis;
  layer: 1 | 0 | -1;
  /** sinal da rotação (em torno do eixo positivo) para o giro horário */
  cw: 1 | -1;
}

export const FACES: Record<Face, FaceSpec> = {
  U: { axis: 'y', layer: 1, cw: -1 },
  D: { axis: 'y', layer: -1, cw: 1 },
  R: { axis: 'x', layer: 1, cw: -1 },
  L: { axis: 'x', layer: -1, cw: 1 },
  F: { axis: 'z', layer: 1, cw: -1 },
  B: { axis: 'z', layer: -1, cw: 1 },
  M: { axis: 'x', layer: 0, cw: 1 },
  E: { axis: 'y', layer: 0, cw: 1 },
  S: { axis: 'z', layer: 0, cw: -1 },
};

export interface MoveSpec {
  face: Face;
  axis: Axis;
  layer: 1 | 0 | -1;
  /** quartos de volta em torno do eixo positivo: ±1 ou ±2 */
  quarters: number;
}

const MOVE_RE = /^([UDRLFBMES])(2|')?$/;

export function isMove(s: string): boolean {
  return MOVE_RE.test(s);
}

export function parseMove(move: string): MoveSpec {
  const m = MOVE_RE.exec(move);
  if (!m) throw new Error(`movimento inválido: ${move}`);
  const face = m[1] as Face;
  const spec = FACES[face];
  const power = m[2] === '2' ? 2 : m[2] === "'" ? -1 : 1;
  return { face, axis: spec.axis, layer: spec.layer, quarters: spec.cw * power };
}

export function inverseMove(move: string): string {
  if (move.endsWith('2')) return move;
  if (move.endsWith("'")) return move.slice(0, -1);
  return move + "'";
}

/**
 * Converte uma rotação de um quarto de volta (sign = ±1 em torno do eixo positivo)
 * de uma camada (incluindo as fatias centrais M, E, S) no movimento WCA correspondente.
 */
export function moveFromRotation(axis: Axis, layer: number, sign: 1 | -1): string | null {
  const face = (Object.keys(FACES) as Face[]).find((f) => FACES[f].axis === axis && FACES[f].layer === layer);
  if (!face) return null;
  return sign === FACES[face].cw ? face : face + "'";
}
