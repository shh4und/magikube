import type { HintPlan } from './hintTypes';
import { FACE_NAME_PT, type FaceDir, SimCube } from './simCube';
import { computeHint2x2 } from './solver2x2';
import { computeHint3x3 } from './solver3x3';

export type { HintPlan } from './hintTypes';

export interface ActiveHintState {
  plan: HintPlan;
  /** Índice do próximo movimento em `plan.moves` */
  stepIndex: number;
  /** Quando o próximo passo é um giro duplo (ex.: R2) e o jogador já fez metade (R ou R'), guarda o segundo quarto de volta */
  halfDoubleRemaining: string | null;
}

const BASIC_FACES_3: FaceDir[] = ['U', 'D', 'R', 'L', 'F', 'B'];
const BASIC_FACES_2: FaceDir[] = ['U', 'R', 'F'];
const SUFFIXES = ['', "'", '2'];

function countSolvedNonCenterCubies(cube: SimCube): number {
  const canon = cube.size === 3 ? cube.toCanonical(cube.detect3x3Orientation()) : cube;
  let solved = 0;
  for (const c of canon.cubies) {
    if (cube.size === 3 && Math.abs(c.hx) + Math.abs(c.hy) + Math.abs(c.hz) === 1) continue;
    if (canon.isCubieSolvedCanonical(c)) solved++;
  }
  return solved;
}

/**
 * Detecta se o cubo está a apenas 1 ou 2 movimentos de face da solução completa.
 * Evita que o método por camadas peça dezenas de movimentos quando o jogador
 * está a 1–2 giros de fechar o cubo (ou nas lições introdutórias).
 */
function findNearSolvedMoves(cube: SimCube): string[] | null {
  // No 3x3, 2 giros de face movem no máximo 14 peças não-centrais (de 20),
  // deixando pelo menos 6 já resolvidas. Pré-filtro O(1) evita busca em cubos embaralhados.
  if (cube.size === 3 && countSolvedNonCenterCubies(cube) < 6) {
    return null;
  }

  const faces = cube.size === 2 ? BASIC_FACES_2 : BASIC_FACES_3;
  const moves: string[] = [];
  for (const f of faces) {
    for (const s of SUFFIXES) moves.push(f + s);
  }

  // Profundidade 1
  for (const m1 of moves) {
    if (cube.clone().applyMove(m1).isSolved()) return [m1];
  }

  // Profundidade 2
  for (const m1 of moves) {
    const c1 = cube.clone().applyMove(m1);
    const f1 = m1[0];
    for (const m2 of moves) {
      if (m2[0] === f1) continue;
      if (c1.clone().applyMove(m2).isSolved()) return [m1, m2];
    }
  }
  return null;
}

/**
 * Calcula um plano de dica a partir do estado atual do cubo (2x2 ou 3x3).
 */
export function computeHint(cube: SimCube): HintPlan {
  if (!cube.isSolved()) {
    const quick = findNearSolvedMoves(cube);
    if (quick) {
      const totalStages = cube.size === 2 ? 3 : 7;
      return {
        stageIndex: totalStages,
        totalStages,
        stageId: 'near-solved',
        stageName: 'Quase lá!',
        summary:
          quick.length === 1
            ? 'Falta apenas 1 movimento para resolver o cubo!'
            : 'Faltam apenas 2 movimentos para resolver o cubo!',
        moves: quick,
        highlightHomeKeys: [],
        focusFace: quick[0][0] as FaceDir,
      };
    }
  }
  return cube.size === 2 ? computeHint2x2(cube) : computeHint3x3(cube);
}

/**
 * Retorna o próximo movimento efetivo que o jogador deve fazer agora
 * (levando em conta giros duplos feitos em dois arrastes de 90°).
 */
export function getNextHintMove(state: ActiveHintState | null): string | null {
  if (!state || state.plan.solved) return null;
  if (state.halfDoubleRemaining) return state.halfDoubleRemaining;
  return state.plan.moves[state.stepIndex] ?? null;
}

/**
 * Formata uma legenda amigável em português para um movimento WCA (ex.: "Direita ↻", "Topo 180°").
 */
export function describeMovePt(move: string): string {
  const face = move[0] as FaceDir;
  const label = FACE_NAME_PT[face] ?? face;
  if (move.endsWith('2')) return `${label} 180° (2×)`;
  if (move.endsWith("'")) return `${label} ↺`;
  return `${label} ↻`;
}

/**
 * Avança o plano de dica após o jogador executar `move` no cubo (cujo estado resultante é `afterCube`).
 * Se o jogador seguiu o movimento sugerido (incluindo fazer um giro duplo `X2` em dois giros `X` ou `X'`),
 * mantém o algoritmo atual para evitar "voltar atrás" no meio de uma fórmula.
 * Se o jogador desviou ou terminou o algoritmo, recalcula do estado atual.
 */
export function advanceHintState(
  current: ActiveHintState | null,
  move: string,
  afterCube: SimCube,
): ActiveHintState {
  if (afterCube.isSolved()) {
    return {
      plan: computeHint(afterCube),
      stepIndex: 0,
      halfDoubleRemaining: null,
    };
  }

  if (current && !current.plan.solved && current.stepIndex < current.plan.moves.length) {
    // Caso 1: completando a segunda metade de um movimento duplo (ex.: R2 feito como R + R)
    if (current.halfDoubleRemaining) {
      if (move === current.halfDoubleRemaining) {
        const nextIndex = current.stepIndex + 1;
        if (nextIndex < current.plan.moves.length) {
          return {
            plan: current.plan,
            stepIndex: nextIndex,
            halfDoubleRemaining: null,
          };
        }
        return {
          plan: computeHint(afterCube),
          stepIndex: 0,
          halfDoubleRemaining: null,
        };
      }
      // Desviou no meio do giro duplo -> recalcula
      return {
        plan: computeHint(afterCube),
        stepIndex: 0,
        halfDoubleRemaining: null,
      };
    }

    const expected = current.plan.moves[current.stepIndex];

    // Match exato (ex.: R === R, R2 === R2 via botão "Fazer" ou teclado)
    if (move === expected) {
      const nextIndex = current.stepIndex + 1;
      if (nextIndex < current.plan.moves.length) {
        return {
          plan: current.plan,
          stepIndex: nextIndex,
          halfDoubleRemaining: null,
        };
      }
      return {
        plan: computeHint(afterCube),
        stepIndex: 0,
        halfDoubleRemaining: null,
      };
    }

    // Match parcial de giro duplo via arraste 90° (esperado "R2", jogador fez "R" ou "R'")
    if (expected.endsWith('2') && (move === expected[0] || move === `${expected[0]}'`)) {
      return {
        plan: current.plan,
        stepIndex: current.stepIndex,
        halfDoubleRemaining: move,
      };
    }
  }

  return {
    plan: computeHint(afterCube),
    stepIndex: 0,
    halfDoubleRemaining: null,
  };
}
