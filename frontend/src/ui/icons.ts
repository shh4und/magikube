import {
  Calendar,
  Dumbbell,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trophy,
  Undo2,
  X,
  Zap,
  createIcons,
} from 'lucide';

const ICONS = {
  Calendar,
  Dumbbell,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trophy,
  Undo2,
  X,
  Zap,
};

/** Substitui todos os elementos [data-lucide] no DOM por ícones SVG do Lucide. */
export function refreshIcons(): void {
  createIcons({ icons: ICONS });
}
