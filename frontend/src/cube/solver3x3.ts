import type { HintPlan } from './hintTypes';
import {
  COLOR_NAME_PT,
  type FaceDir,
  SimCube,
  type SimCubie,
  buildOrientation,
  formatHomeKey,
  mapMoves,
  mapWhiteTopAlg,
  mapYellowTopAlg,
  simplifyMoves,
} from './simCube';

type SideFace = 'F' | 'R' | 'B' | 'L';

const SIDES: SideFace[] = ['F', 'R', 'B', 'L'];

const SIDE_EDGE_HOME: Record<SideFace, [number, number, number]> = {
  F: [0, 1, 1],
  R: [1, 1, 0],
  B: [0, 1, -1],
  L: [-1, 1, 0],
};

// Cantos da 1ª camada (UFR quando olhando para `front`):
const WHITE_CORNERS: Array<{ front: SideFace; right: SideFace; home: [number, number, number] }> = [
  { front: 'F', right: 'R', home: [1, 1, 1] },
  { front: 'R', right: 'B', home: [1, 1, -1] },
  { front: 'B', right: 'L', home: [-1, 1, -1] },
  { front: 'L', right: 'F', home: [-1, 1, 1] },
];

// Arestas da 2ª camada:
const MIDDLE_EDGES: Array<{ a: SideFace; b: SideFace; home: [number, number, number] }> = [
  { a: 'F', b: 'R', home: [1, 0, 1] },
  { a: 'R', b: 'B', home: [1, 0, -1] },
  { a: 'B', b: 'L', home: [-1, 0, -1] },
  { a: 'L', b: 'F', home: [-1, 0, 1] },
];

const YELLOW_CROSS_ALG = ['F', 'R', 'U', "R'", "U'", "F'"];
const SUNE_ALG = ['R', 'U', "R'", 'U', 'R', 'U2', "R'"];
const MIDDLE_RIGHT_ALG = ['U', 'R', "U'", "R'", "U'", "F'", 'U', 'F'];
const MIDDLE_LEFT_ALG = ["U'", "L'", 'U', 'L', 'U', 'F', "U'", "F'"];
const T_PERM_ALG = ['R', 'U', "R'", "U'", "R'", 'F', 'R2', "U'", "R'", "U'", 'R', 'U', "R'", "F'"];
const UA_PERM_ALG = ['R2', 'U', 'R', 'U', "R'", "U'", "R'", "U'", "R'", 'U', "R'"];
const UB_PERM_ALG = ['R', "U'", 'R', 'U', 'R', 'U', 'R', "U'", "R'", "U'", 'R2'];

function centerHomeKey(dir: FaceDir): string {
  if (dir === 'U') return formatHomeKey(0, 1, 0);
  if (dir === 'D') return formatHomeKey(0, -1, 0);
  if (dir === 'R') return formatHomeKey(1, 0, 0);
  if (dir === 'L') return formatHomeKey(-1, 0, 0);
  if (dir === 'F') return formatHomeKey(0, 0, 1);
  return formatHomeKey(0, 0, -1);
}

function isWhiteCrossEdgeSolved(cube: SimCube, side: SideFace): boolean {
  const [hx, hy, hz] = SIDE_EDGE_HOME[side];
  const c = cube.at(hx, hy, hz);
  return Boolean(c && c.stickers.U === 'U' && c.stickers[side] === side);
}

function isWhiteCrossSolved(cube: SimCube): boolean {
  return SIDES.every((s) => isWhiteCrossEdgeSolved(cube, s));
}

function isWhiteCornerSolved(cube: SimCube, corner: (typeof WHITE_CORNERS)[number]): boolean {
  const [hx, hy, hz] = corner.home;
  const c = cube.at(hx, hy, hz);
  return Boolean(
    c && c.stickers.U === 'U' && c.stickers[corner.front] === corner.front && c.stickers[corner.right] === corner.right,
  );
}

function isFirstLayerSolved(cube: SimCube): boolean {
  return isWhiteCrossSolved(cube) && WHITE_CORNERS.every((c) => isWhiteCornerSolved(cube, c));
}

function isMiddleEdgeSolved(cube: SimCube, edge: (typeof MIDDLE_EDGES)[number]): boolean {
  const [hx, hy, hz] = edge.home;
  const c = cube.at(hx, hy, hz);
  return Boolean(c && c.stickers[edge.a] === edge.a && c.stickers[edge.b] === edge.b);
}

function isTwoLayersSolved(cube: SimCube): boolean {
  return isFirstLayerSolved(cube) && MIDDLE_EDGES.every((e) => isMiddleEdgeSolved(cube, e));
}

function yellowEdgesOriented(cube: SimCube): SideFace[] {
  const out: SideFace[] = [];
  for (const s of SIDES) {
    const [hx, , hz] = SIDE_EDGE_HOME[s];
    const c = cube.at(hx, -1, hz);
    if (c && c.stickers.D === 'D') out.push(s);
  }
  return out;
}

function isYellowCrossSolved(cube: SimCube): boolean {
  return yellowEdgesOriented(cube).length === 4;
}

function yellowCornersOrientedCount(cube: SimCube): number {
  let count = 0;
  for (const wc of WHITE_CORNERS) {
    const [hx, , hz] = wc.home;
    const c = cube.at(hx, -1, hz);
    if (c && c.stickers.D === 'D') count++;
  }
  return count;
}

function isYellowFaceSolved(cube: SimCube): boolean {
  return isYellowCrossSolved(cube) && yellowCornersOrientedCount(cube) === 4;
}

function areYellowCornersAligned(cube: SimCube): boolean {
  for (const wc of WHITE_CORNERS) {
    const [hx, , hz] = wc.home;
    const c = cube.at(hx, -1, hz);
    if (!c) return false;
    if (c.stickers.D !== 'D' || c.stickers[wc.front] !== wc.front || c.stickers[wc.right] !== wc.right) {
      return false;
    }
  }
  return true;
}

/** Verifica em que passo `D` (0..3) todos os 4 cantos amarelos ficam alinhados com os centros. */
function findDAlignForCorners(cube: SimCube): number | null {
  for (let k = 0; k < 4; k++) {
    const test = cube.clone();
    if (k === 1) test.applyMove('D');
    else if (k === 2) test.applyMove('D2');
    else if (k === 3) test.applyMove("D'");
    if (areYellowCornersAligned(test)) return k;
  }
  return null;
}

function dMoveFromPower(k: number): string[] {
  const p = ((k % 4) + 4) % 4;
  if (p === 1) return ['D'];
  if (p === 2) return ['D2'];
  if (p === 3) return ["D'"];
  return [];
}

/** Encontra o número de giros D (0..3) que leva o ponto (x, -1, z) para (tx, -1, tz). */
function dTurnsToMatch(x: number, z: number, tx: number, tz: number): number {
  let cx = x;
  let cz = z;
  for (let k = 0; k < 4; k++) {
    if (cx === tx && cz === tz) return k;
    // D (cw = +1 em torno de +Y): (x, y, z) -> (z, y, -x)
    const nx = cz;
    const nz = -cx;
    cx = nx;
    cz = nz;
  }
  return 0;
}

function solveWhiteCrossStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  // Prefere arestas já na base D para passos mais curtos
  const unsolved = SIDES.filter((s) => !isWhiteCrossEdgeSolved(canon, s));
  unsolved.sort((a, b) => {
    const ca = canon.findByColors(['U', a])!;
    const cb = canon.findByColors(['U', b])!;
    const score = (c: SimCubie) => (c.y === -1 ? 0 : c.y === 0 ? 1 : 2);
    return score(ca) - score(cb);
  });

  const targetSide = unsolved[0];
  const piece = canon.findByColors(['U', targetSide])!;
  const colorLabel = COLOR_NAME_PT[targetSide];
  const highlights = [piece.homeKey, centerHomeKey('U'), centerHomeKey(targetSide)];

  // Transforma para o frame onde `targetSide` está na frente (F) e Branco em cima (U)
  const localOrient = buildOrientation('U', targetSide);
  const local = canon.toCanonical(localOrient);
  const localPiece = local.findByColors(['U', targetSide])!;

  let localMoves: string[];
  let summary: string;

  if (localPiece.y === -1) {
    // Na camada de baixo (D)
    const dTurns = dTurnsToMatch(localPiece.x, localPiece.z, 0, 1);
    const setupD = dMoveFromPower(dTurns);
    const afterD = local.clone().applyMoves(setupD);
    const pAtDF = afterD.at(0, -1, 1)!;

    if (pAtDF.stickers.D === 'U') {
      localMoves = [...setupD, 'F2'];
      summary =
        setupD.length > 0
          ? `Alinhe a aresta Branco-${colorLabel} abaixo do centro ${colorLabel} e gire 180° para subir.`
          : `Gire a face ${colorLabel} 180° para encaixar a aresta Branco-${colorLabel} na cruz.`;
    } else {
      localMoves = [...setupD, 'D', 'R', "F'", "R'"];
      summary = `A aresta Branco-${colorLabel} está invertida na base. Desloque-a para o lado e suba pela face ${colorLabel}.`;
    }
  } else if (localPiece.y === 0) {
    // Na camada do meio
    if (localPiece.x === 1 && localPiece.z === 1) {
      if (localPiece.stickers.R === 'U') {
        localMoves = ["F'"];
        summary = `Gire a face ${colorLabel} para levar a aresta Branco-${colorLabel} direto para a cruz.`;
      } else {
        localMoves = ["R'", "D'", 'R', 'F2'];
        summary = `Desça a aresta Branco-${colorLabel} para a base e suba alinhada ao centro ${colorLabel}.`;
      }
    } else if (localPiece.x === -1 && localPiece.z === 1) {
      if (localPiece.stickers.L === 'U') {
        localMoves = ['F'];
        summary = `Gire a face ${colorLabel} para encaixar a aresta Branco-${colorLabel} na cruz.`;
      } else {
        localMoves = ['L', 'D', "L'", 'F2'];
        summary = `Desça a aresta Branco-${colorLabel} para a base e suba alinhada ao centro ${colorLabel}.`;
      }
    } else if (localPiece.x === 1 && localPiece.z === -1) {
      localMoves = ['R', "D'", "R'"];
      summary = `Retire a aresta Branco-${colorLabel} da camada do meio levando-a para a base.`;
    } else {
      localMoves = ["L'", 'D', 'L'];
      summary = `Retire a aresta Branco-${colorLabel} da camada do meio levando-a para a base.`;
    }
  } else {
    // Na camada de cima (U), em posição errada ou invertida no próprio lugar
    if (localPiece.x === 0 && localPiece.z === 1) {
      localMoves = ['F', "R'", "D'", 'R', 'F2'];
      summary = `A aresta Branco-${colorLabel} está invertida no topo. Desça-a e encaixe novamente orientada.`;
    } else if (localPiece.x === 1 && localPiece.z === 0) {
      localMoves = ['R2'];
      summary = `Desça a aresta Branco-${colorLabel} para a base para posicioná-la sob o centro ${colorLabel}.`;
    } else if (localPiece.x === -1 && localPiece.z === 0) {
      localMoves = ['L2'];
      summary = `Desça a aresta Branco-${colorLabel} para a base para posicioná-la sob o centro ${colorLabel}.`;
    } else {
      localMoves = ['B2'];
      summary = `Desça a aresta Branco-${colorLabel} para a base para posicioná-la sob o centro ${colorLabel}.`;
    }
  }

  return {
    stageIndex: 1,
    totalStages: 7,
    stageId: 'white-cross',
    stageName: 'Cruz Branca',
    summary,
    canonMoves: simplifyMoves(mapWhiteTopAlg(localMoves, targetSide)),
    highlightHomeKeys: highlights,
    canonFocus: 'U',
  };
}

function solveWhiteCornerStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const unsolved = WHITE_CORNERS.filter((wc) => !isWhiteCornerSolved(canon, wc));
  // Prefere cantos que já estão na base (D)
  unsolved.sort((a, b) => {
    const ca = canon.findByColors(['U', a.front, a.right])!;
    const cb = canon.findByColors(['U', b.front, b.right])!;
    return (ca.y === -1 ? 0 : 1) - (cb.y === -1 ? 0 : 1);
  });

  const target = unsolved[0];
  const piece = canon.findByColors(['U', target.front, target.right])!;
  const label = `${COLOR_NAME_PT[target.front]}-${COLOR_NAME_PT[target.right]}`;
  const highlights = [piece.homeKey, centerHomeKey('U'), centerHomeKey(target.front), centerHomeKey(target.right)];

  if (piece.y === 1) {
    // Está no topo (slot errado ou rotacionado): extrai para a base sem mexer nos outros cantos/cruz
    const slot = WHITE_CORNERS.find((wc) => wc.home[0] === piece.x && wc.home[2] === piece.z)!;
    const ejectMoves = mapWhiteTopAlg(["R'", "D'", 'R'], slot.front);
    return {
      stageIndex: 2,
      totalStages: 7,
      stageId: 'white-corners',
      stageName: '1ª Camada',
      summary: `Desça o canto Branco-${label} para a base sem desmanchar a cruz branca.`,
      algorithmName: 'Extrair canto',
      canonMoves: ejectMoves,
      highlightHomeKeys: highlights,
      canonFocus: 'U',
    };
  }

  // Está na base (y === -1): trabalha no frame onde o slot destino é UFR (front = target.front)
  const localOrient = buildOrientation('U', target.front);
  const local = canon.toCanonical(localOrient);
  const lp = local.findByColors(['U', target.front, target.right])!;

  const dTurns = dTurnsToMatch(lp.x, lp.z, 1, 1);
  const setupD = dMoveFromPower(dTurns);
  const afterD = local.clone().applyMoves(setupD);
  const atDFR = afterD.at(1, -1, 1)!;

  let insertMoves: string[];
  let summary: string;
  let algorithmName: string;

  if (atDFR.stickers.F === 'U') {
    insertMoves = ["D'", "R'", 'D', 'R'];
    algorithmName = 'Encaixe frontal';
    summary = `Posicione o canto Branco-${label} abaixo do seu lugar e suba pelo lado direito.`;
  } else if (atDFR.stickers.R === 'U') {
    insertMoves = ['D', 'F', "D'", "F'"];
    algorithmName = 'Encaixe lateral';
    summary = `Posicione o canto Branco-${label} abaixo do seu lugar e suba pela frente.`;
  } else {
    // Branco apontando para baixo (D): gira o canto para a lateral e encaixa
    insertMoves = ["R'", 'D2', 'R', 'D2', 'F', "D'", "F'"];
    algorithmName = 'Virar e encaixar';
    summary = `O branco está virado para baixo no canto ${label}. Gire-o para a lateral e encaixe no topo.`;
  }

  return {
    stageIndex: 2,
    totalStages: 7,
    stageId: 'white-corners',
    stageName: '1ª Camada',
    summary,
    algorithmName,
    canonMoves: simplifyMoves(mapWhiteTopAlg([...setupD, ...insertMoves], target.front)),
    highlightHomeKeys: highlights,
    canonFocus: 'U',
  };
}

function solveMiddleEdgeStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const unsolved = MIDDLE_EDGES.filter((e) => !isMiddleEdgeSolved(canon, e));
  // Prefere arestas da 2ª camada que já estão na camada amarela (D)
  const inD = unsolved.find((e) => canon.findByColors([e.a, e.b])!.y === -1);

  if (inD) {
    const piece = canon.findByColors([inD.a, inD.b])!;
    // Identifica qual cor está na lateral e qual está na face D
    const bottomColor = piece.stickers.D as SideFace;
    const sideColor = (bottomColor === inD.a ? inD.b : inD.a) as SideFace;
    const [tx, , tz] = SIDE_EDGE_HOME[sideColor];
    const dTurns = dTurnsToMatch(piece.x, piece.z, tx, tz);
    const setupD = dMoveFromPower(dTurns);

    // No frame Yellow-on-Top olhando para `sideColor`:
    const ytOrient = buildOrientation('D', sideColor);
    const goesRight = ytOrient.toWorld.R === bottomColor;
    const alg = mapYellowTopAlg(goesRight ? MIDDLE_RIGHT_ALG : MIDDLE_LEFT_ALG, sideColor);

    const highlights = [piece.homeKey, centerHomeKey(inD.a), centerHomeKey(inD.b)];
    return {
      stageIndex: 3,
      totalStages: 7,
      stageId: 'middle-edges',
      stageName: '2ª Camada',
      summary: `Alinhe a aresta ${COLOR_NAME_PT[sideColor]}-${COLOR_NAME_PT[bottomColor]} com o centro ${COLOR_NAME_PT[sideColor]} e encaixe na 2ª camada.`,
      algorithmName: goesRight ? '2ª Camada (Direita)' : '2ª Camada (Esquerda)',
      canonMoves: simplifyMoves([...setupD, ...alg]),
      highlightHomeKeys: highlights,
      canonFocus: 'D',
    };
  }

  // Todas as arestas restantes estão presas na camada do meio (invertidas ou trocadas): ejeta uma
  const stuckSlot = unsolved[0];
  const stuckPiece = canon.at(...stuckSlot.home)!;
  // No frame Yellow-on-Top, qual frontFace tem este slot em FR_yt?
  // FR_yt tem faces frontFace e R_yt = cross(D, frontFace).
  const frontForEject = SIDES.find((f) => {
    const o = buildOrientation('D', f);
    const r = o.toWorld.R;
    return (f === stuckSlot.a && r === stuckSlot.b) || (f === stuckSlot.b && r === stuckSlot.a);
  })!;

  const alg = mapYellowTopAlg(MIDDLE_RIGHT_ALG, frontForEject);
  return {
    stageIndex: 3,
    totalStages: 7,
    stageId: 'middle-edges',
    stageName: '2ª Camada',
    summary: `A aresta está presa na camada do meio. Aplique o algoritmo da 2ª camada para trazê-la à face amarela.`,
    algorithmName: 'Extrair da 2ª Camada',
    canonMoves: alg,
    highlightHomeKeys: [stuckPiece.homeKey, centerHomeKey(stuckSlot.a), centerHomeKey(stuckSlot.b)],
    canonFocus: 'D',
  };
}

function solveYellowCrossStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const oriented = yellowEdgesOriented(canon);
  const yellowEdgeKeys = SIDES.map((s) => {
    const [hx, , hz] = SIDE_EDGE_HOME[s];
    return canon.at(hx, -1, hz)!.homeKey;
  });

  let frontFace: SideFace = 'F';
  let summary: string;

  if (oriented.length === 0) {
    frontFace = 'F';
    summary = 'Você tem apenas o centro amarelo. Aplique o algoritmo da Cruz Amarela para formar um "L".';
  } else {
    // Verifica se é Linha (opostos) ou L (adjacentes)
    const isLine =
      (oriented.includes('F') && oriented.includes('B')) || (oriented.includes('R') && oriented.includes('L'));
    if (isLine) {
      // Coloca a linha na horizontal (UL_yt e UR_yt) -> ou seja, frontFace NÃO está em `oriented`
      frontFace = SIDES.find((s) => !oriented.includes(s))!;
      summary = 'Você formou uma linha amarela! Mantenha-a na horizontal e finalize a Cruz Amarela.';
    } else {
      // L-shape: coloca os 2 orientados em UB_yt e UL_yt
      frontFace =
        SIDES.find((f) => {
          const o = buildOrientation('D', f);
          return oriented.includes(o.toWorld.B as SideFace) && oriented.includes(o.toWorld.L as SideFace);
        }) ?? 'F';
      summary = 'Você tem um "L" amarelo! Aplique o algoritmo para transformá-lo em uma linha e depois na cruz.';
    }
  }

  return {
    stageIndex: 4,
    totalStages: 7,
    stageId: 'yellow-cross',
    stageName: 'Cruz Amarela',
    summary,
    algorithmName: "F R U R' U' F'",
    canonMoves: mapYellowTopAlg(YELLOW_CROSS_ALG, frontFace),
    highlightHomeKeys: [centerHomeKey('D'), ...yellowEdgeKeys],
    canonFocus: 'D',
  };
}

function solveYellowFaceStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const orientedCount = yellowCornersOrientedCount(canon);
  const yellowCornerKeys = WHITE_CORNERS.map((wc) => canon.at(wc.home[0], -1, wc.home[2])!.homeKey);

  // Primeiro checa se alguma das 4 orientações de Sune resolve a face amarela em 1 único golpe!
  for (const f of SIDES) {
    const alg = mapYellowTopAlg(SUNE_ALG, f);
    if (isYellowFaceSolved(canon.clone().applyMoves(alg))) {
      return {
        stageIndex: 5,
        totalStages: 7,
        stageId: 'yellow-face',
        stageName: 'Face Amarela',
        summary: 'Caso Peixe (Sune)! Aplique o algoritmo Sune para completar toda a face amarela.',
        algorithmName: 'Sune',
        canonMoves: alg,
        highlightHomeKeys: yellowCornerKeys,
        canonFocus: 'D',
      };
    }
  }

  // Caso geral: escolhe o ângulo clássico do Sune de acordo com o número de cantos amarelos orientados
  let chosenFront: SideFace = 'F';
  let summary: string;

  if (orientedCount === 1) {
    // Coloca o canto orientado em UFL_yt (frente-esquerda no frame Amarelo-no-topo)
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        // Em yt, UFL está em (-1, 1, 1)
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.U === 'D');
      }) ?? 'F';
    summary = 'Aplique Sune uma vez para alinhar os cantos no padrão Peixe e completar a face amarela.';
  } else if (orientedCount === 2) {
    // Coloca um canto com amarelo apontando para F_yt na posição UFL_yt
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.F === 'D');
      }) ?? 'F';
    summary = 'Dois cantos amarelos prontos. Aplique Sune para reduzir ao padrão Peixe.';
  } else {
    // 0 cantos orientados: coloca um canto com amarelo apontando para L_yt na posição UFL_yt
    chosenFront =
      SIDES.find((f) => {
        const yt = canon.toCanonical(buildOrientation('D', f));
        const c = yt.at(-1, 1, 1);
        return Boolean(c && c.stickers.L === 'D');
      }) ?? 'F';
    summary = 'Nenhum canto amarelo virado ainda. Aplique Sune para começar a orientar os cantos.';
  }

  return {
    stageIndex: 5,
    totalStages: 7,
    stageId: 'yellow-face',
    stageName: 'Face Amarela',
    summary,
    algorithmName: 'Sune',
    canonMoves: mapYellowTopAlg(SUNE_ALG, chosenFront),
    highlightHomeKeys: yellowCornerKeys,
    canonFocus: 'D',
  };
}

/** Encontra uma face lateral com "faróis" (2 cantos amarelos daquela face com a mesma cor lateral). */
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

function solveYellowCornersPermStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const yellowCornerKeys = WHITE_CORNERS.map((wc) => canon.at(wc.home[0], -1, wc.home[2])!.homeKey);

  // Verifica se apenas um giro da camada amarela (D) já alinha todos os cantos
  const dAlign = findDAlignForCorners(canon);
  if (dAlign !== null && dAlign !== 0) {
    return {
      stageIndex: 6,
      totalStages: 7,
      stageId: 'yellow-corners-perm',
      stageName: 'Cantos Amarelos',
      summary: 'Todos os cantos amarelos já estão na ordem certa! Gire a camada amarela para alinhar com os centros.',
      canonMoves: dMoveFromPower(dAlign),
      highlightHomeKeys: yellowCornerKeys,
      canonFocus: 'D',
    };
  }

  const headlights = findHeadlightsSide(canon);
  let frontFace: SideFace = 'F';
  let summary: string;

  if (headlights) {
    // T-perm troca os 2 cantos da direita (R_yt); então os faróis ficam na esquerda (L_yt)
    frontFace =
      SIDES.find((f) => buildOrientation('D', f).toWorld.L === headlights) ?? 'F';
    summary = 'Par de cantos iguais ("faróis") encontrado! Aplique a troca de cantos para alinhar os quatro cantos.';
  } else {
    frontFace = 'F';
    summary = 'Sem par de cantos iguais ainda. Aplique a troca de cantos uma vez para criar o par ("faróis").';
  }

  return {
    stageIndex: 6,
    totalStages: 7,
    stageId: 'yellow-corners-perm',
    stageName: 'Cantos Amarelos',
    summary,
    algorithmName: 'Troca de Cantos (T-Perm)',
    canonMoves: mapYellowTopAlg(T_PERM_ALG, frontFace),
    highlightHomeKeys: yellowCornerKeys,
    canonFocus: 'D',
  };
}

function solveYellowEdgesPermStep(canon: SimCube): Omit<HintPlan, 'moves' | 'focusFace'> & {
  canonMoves: string[];
  canonFocus: FaceDir;
} {
  const yellowEdgeKeys = SIDES.map((s) => {
    const [hx, , hz] = SIDE_EDGE_HOME[s];
    return canon.at(hx, -1, hz)!.homeKey;
  });

  // Checa se alguma Ua ou Ub de qualquer ângulo resolve o cubo imediatamente
  for (const f of SIDES) {
    const ua = mapYellowTopAlg(UA_PERM_ALG, f);
    if (canon.clone().applyMoves(ua).isSolved()) {
      return {
        stageIndex: 7,
        totalStages: 7,
        stageId: 'yellow-edges-perm',
        stageName: 'Arestas Finais',
        summary: 'Último passo! Cicle as 3 arestas restantes no sentido anti-horário para resolver o cubo.',
        algorithmName: 'Ciclo de Arestas (Ua)',
        canonMoves: ua,
        highlightHomeKeys: yellowEdgeKeys,
        canonFocus: 'D',
      };
    }
    const ub = mapYellowTopAlg(UB_PERM_ALG, f);
    if (canon.clone().applyMoves(ub).isSolved()) {
      return {
        stageIndex: 7,
        totalStages: 7,
        stageId: 'yellow-edges-perm',
        stageName: 'Arestas Finais',
        summary: 'Último passo! Cicle as 3 arestas restantes no sentido horário para resolver o cubo.',
        algorithmName: 'Ciclo de Arestas (Ub)',
        canonMoves: ub,
        highlightHomeKeys: yellowEdgeKeys,
        canonFocus: 'D',
      };
    }
  }

  // Nenhuma aresta lateral pronta (H-perm ou Z-perm): aplica Ua uma vez para deixar 1 aresta resolvida
  return {
    stageIndex: 7,
    totalStages: 7,
    stageId: 'yellow-edges-perm',
    stageName: 'Arestas Finais',
    summary: 'As 4 arestas amarelas precisam trocar de lugar. Aplique o ciclo uma vez para alinhar uma face.',
    algorithmName: 'Ciclo de Arestas (Ua)',
    canonMoves: mapYellowTopAlg(UA_PERM_ALG, 'F'),
    highlightHomeKeys: yellowEdgeKeys,
    canonFocus: 'D',
  };
}

/**
 * Calcula a próxima dica didática (Método de Camadas) para qualquer estado válido do cubo 3x3.
 * Suporta giros de fatia (M/E/S) e camadas duplas detectando automaticamente a orientação dos centros.
 */
export function computeHint3x3(worldCube: SimCube): HintPlan {
  const orient = worldCube.detect3x3Orientation();
  const canon = worldCube.toCanonical(orient);

  if (canon.isSolved()) {
    return {
      stageIndex: 7,
      totalStages: 7,
      stageId: 'solved',
      stageName: 'Cubo Resolvido',
      summary: 'Parabéns! Todas as camadas do cubo 3×3 estão completas.',
      moves: [],
      highlightHomeKeys: [],
      focusFace: orient.toWorld.U,
      solved: true,
    };
  }

  let step: Omit<HintPlan, 'moves' | 'focusFace'> & { canonMoves: string[]; canonFocus: FaceDir };

  if (!isWhiteCrossSolved(canon)) {
    step = solveWhiteCrossStep(canon);
  } else if (!isFirstLayerSolved(canon)) {
    step = solveWhiteCornerStep(canon);
  } else if (!isTwoLayersSolved(canon)) {
    step = solveMiddleEdgeStep(canon);
  } else if (!isYellowCrossSolved(canon)) {
    step = solveYellowCrossStep(canon);
  } else if (!isYellowFaceSolved(canon)) {
    step = solveYellowFaceStep(canon);
  } else if (!areYellowCornersAligned(canon)) {
    step = solveYellowCornersPermStep(canon);
  } else {
    step = solveYellowEdgesPermStep(canon);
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

/** Helpers exportados para validação de objetivos de lições 3x3. */
export const check3x3Stage = {
  whiteCross: (worldCube: SimCube) => isWhiteCrossSolved(worldCube.toCanonical(worldCube.detect3x3Orientation())),
  firstLayer: (worldCube: SimCube) => isFirstLayerSolved(worldCube.toCanonical(worldCube.detect3x3Orientation())),
  twoLayers: (worldCube: SimCube) => isTwoLayersSolved(worldCube.toCanonical(worldCube.detect3x3Orientation())),
  yellowCross: (worldCube: SimCube) => {
    const c = worldCube.toCanonical(worldCube.detect3x3Orientation());
    return isTwoLayersSolved(c) && isYellowCrossSolved(c);
  },
  yellowFace: (worldCube: SimCube) => {
    const c = worldCube.toCanonical(worldCube.detect3x3Orientation());
    return isTwoLayersSolved(c) && isYellowFaceSolved(c);
  },
  solved: (worldCube: SimCube) => worldCube.isSolved(),
};
