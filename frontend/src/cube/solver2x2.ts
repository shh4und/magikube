import type { HintPlan } from './hintTypes';
import {
  ALL_ORIENTATIONS,
  COLOR_NAME_PT,
  type FaceDir,
  type OrientationMap,
  SimCube,
  buildOrientation,
  mapMoves,
  mapWhiteTopAlg,
  mapYellowTopAlg,
  simplifyMoves,
} from './simCube';

type SideFace = 'F' | 'R' | 'B' | 'L';
const SIDES: SideFace[] = ['F', 'R', 'B', 'L'];

const WHITE_CORNERS: Array<{ front: SideFace; right: SideFace; home: [number, number, number] }> = [
  { front: 'F', right: 'R', home: [1, 1, 1] },
  { front: 'R', right: 'B', home: [1, 1, -1] },
  { front: 'B', right: 'L', home: [-1, 1, -1] },
  { front: 'L', right: 'F', home: [-1, 1, 1] },
];

const SUNE_ALG = ['R', 'U', "R'", 'U', 'R', 'U2', "R'"];
const T_PERM_ALG = ['R', 'U', "R'", "U'", "R'", 'F', 'R2', "U'", "R'", "U'", 'R', 'U', "R'", "F'"];

function isWhiteCornerSolved(cube: SimCube, wc: (typeof WHITE_CORNERS)[number]): boolean {
  const [hx, hy, hz] = wc.home;
  const c = cube.at(hx, hy, hz);
  return Boolean(
    c && c.stickers.U === 'U' && c.stickers[wc.front] === wc.front && c.stickers[wc.right] === wc.right,
  );
}

function countSolvedWhiteCorners(cube: SimCube): number {
  let n = 0;
  for (const wc of WHITE_CORNERS) {
    if (isWhiteCornerSolved(cube, wc)) n++;
  }
  return n;
}

function yellowCornersOrientedCount(cube: SimCube): number {
  let n = 0;
  for (const wc of WHITE_CORNERS) {
    const c = cube.at(wc.home[0], -1, wc.home[2]);
    if (c && c.stickers.D === 'D') n++;
  }
  return n;
}

function areYellowCornersAligned(cube: SimCube): boolean {
  for (const wc of WHITE_CORNERS) {
    const c = cube.at(wc.home[0], -1, wc.home[2]);
    if (!c) return false;
    if (c.stickers.D !== 'D' || c.stickers[wc.front] !== wc.front || c.stickers[wc.right] !== wc.right) {
      return false;
    }
  }
  return true;
}

function dMoveFromPower(k: number): string[] {
  const p = ((k % 4) + 4) % 4;
  if (p === 1) return ['D'];
  if (p === 2) return ['D2'];
  if (p === 3) return ["D'"];
  return [];
}

function dTurnsToMatch(x: number, z: number, tx: number, tz: number): number {
  let cx = x;
  let cz = z;
  for (let k = 0; k < 4; k++) {
    if (cx === tx && cz === tz) return k;
    const nx = cz;
    const nz = -cx;
    cx = nx;
    cz = nz;
  }
  return 0;
}

function findDAlignForYellow(cube: SimCube): number | null {
  for (let k = 0; k < 4; k++) {
    const test = cube.clone();
    if (k === 1) test.applyMove('D');
    else if (k === 2) test.applyMove('D2');
    else if (k === 3) test.applyMove("D'");
    if (areYellowCornersAligned(test)) return k;
  }
  return null;
}

function findHeadlightsSide(canon: SimCube): SideFace | null {
  for (const s of SIDES) {
    const cornersOnSide = WHITE_CORNERS.filter((wc) => wc.front === s || wc.right === s).map(
      (wc) => canon.at(wc.home[0], -1, wc.home[2])!,
    );
    if (cornersOnSide.length === 2 && cornersOnSide[0].stickers[s] === cornersOnSide[1].stickers[s]) {
      return s;
    }
  }
  return null;
}

/**
 * Escolhe a orientação rígida (entre as 24 possíveis) que aproveita o maior número
 * de cantos brancos já montados no 2x2 (mantendo o branco em U sempre que empatar).
 */
export function detect2x2BestOrientation(worldCube: SimCube): OrientationMap {
  let best = ALL_ORIENTATIONS[0];
  let bestScore = -1;

  for (const orient of ALL_ORIENTATIONS) {
    const canon = worldCube.toCanonical(orient);
    const whiteSolved = countSolvedWhiteCorners(canon);
    const yellowOri = whiteSolved === 4 ? yellowCornersOrientedCount(canon) : 0;
    const alignBonus = whiteSolved === 4 && yellowOri === 4 && findDAlignForYellow(canon) !== null ? 10 : 0;
    const upBonus = orient.toWorld.U === 'U' ? 2 : orient.toWorld.U === 'D' ? 0 : 1;
    const score = whiteSolved * 100 + yellowOri * 15 + alignBonus + upBonus;
    if (score > bestScore) {
      bestScore = score;
      best = orient;
    }
  }

  return best;
}

function solveFirstLayer2x2(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const unsolved = WHITE_CORNERS.filter((wc) => !isWhiteCornerSolved(canon, wc));
  unsolved.sort((a, b) => {
    const ca = canon.findByColors(['U', a.front, a.right])!;
    const cb = canon.findByColors(['U', b.front, b.right])!;
    return (ca.y === -1 ? 0 : 1) - (cb.y === -1 ? 0 : 1);
  });

  const target = unsolved[0];
  const piece = canon.findByColors(['U', target.front, target.right])!;
  const label = `${COLOR_NAME_PT[target.front]}-${COLOR_NAME_PT[target.right]}`;

  if (piece.y === 1) {
    const slot = WHITE_CORNERS.find((wc) => wc.home[0] === piece.x && wc.home[2] === piece.z)!;
    const ejectMoves = mapWhiteTopAlg(["R'", "D'", 'R'], slot.front);
    return {
      stageIndex: 1,
      totalStages: 3,
      stageId: 'first-layer-2x2',
      stageName: '1ª Camada Branca',
      summary: `Desça o canto Branco-${label} para a camada oposta para encaixá-lo corretamente.`,
      algorithmName: 'Extrair canto',
      canonMoves: ejectMoves,
      highlightHomeKeys: [piece.homeKey],
      canonFocus: 'U',
    };
  }

  const localOrient = buildOrientation('U', target.front);
  const local = canon.toCanonical(localOrient);
  const lp = local.findByColors(['U', target.front, target.right])!;
  const dTurns = dTurnsToMatch(lp.x, lp.z, 1, 1);
  const setupD = dMoveFromPower(dTurns);
  const afterD = local.clone().applyMoves(setupD);
  const atDFR = afterD.at(1, -1, 1)!;

  let insertMoves: string[];
  let algorithmName: string;
  let summary: string;

  if (atDFR.stickers.F === 'U') {
    insertMoves = ["D'", "R'", 'D', 'R'];
    algorithmName = 'Encaixe frontal';
    summary = `Posicione o canto Branco-${label} abaixo do seu lugar e encaixe na 1ª camada.`;
  } else if (atDFR.stickers.R === 'U') {
    insertMoves = ['D', 'F', "D'", "F'"];
    algorithmName = 'Encaixe lateral';
    summary = `Posicione o canto Branco-${label} abaixo do seu lugar e encaixe na 1ª camada.`;
  } else {
    insertMoves = ["R'", 'D2', 'R', 'D2', 'F', "D'", "F'"];
    algorithmName = 'Virar e encaixar';
    summary = `O branco está virado para fora no canto ${label}. Gire-o para a lateral e suba para a 1ª camada.`;
  }

  return {
    stageIndex: 1,
    totalStages: 3,
    stageId: 'first-layer-2x2',
    stageName: '1ª Camada Branca',
    summary,
    algorithmName,
    canonMoves: simplifyMoves(mapWhiteTopAlg([...setupD, ...insertMoves], target.front)),
    highlightHomeKeys: [piece.homeKey],
    canonFocus: 'U',
  };
}

function solveOLL2x2(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const orientedCount = yellowCornersOrientedCount(canon);
  const yellowCornerKeys = WHITE_CORNERS.map((wc) => canon.at(wc.home[0], -1, wc.home[2])!.homeKey);

  for (const f of SIDES) {
    const alg = mapYellowTopAlg(SUNE_ALG, f);
    if (yellowCornersOrientedCount(canon.clone().applyMoves(alg)) === 4) {
      return {
        stageIndex: 2,
        totalStages: 3,
        stageId: 'oll-2x2',
        stageName: 'Face Amarela (OLL)',
        summary: 'Caso Peixe (Sune)! Aplique o algoritmo Sune para completar toda a face amarela.',
        algorithmName: 'Sune',
        canonMoves: alg,
        highlightHomeKeys: yellowCornerKeys,
        canonFocus: 'D',
      };
    }
  }

  let chosenFront: SideFace = 'F';
  let summary: string;

  if (orientedCount === 1) {
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.U === 'D');
      }) ?? 'F';
    summary = 'Aplique Sune uma vez para alinhar os cantos no padrão Peixe.';
  } else if (orientedCount === 2) {
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.F === 'D');
      }) ?? 'F';
    summary = 'Dois cantos amarelos prontos. Aplique Sune para reduzir ao padrão Peixe.';
  } else {
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.L === 'D');
      }) ?? 'F';
    summary = 'Nenhum canto amarelo orientado ainda. Aplique Sune para começar a montar a face amarela.';
  }

  return {
    stageIndex: 2,
    totalStages: 3,
    stageId: 'oll-2x2',
    stageName: 'Face Amarela (OLL)',
    summary,
    algorithmName: 'Sune',
    canonMoves: mapYellowTopAlg(SUNE_ALG, chosenFront),
    highlightHomeKeys: yellowCornerKeys,
    canonFocus: 'D',
  };
}

function solvePLL2x2(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const yellowCornerKeys = WHITE_CORNERS.map((wc) => canon.at(wc.home[0], -1, wc.home[2])!.homeKey);

  const dAlign = findDAlignForYellow(canon);
  if (dAlign !== null && dAlign !== 0) {
    return {
      stageIndex: 3,
      totalStages: 3,
      stageId: 'pll-2x2',
      stageName: 'Alinhar Topo (PLL)',
      summary: 'Todos os cantos estão na ordem certa! Gire a camada amarela para finalizar o 2×2.',
      canonMoves: dMoveFromPower(dAlign),
      highlightHomeKeys: yellowCornerKeys,
      canonFocus: 'D',
    };
  }

  const headlights = findHeadlightsSide(canon);
  let frontFace: SideFace = 'F';
  let summary: string;

  if (headlights) {
    frontFace = SIDES.find((f) => buildOrientation('D', f).toWorld.L === headlights) ?? 'F';
    summary = 'Par de cantos iguais ("faróis") encontrado! Aplique a troca de cantos para resolver o cubo.';
  } else {
    frontFace = 'F';
    summary = 'Sem par de cantos iguais ainda. Aplique a troca de cantos uma vez para criar o par.';
  }

  return {
    stageIndex: 3,
    totalStages: 3,
    stageId: 'pll-2x2',
    stageName: 'Alinhar Topo (PLL)',
    summary,
    algorithmName: 'Troca de Cantos (T-Perm)',
    canonMoves: mapYellowTopAlg(T_PERM_ALG, frontFace),
    highlightHomeKeys: yellowCornerKeys,
    canonFocus: 'D',
  };
}

/** Calcula a próxima dica didática (3 etapas) para qualquer estado válido do cubo 2x2. */
export function computeHint2x2(worldCube: SimCube): HintPlan {
  if (worldCube.isSolved()) {
    return {
      stageIndex: 3,
      totalStages: 3,
      stageId: 'solved',
      stageName: 'Cubo Resolvido',
      summary: 'Parabéns! O cubo 2×2 está completo.',
      moves: [],
      highlightHomeKeys: [],
      focusFace: 'U',
      solved: true,
    };
  }

  const orient = detect2x2BestOrientation(worldCube);
  const canon = worldCube.toCanonical(orient);

  let step: Omit<HintPlan, 'moves' | 'focusFace'> & { canonMoves: string[]; canonFocus: FaceDir };

  if (countSolvedWhiteCorners(canon) < 4) {
    step = solveFirstLayer2x2(canon);
  } else if (yellowCornersOrientedCount(canon) < 4) {
    step = solveOLL2x2(canon);
  } else {
    step = solvePLL2x2(canon);
  }

  return {
    stageIndex: step.stageIndex,
    totalStages: step.totalStages,
    stageId: step.stageId,
    stageName: step.stageName,
    summary: step.summary,
    algorithmName: step.algorithmName,
    moves: mapMoves(step.canonMoves, orient.toWorld),
    highlightHomeKeys: step.highlightHomeKeys,
    focusFace: orient.toWorld[step.canonFocus],
  };
}

/** Helpers exportados para validação de objetivos de lições 2x2. */
export const check2x2Stage = {
  firstLayer: (worldCube: SimCube) => {
    const orient = detect2x2BestOrientation(worldCube);
    return countSolvedWhiteCorners(worldCube.toCanonical(orient)) === 4;
  },
  yellowFace: (worldCube: SimCube) => {
    const orient = detect2x2BestOrientation(worldCube);
    const canon = worldCube.toCanonical(orient);
    return countSolvedWhiteCorners(canon) === 4 && yellowCornersOrientedCount(canon) === 4;
  },
  solved: (worldCube: SimCube) => worldCube.isSolved(),
};
