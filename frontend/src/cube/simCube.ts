import { type Axis, type CubeSize, parseMove } from './notation';

export type ColorKey = 'U' | 'D' | 'F' | 'B' | 'R' | 'L';
export type FaceDir = 'U' | 'D' | 'F' | 'B' | 'R' | 'L';

export interface SimCubie {
  /** Chave estável da posição original no CubeEngine (ex.: "1,1,1" ou "0.5,-0.5,0.5") */
  homeKey: string;
  /** Coordenadas de origem normalizadas em {-1, 0, 1} */
  hx: number;
  hy: number;
  hz: number;
  /** Coordenadas atuais normalizadas em {-1, 0, 1} */
  x: number;
  y: number;
  z: number;
  /** Adesivos presentes nas direções externas atuais */
  stickers: Partial<Record<FaceDir, ColorKey>>;
}

export const ALL_DIRS: FaceDir[] = ['U', 'D', 'F', 'B', 'R', 'L'];

export const DIR_VEC: Record<FaceDir, [number, number, number]> = {
  U: [0, 1, 0],
  D: [0, -1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

export const OPPOSITE_DIR: Record<FaceDir, FaceDir> = {
  U: 'D',
  D: 'U',
  R: 'L',
  L: 'R',
  F: 'B',
  B: 'F',
};

export const COLOR_NAME_PT: Record<ColorKey, string> = {
  U: 'Branco',
  D: 'Amarelo',
  F: 'Verde',
  B: 'Azul',
  R: 'Vermelho',
  L: 'Laranja',
};

export const FACE_NAME_PT: Record<FaceDir, string> = {
  U: 'Topo',
  D: 'Base',
  F: 'Frente',
  B: 'Trás',
  R: 'Direita',
  L: 'Esquerda',
};

export function vecToDir(x: number, y: number, z: number): FaceDir {
  if (y === 1) return 'U';
  if (y === -1) return 'D';
  if (x === 1) return 'R';
  if (x === -1) return 'L';
  if (z === 1) return 'F';
  return 'B';
}

export function crossDir(a: FaceDir, b: FaceDir): FaceDir {
  const [ax, ay, az] = DIR_VEC[a];
  const [bx, by, bz] = DIR_VEC[b];
  return vecToDir(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
}

export function rotateVecOnce(x: number, y: number, z: number, axis: Axis): [number, number, number] {
  if (axis === 'x') return [x, -z, y];
  if (axis === 'y') return [z, y, -x];
  return [-y, x, z];
}

export function rotateVec(x: number, y: number, z: number, axis: Axis, quarters: number): [number, number, number] {
  const steps = ((quarters % 4) + 4) % 4;
  let rx = x;
  let ry = y;
  let rz = z;
  for (let i = 0; i < steps; i++) {
    [rx, ry, rz] = rotateVecOnce(rx, ry, rz, axis);
  }
  return [rx, ry, rz];
}

export function rotateDir(dir: FaceDir, axis: Axis, quarters: number): FaceDir {
  const [dx, dy, dz] = DIR_VEC[dir];
  const [rx, ry, rz] = rotateVec(dx, dy, dz, axis, quarters);
  return vecToDir(rx, ry, rz);
}

/** Mapeamento de rotação rígida (SO(3)): direção canônica -> direção no mundo. */
export interface OrientationMap {
  toWorld: Record<FaceDir, FaceDir>;
  toCanonical: Record<FaceDir, FaceDir>;
}

export function buildOrientation(uWorld: FaceDir, fWorld: FaceDir): OrientationMap {
  const rWorld = crossDir(uWorld, fWorld);
  const toWorld: Record<FaceDir, FaceDir> = {
    U: uWorld,
    D: OPPOSITE_DIR[uWorld],
    F: fWorld,
    B: OPPOSITE_DIR[fWorld],
    R: rWorld,
    L: OPPOSITE_DIR[rWorld],
  };
  const toCanonical = {} as Record<FaceDir, FaceDir>;
  for (const d of ALL_DIRS) {
    toCanonical[toWorld[d]] = d;
  }
  return { toWorld, toCanonical };
}

/** Todas as 24 orientações rígidas possíveis do cubo. */
export const ALL_ORIENTATIONS: OrientationMap[] = (() => {
  const list: OrientationMap[] = [];
  for (const u of ALL_DIRS) {
    for (const f of ALL_DIRS) {
      if (f === u || f === OPPOSITE_DIR[u]) continue;
      list.push(buildOrientation(u, f));
    }
  }
  return list;
})();

export function mapMove(move: string, faceMap: Record<FaceDir, FaceDir>): string {
  const face = move[0] as FaceDir;
  const suffix = move.slice(1);
  return (faceMap[face] ?? face) + suffix;
}

export function mapMoves(moves: string[], faceMap: Record<FaceDir, FaceDir>): string[] {
  return moves.map((m) => mapMove(m, faceMap));
}

/**
 * Converte um algoritmo escrito na convenção didática clássica
 * (Amarelo no topo U, Branco na base D, olhando para `frontFace` na lateral)
 * para o nosso frame canônico onde Branco = U e Amarelo = D.
 *
 * Para isso aplicamos rotação z2 (U<->D, R<->L, F->F, B->B) composta com a
 * rotação em torno de Y que leva F até `frontFace`.
 */
export function mapYellowTopAlg(alg: string[], frontFace: 'F' | 'R' | 'B' | 'L'): string[] {
  // No frame com Amarelo em U e `frontFace` na frente, qual é a direção no frame canônico (Branco em U)?
  // U_yt -> D (amarelo)
  // D_yt -> U (branco)
  // F_yt -> frontFace
  // R_yt -> cross(U_yt, F_yt) = cross(D, frontFace)
  const orient = buildOrientation('D', frontFace);
  return mapMoves(alg, orient.toWorld);
}

/**
 * Converte um algoritmo escrito no frame Branco em U (padrão do nosso cubo)
 * olhando para `frontFace` na lateral.
 */
export function mapWhiteTopAlg(alg: string[], frontFace: 'F' | 'R' | 'B' | 'L'): string[] {
  const orient = buildOrientation('U', frontFace);
  return mapMoves(alg, orient.toWorld);
}

/** Simplifica uma sequência de movimentos de face cancelando redundâncias consecutivas. */
export function simplifyMoves(moves: string[]): string[] {
  const stack: Array<{ face: string; power: number }> = [];
  for (const m of moves) {
    if (!m) continue;
    const face = m[0];
    const power = m.endsWith('2') ? 2 : m.endsWith("'") ? 3 : 1;
    if (stack.length > 0 && stack[stack.length - 1].face === face) {
      const next = (stack[stack.length - 1].power + power) % 4;
      if (next === 0) stack.pop();
      else stack[stack.length - 1].power = next;
    } else {
      stack.push({ face, power });
    }
  }
  return stack.map(({ face, power }) => (power === 1 ? face : power === 2 ? `${face}2` : `${face}'`));
}

/** Formata chave de home idêntica à do CubeEngine. */
export function formatHomeKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

/**
 * Representação pura e rápida do estado do cubo (2x2 ou 3x3), com a mesma
 * geometria e convenção de sinais do CubeEngine.
 */
export class SimCube {
  readonly size: CubeSize;
  readonly cubies: SimCubie[];

  constructor(size: CubeSize, cubies?: SimCubie[]) {
    this.size = size;
    if (cubies) {
      this.cubies = cubies;
      return;
    }
    this.cubies = [];
    const coords = size === 2 ? [-1, 1] : [-1, 0, 1];
    const scale = size === 2 ? 0.5 : 1;
    for (const x of coords) {
      for (const y of coords) {
        for (const z of coords) {
          if (size === 3 && x === 0 && y === 0 && z === 0) continue;
          const stickers: Partial<Record<FaceDir, ColorKey>> = {};
          if (x === 1) stickers.R = 'R';
          if (x === -1) stickers.L = 'L';
          if (y === 1) stickers.U = 'U';
          if (y === -1) stickers.D = 'D';
          if (z === 1) stickers.F = 'F';
          if (z === -1) stickers.B = 'B';
          this.cubies.push({
            homeKey: formatHomeKey(x * scale, y * scale, z * scale),
            hx: x,
            hy: y,
            hz: z,
            x,
            y,
            z,
            stickers,
          });
        }
      }
    }
  }

  clone(): SimCube {
    return new SimCube(
      this.size,
      this.cubies.map((c) => ({
        homeKey: c.homeKey,
        hx: c.hx,
        hy: c.hy,
        hz: c.hz,
        x: c.x,
        y: c.y,
        z: c.z,
        stickers: { ...c.stickers },
      })),
    );
  }

  applyMove(move: string): this {
    const spec = parseMove(move);
    if (this.size === 2 && (spec.layers.length > 1 || spec.layers[0] === 0)) {
      return this;
    }
    for (const c of this.cubies) {
      const coord = spec.axis === 'x' ? c.x : spec.axis === 'y' ? c.y : c.z;
      if (!spec.layers.includes(coord as 1 | 0 | -1)) continue;
      const [nx, ny, nz] = rotateVec(c.x, c.y, c.z, spec.axis, spec.quarters);
      c.x = nx;
      c.y = ny;
      c.z = nz;
      const nextStickers: Partial<Record<FaceDir, ColorKey>> = {};
      for (const d of ALL_DIRS) {
        const col = c.stickers[d];
        if (col) {
          nextStickers[rotateDir(d, spec.axis, spec.quarters)] = col;
        }
      }
      c.stickers = nextStickers;
    }
    return this;
  }

  applyMoves(moves: string[]): this {
    for (const m of moves) this.applyMove(m);
    return this;
  }

  /** Transforma todas as posições e direções do cubo para o frame canônico definido por `orient`. */
  toCanonical(orient: OrientationMap): SimCube {
    const [rx, ry, rz] = DIR_VEC[orient.toWorld.R];
    const [ux, uy, uz] = DIR_VEC[orient.toWorld.U];
    const [fx, fy, fz] = DIR_VEC[orient.toWorld.F];

    return new SimCube(
      this.size,
      this.cubies.map((c) => {
        const cx = c.x * rx + c.y * ry + c.z * rz;
        const cy = c.x * ux + c.y * uy + c.z * uz;
        const cz = c.x * fx + c.y * fy + c.z * fz;
        const nextStickers: Partial<Record<FaceDir, ColorKey>> = {};
        for (const d of ALL_DIRS) {
          const col = c.stickers[d];
          if (col) {
            nextStickers[orient.toCanonical[d]] = col;
          }
        }
        return {
          homeKey: c.homeKey,
          hx: c.hx,
          hy: c.hy,
          hz: c.hz,
          x: cx,
          y: cy,
          z: cz,
          stickers: nextStickers,
        };
      }),
    );
  }

  /** Encontra a orientação atual dos centros no 3x3 (suporta giros de fatia M/E/S e wide). */
  detect3x3Orientation(): OrientationMap {
    let uWorld: FaceDir = 'U';
    let fWorld: FaceDir = 'F';
    for (const c of this.cubies) {
      const absSum = Math.abs(c.x) + Math.abs(c.y) + Math.abs(c.z);
      if (absSum !== 1) continue;
      const dir = vecToDir(c.x, c.y, c.z);
      const col = c.stickers[dir];
      if (col === 'U') uWorld = dir;
      if (col === 'F') fWorld = dir;
    }
    return buildOrientation(uWorld, fWorld);
  }

  /** Retorna o cubie na posição atual (x, y, z). */
  at(x: number, y: number, z: number): SimCubie | undefined {
    return this.cubies.find((c) => c.x === x && c.y === y && c.z === z);
  }

  /** Retorna o cubie cuja identidade de cores contém exatamente as cores informadas. */
  findByColors(colors: ColorKey[]): SimCubie | undefined {
    return this.cubies.find((c) => {
      const vals = Object.values(c.stickers);
      if (vals.length !== colors.length) return false;
      return colors.every((col) => vals.includes(col));
    });
  }

  /** Verifica se o cubo está resolvido (cada face possui cor uniforme). */
  isSolved(): boolean {
    for (const d of ALL_DIRS) {
      let first: ColorKey | undefined;
      for (const c of this.cubies) {
        const col = c.stickers[d];
        if (!col) continue;
        if (first === undefined) first = col;
        else if (col !== first) return false;
      }
    }
    return true;
  }

  /** Verifica se uma peça específica já está no lugar correto e corretamente orientada (no frame canônico). */
  isCubieSolvedCanonical(c: SimCubie): boolean {
    if (c.x !== c.hx || c.y !== c.hy || c.z !== c.hz) return false;
    for (const d of ALL_DIRS) {
      const col = c.stickers[d];
      if (col && col !== d) return false;
    }
    return true;
  }
}
