import type { CubeMode } from './notation';
import { type FaceDir, SimCube, mapYellowTopAlg } from './simCube';
import { check2x2Stage } from './solver2x2';
import { check3x3Stage } from './solver3x3';

export interface TutorialLesson {
  id: string;
  mode: CubeMode;
  number: number;
  title: string;
  subtitle: string;
  goalText: string;
  tipText: string;
  setupMoves: string[];
  focusFace: FaceDir;
  isCompleted: (cube: SimCube) => boolean;
}

const STORAGE_KEY = 'magic_cube_completed_lessons_v1';

// Inversos exatos para preparar cenários didáticos limpos a partir do cubo resolvido:
const SETUP_MIDDLE_EDGE = ["F'", "D'", 'F', 'D', 'L', 'D', "L'", "D'"];
const SETUP_YELLOW_CROSS = ['F', 'D', 'L', "D'", "L'", "F'"];
const SETUP_SUNE = ['L', 'D2', "L'", "D'", 'L', "D'", "L'"];
const SETUP_UA_PERM = ['L', "D'", 'L', 'D', 'L', 'D', 'L', "D'", "L'", "D'", 'L2'];
const SETUP_T_PERM = mapYellowTopAlg(
  ['R', 'U', "R'", "U'", "R'", 'F', 'R2', "U'", "R'", "U'", 'R', 'U', "R'", "F'"],
  'F',
);

export const TUTORIAL_LESSONS: TutorialLesson[] = [
  // ================= 3×3 =================
  {
    id: '3x3-basics',
    mode: '3x3',
    number: 1,
    title: 'Primeiros Giros',
    subtitle: 'Siga a seta 3D e complete o cubo em 2 movimentos',
    goalText: 'Resolva o cubo seguindo a seta luminosa.',
    tipText: 'Arraste diretamente na camada indicada pela seta ciano (ou toque em "Fazer" para assistir ao giro).',
    setupMoves: ["R'", "U'"],
    focusFace: 'U',
    isCompleted: check3x3Stage.solved,
  },
  {
    id: '3x3-white-cross',
    mode: '3x3',
    number: 2,
    title: 'Cruz Branca',
    subtitle: 'Encaixe as arestas brancas alinhadas aos centros',
    goalText: 'Complete a Cruz Branca no topo com as laterais combinando.',
    tipText: 'Traga cada aresta branca para baixo do centro da mesma cor e gire 180° para subir.',
    setupMoves: ['F2', "D'", 'R2', 'D'],
    focusFace: 'U',
    isCompleted: check3x3Stage.whiteCross,
  },
  {
    id: '3x3-first-layer',
    mode: '3x3',
    number: 3,
    title: 'Cantos da 1ª Camada',
    subtitle: 'Complete toda a face branca e o anel superior',
    goalText: 'Encaixe o último canto branco no seu lugar.',
    tipText: 'Posicione o canto diretamente abaixo da quina correta e aplique o gatilho de 4 movimentos.',
    setupMoves: ["R'", "D'", 'R', 'D2'],
    focusFace: 'U',
    isCompleted: check3x3Stage.firstLayer,
  },
  {
    id: '3x3-middle-layer',
    mode: '3x3',
    number: 4,
    title: '2ª Camada (Meios)',
    subtitle: 'Encaixe a aresta lateral sem desmanchar a face branca',
    goalText: 'Complete as duas primeiras camadas do cubo.',
    tipText: 'Alinhe a cor lateral da aresta com o centro correspondente e siga o algoritmo da 2ª camada.',
    setupMoves: [...SETUP_MIDDLE_EDGE, 'D'],
    focusFace: 'D',
    isCompleted: check3x3Stage.twoLayers,
  },
  {
    id: '3x3-yellow-cross',
    mode: '3x3',
    number: 5,
    title: 'Cruz Amarela',
    subtitle: 'Transforme a linha amarela em uma cruz completa',
    goalText: 'Forme a Cruz Amarela mantendo as 2 primeiras camadas intactas.',
    tipText: 'O algoritmo F R U R\' U\' F\' (aplicado na face amarela) converte a linha direto na cruz.',
    setupMoves: SETUP_YELLOW_CROSS,
    focusFace: 'D',
    isCompleted: check3x3Stage.yellowCross,
  },
  {
    id: '3x3-yellow-face',
    mode: '3x3',
    number: 6,
    title: 'Face Amarela (Sune)',
    subtitle: 'Use o algoritmo Sune para virar todos os cantos amarelos',
    goalText: 'Complete toda a face amarela.',
    tipText: 'Este é o famoso padrão Peixe! Um único Sune orienta os 3 cantos restantes de uma vez.',
    setupMoves: SETUP_SUNE,
    focusFace: 'D',
    isCompleted: check3x3Stage.yellowFace,
  },
  {
    id: '3x3-final-pll',
    mode: '3x3',
    number: 7,
    title: 'Acabamento Final',
    subtitle: 'Cicle as 3 últimas arestas para fechar o 3×3',
    goalText: 'Finalize o cubo resolvendo as arestas amarelas.',
    tipText: 'Com todos os cantos alinhados, o ciclo de arestas (Ua) fecha o cubo sem bagunçar nada.',
    setupMoves: SETUP_UA_PERM,
    focusFace: 'D',
    isCompleted: check3x3Stage.solved,
  },

  // ================= 2×2 =================
  {
    id: '2x2-basics',
    mode: '2x2',
    number: 1,
    title: 'Primeiros Giros (2×2)',
    subtitle: 'Siga a seta 3D para resolver em 2 movimentos',
    goalText: 'Resolva o cubo 2×2 seguindo a seta luminosa.',
    tipText: 'No 2×2 só existem cantos: observe as 3 cores de cada peça para saber onde ela se encaixa.',
    setupMoves: ["R'", "U'"],
    focusFace: 'U',
    isCompleted: check2x2Stage.solved,
  },
  {
    id: '2x2-first-layer',
    mode: '2x2',
    number: 2,
    title: '1ª Camada Branca',
    subtitle: 'Encaixe o último canto branco combinando as laterais',
    goalText: 'Complete a 1ª camada branca com as cores laterais alinhadas.',
    tipText: 'Posicione o canto abaixo do espaço vazio e aplique o gatilho de encaixe.',
    setupMoves: ["R'", "D'", 'R', 'D2'],
    focusFace: 'U',
    isCompleted: check2x2Stage.firstLayer,
  },
  {
    id: '2x2-oll',
    mode: '2x2',
    number: 3,
    title: 'Face Amarela (Sune)',
    subtitle: 'Oriente todos os cantos amarelos de uma só vez',
    goalText: 'Complete toda a face amarela mantendo a camada branca pronta.',
    tipText: 'O mesmo algoritmo Sune do 3×3 funciona perfeitamente no 2×2!',
    setupMoves: SETUP_SUNE,
    focusFace: 'D',
    isCompleted: check2x2Stage.yellowFace,
  },
  {
    id: '2x2-pll',
    mode: '2x2',
    number: 4,
    title: 'Troca Final de Cantos',
    subtitle: 'Alinhe o último par de cantos para resolver o 2×2',
    goalText: 'Finalize o cubo 2×2 trocando os dois cantos restantes.',
    tipText: 'Quando dois cantos já combinam ("faróis"), a troca T-Perm finaliza o cubo!',
    setupMoves: SETUP_T_PERM,
    focusFace: 'D',
    isCompleted: check2x2Stage.solved,
  },
];

export function getLessonsForMode(mode: CubeMode): TutorialLesson[] {
  return TUTORIAL_LESSONS.filter((l) => l.mode === mode);
}

export function loadCompletedLessons(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

export function markLessonCompleted(lessonId: string): Set<string> {
  const completed = loadCompletedLessons();
  completed.add(lessonId);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...completed]));
  } catch {
    // ignore storage errors
  }
  return completed;
}
