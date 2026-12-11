// Notação WCA e mapeamento para rotações no espaço do Three.js
// (+X = direita, +Y = cima, +Z = frente). Um giro horário de uma face,
// olhando de fora para ela, é uma rotação NEGATIVA em torno do eixo que aponta para fora.

export type CubeSize = 2 | 3;
export type CubeMode = '3x3' | '2x2';
export type Axis = 'x' | 'y' | 'z';
export type Face = 'U' | 'D' | 'R' | 'L' | 'F' | 'B' | 'M' | 'E' | 'S' | 'u' | 'd' | 'r' | 'l' | 'f' | 'b';

interface FaceSpec {
  axis: Axis;
  layers: Array<1 | 0 | -1>;
  /** sinal da rotação (em torno do eixo positivo) para o giro horário */
  cw: 1 | -1;
}

export const FACES: Record<Face, FaceSpec> = {
  U: { axis: 'y', layers: [1], cw: -1 },
  D: { axis: 'y', layers: [-1], cw: 1 },
  R: { axis: 'x', layers: [1], cw: -1 },
  L: { axis: 'x', layers: [-1], cw: 1 },
  F: { axis: 'z', layers: [1], cw: -1 },
  B: { axis: 'z', layers: [-1], cw: 1 },
  M: { axis: 'x', layers: [0], cw: 1 },
  E: { axis: 'y', layers: [0], cw: 1 },
  S: { axis: 'z', layers: [0], cw: -1 },
  u: { axis: 'y', layers: [1, 0], cw: -1 },
  d: { axis: 'y', layers: [-1, 0], cw: 1 },
  r: { axis: 'x', layers: [1, 0], cw: -1 },
  l: { axis: 'x', layers: [-1, 0], cw: 1 },
  f: { axis: 'z', layers: [1, 0], cw: -1 },
  b: { axis: 'z', layers: [-1, 0], cw: 1 },
};

export interface MoveSpec {
  face: Face;
  axis: Axis;
  layers: Array<1 | 0 | -1>;
  /** quartos de volta em torno do eixo positivo: ±1 ou ±2 */
  quarters: number;
}

const MOVE_RE = /^([UDRLFBMESurfdlb])(2|')?$/;

export function isMove(s: string): boolean {
  return MOVE_RE.test(s);
}

export function parseMove(move: string): MoveSpec {
  const m = MOVE_RE.exec(move);
  if (!m) throw new Error(`movimento inválido: ${move}`);
  const face = m[1] as Face;
  const spec = FACES[face];
  const power = m[2] === '2' ? 2 : m[2] === "'" ? -1 : 1;
  return { face, axis: spec.axis, layers: spec.layers, quarters: spec.cw * power };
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
export function moveFromRotation(axis: Axis, layer: number, sign: 1 | -1, size: CubeSize = 3): string | null {
  if (size === 2 && layer === 0) return null;
  const face = (Object.keys(FACES) as Face[]).find(
    (f) => FACES[f].axis === axis && FACES[f].layers.length === 1 && FACES[f].layers[0] === layer,
  );
  if (!face) return null;
  return sign === FACES[face].cw ? face : face + "'";
}

/** Converte um giro simultâneo de 2 camadas adjacentes (3x3) no movimento wide correspondente. */
export function wideMoveFromRotation(axis: Axis, layerA: number, layerB: number, sign: 1 | -1): string | null {
  const pair = [layerA, layerB].sort((a, b) => a - b);
  if (pair[0] === pair[1]) return null;
  const face = (Object.keys(FACES) as Face[]).find((f) => {
    const spec = FACES[f];
    if (spec.axis !== axis || spec.layers.length !== 2) return false;
    const s = [...spec.layers].sort((a, b) => a - b);
    return s[0] === pair[0] && s[1] === pair[1];
  });
  if (!face) return null;
  return sign === FACES[face].cw ? face : face + "'";
}

/** Gera um embaralhamento local aleatório para o modo treino. */
export function generateLocalScramble(size: CubeSize): string[] {
  const faces: Face[] = size === 2 ? ['U', 'R', 'F'] : ['U', 'D', 'R', 'L', 'F', 'B'];
  const suffixes = ['', "'", '2'];
  const length = size === 2 ? 11 : 20;
  const out: string[] = [];
  let prev = '';
  let prev2 = '';
  for (let i = 0; i < length; i++) {
    const candidates = faces.filter((f) => {
      if (f === prev) return false;
      // Evita repetir o mesmo eixo em sequência (ex.: U D U)
      if (prev && prev2 && FACES[f].axis === FACES[prev as Face].axis && FACES[f].axis === FACES[prev2 as Face].axis) {
        return false;
      }
      return true;
    });
    const face = candidates[Math.floor(Math.random() * candidates.length)];
    const suffix = suffixes[Math.floor(Math.random() * suffixes.length)];
    out.push(face + suffix);
    prev2 = prev;
    prev = face;
  }
  return out;
}
