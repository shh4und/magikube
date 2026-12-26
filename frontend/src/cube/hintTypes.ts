import type { FaceDir } from './simCube';

export interface HintPlan {
  /** Índice 1-based da etapa atual */
  stageIndex: number;
  /** Total de etapas do método (7 no 3x3, 3 no 2x2) */
  totalStages: number;
  /** Identificador estável da etapa */
  stageId: string;
  /** Nome curto da etapa (ex.: "Cruz Branca") */
  stageName: string;
  /** Explicação curta e didática em português do que fazer agora */
  summary: string;
  /** Nome opcional do algoritmo (ex.: "Sune", "Inserir à Direita") */
  algorithmName?: string;
  /** Sequência de movimentos WCA no espaço do CubeEngine */
  moves: string[];
  /** Chaves homeKey das peças de foco para destaque no cubo 3D */
  highlightHomeKeys: string[];
  /** Face recomendada para enquadrar com a câmera */
  focusFace: FaceDir;
  /** Verdadeiro se o cubo já está resolvido */
  solved?: boolean;
}
